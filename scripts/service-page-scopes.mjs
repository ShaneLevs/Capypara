// 生成 public/preload/services/service-page-scopes.js：页面 → 该页面需要的 window.services 方法。
//
// 目的：uTools 版不再启动时一次性把全部方法挂到 window.services，而是由渲染层在进入
// 页面时调用 window.capyparaPageServices.activate(pageId)，preload 只挂载该页白名单里的
// 方法（配置读写 / 用量统计 / 安装能力随页面自然分离）。本脚本从视图的 import 依赖闭包
// 与动态安装配置中推导白名单，避免手工维护 50 多个页面。
//
// 用法：
//   node scripts/update-service-page-scopes.mjs            # 重新生成
//   node scripts/update-service-page-scopes.mjs --check    # 校验是否最新（构建前置）
//
// 新增页面 / 在页面里新增 window.services 调用后，运行 npm run services:scopes；
// npm run services:check 会在构建前校验生成文件是否过期。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')
const OUT_FILE = path.join(ROOT, 'public/preload/services/service-page-scopes.js')

const require = createRequire(import.meta.url)

// 页签 → 视图文件；与 src/Switch/appTabs.js 的 APP_TABS 对齐（生成时会校验）。
const TAB_VIEW_FILES = {
  config: 'ConfigView.vue',
  mcp: 'McpView.vue',
  skill: 'SkillView.vue',
  plugin: 'PluginView.vue',
  taste: 'TasteView.vue',
  usage: 'UsageView.vue',
  autoroute: 'AutoRouteView.vue',
  subscription: 'SubscriptionsView.vue',
}

// 设置弹窗页签 → 组件文件。
const SETTINGS_PAGES = {
  general: 'GeneralSettings.vue',
  agents: 'AgentVisibilitySettings.vue',
  sync: 'SyncDataSettings.vue',
  about: 'AboutSettings.vue',
}

// 页面没有直接引用、但属于该页面公开能力或测试入口的方法（只做最小补充）。
// 新增前先确认它确实应随该页面暴露，而不是全局 core。
const PAGE_EXTRAS = {
  'common:config': ['writeCommonProviders'],
  'common:autoroute': ['flushAutoRouteSync'],
  'common:usage': ['readCommonUsage'],
}

// 这些文件是「页面级动态配置」的读取对象，不参与通用的对象扫描：
// useSkillInstall 的 DEFAULT_CONFIG 是所有页面共用的兜底，不能当成每个页面的真实调用。
const DYNAMIC_CONFIG_SKIP = new Set(['useSkillInstall.js', 'SkillInstallDialog.vue'])

const toPosix = (file) => file.replace(/\\/g, '/')

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const parseAppTabs = () => {
  const source = fs.readFileSync(path.join(SRC, 'Switch/appTabs.js'), 'utf8')
  const start = source.indexOf('export const APP_TABS')
  const end = source.indexOf('export const DEEP_LINK_ROUTES')
  if (start === -1) throw new Error('appTabs.js 中找不到 APP_TABS')
  const block = source.slice(start, end === -1 ? undefined : end)
  const apps = {}
  let current = null
  for (const line of block.split(/\r?\n/)) {
    const appMatch = line.match(/^ {2}([A-Za-z]\w*):\s*\[(.*)$/)
    if (appMatch) {
      current = appMatch[1]
      apps[current] = []
      // 单行写法（如 hermes: [{ key: "config", ... }]）在同一行里声明页签。
      const inlineTab = (appMatch[2] || '').match(/key:\s*["']([^"']+)["']/)
      if (inlineTab) apps[current].push(inlineTab[1])
      continue
    }
    if (!current) continue
    const tabMatch = line.match(/key:\s*["']([^"']+)["']/)
    if (tabMatch) apps[current].push(tabMatch[1])
  }
  return apps
}

const collectPageRoots = () => {
  const appTabs = parseAppTabs()
  const roots = {}
  for (const [app, tabs] of Object.entries(appTabs)) {
    for (const tab of tabs) {
      const viewFile = TAB_VIEW_FILES[tab]
      if (!viewFile) {
        throw new Error(`APP_TABS 出现未知页签 ${app}:${tab}，请同步 TAB_VIEW_FILES`)
      }
      const file = path.join(SRC, 'Switch', app, viewFile)
      if (!fs.existsSync(file)) throw new Error(`找不到视图文件: ${toPosix(path.relative(ROOT, file))}`)
      roots[`${app}:${tab}`] = file
    }
  }
  for (const [tab, component] of Object.entries(SETTINGS_PAGES)) {
    const file = path.join(SRC, 'components', component)
    if (!fs.existsSync(file)) throw new Error(`找不到设置页组件: ${toPosix(path.relative(ROOT, file))}`)
    roots[`settings:${tab}`] = file
  }
  // 反向校验：src/Switch 下的 *View.vue 都必须被 APP_TABS 覆盖，防止新页面漏生成。
  for (const app of fs.readdirSync(path.join(SRC, 'Switch'))) {
    const dir = path.join(SRC, 'Switch', app)
    if (!fs.statSync(dir).isDirectory()) continue
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('View.vue')) continue
      const file = path.join(dir, name)
      if (!Object.values(roots).includes(file)) {
        throw new Error(
          `视图文件未被 APP_TABS 覆盖: ${toPosix(path.relative(ROOT, file))}（请登记页签或加入 SETTINGS_PAGES）`,
        )
      }
    }
  }
  return roots
}

const resolveLocal = (fromFile, spec) => {
  if (!spec.startsWith('.')) return null
  const clean = spec.split('?')[0].split('#')[0]
  const base = path.resolve(path.dirname(fromFile), clean)
  for (const candidate of [base, `${base}.js`, `${base}.vue`, path.join(base, 'index.js'), path.join(base, 'index.vue')]) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {
      /* 继续尝试下一个候选 */
    }
  }
  return null
}

const importSpecifiers = (file) => {
  const text = fs.readFileSync(file, 'utf8')
  const specs = []
  for (const match of text.matchAll(/\bimport\s+(?:[\w$*{}\s,]+\s+from\s+)?["']([^"']+)["']/g)) specs.push(match[1])
  for (const match of text.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) specs.push(match[1])
  for (const match of text.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)) specs.push(match[1])
  return specs
}

const isWithinSrc = (file) => toPosix(file).startsWith(`${toPosix(SRC)}/`)

// 收集一个入口（及其相对 import 闭包）里的所有文件，返回包含入口自身的集合。
const collectFiles = (entry, skip) => {
  const out = new Set([entry])
  const visit = (file) => {
    for (const spec of importSpecifiers(file)) {
      const resolved = resolveLocal(file, spec)
      if (!resolved || !isWithinSrc(resolved) || out.has(resolved)) continue
      if (skip && skip(resolved)) continue
      out.add(resolved)
      visit(resolved)
    }
  }
  visit(entry)
  return out
}

let ALL_METHODS = new Set()
let DESKTOP_ONLY = new Set()

const directServiceMethods = (file) => {
  const text = fs.readFileSync(file, 'utf8')
  const out = new Set()
  const add = (name) => {
    if (ALL_METHODS.has(name)) out.add(name)
  }
  for (const match of text.matchAll(/window\.services\s*\??\.\s*([A-Za-z_$][\w$]*)/g)) add(match[1])
  for (const match of text.matchAll(/window\.services\s*\??\[\s*["']([A-Za-z_$][\w$]*)["']\s*\]/g)) add(match[1])
  const aliases = new Set()
  // 只把「值就是 services 对象」的变量当别名；`const r = window.services.foo()` 里的 r
  // 是方法返回值，不是别名，不能拿 r.X 去反推服务方法。
  for (const match of text.matchAll(
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^\n;]*window\.services(?!\s*\??[.\[])\b/g,
  )) {
    aliases.add(match[1])
  }
  for (const alias of aliases) {
    const re = new RegExp(`\\b${escapeRegExp(alias)}\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)`, 'g')
    for (const match of text.matchAll(re)) add(match[1])
  }
  return out
}

// 页面通过 :service-config="SKILL_INSTALL_CONFIG" 把安装方法名作为字符串传给
// useSkillInstall；静态 window.services.X 扫描看不到这些方法，需要从对象字面量里取 value。
const extractDynamicConfigMethods = (file) => {
  if (DYNAMIC_CONFIG_SKIP.has(path.basename(file))) return new Set()
  const text = fs.readFileSync(file, 'utf8')
  const out = new Set()
  const addValue = (name) => {
    if (ALL_METHODS.has(name)) out.add(name)
  }
  const addFromObjectBody = (body) => {
    for (const valueMatch of body.matchAll(/\w+\s*:\s*["']([A-Za-z_$][\w$]*)["']/g)) addValue(valueMatch[1])
  }
  const extractFromVar = (varName) => {
    const re = new RegExp(`(?:const|let|var)\\s+${escapeRegExp(varName)}\\s*=\\s*\\{([^}]*)\\}`, 's')
    const match = text.match(re)
    if (!match) return
    addFromObjectBody(match[1])
  }
  // 模板里的 :service-config="VAR" / :service-config='VAR'
  for (const match of text.matchAll(/:service-config\s*=\s*["']([A-Za-z_$][\w$]*)["']/g)) extractFromVar(match[1])
  // 兜底：页面里显式声明的 SKILL_INSTALL_CONFIG（即使模板里写法变化）
  extractFromVar('SKILL_INSTALL_CONFIG')
  // 页面直接调用 useSkillInstall 时，配置对象可能用任意变量名；按安装配置键识别。
  for (const match of text.matchAll(/(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*\{([^}]*)\}/gs)) {
    if (/\b(?:installSkill|installSkillFromModelScope|completeSkillInstall|cancelSkillInstall|installSkillsShSkill|getSkillsPath)\s*:/.test(match[1])) {
      addFromObjectBody(match[1])
    }
  }
  return out
}

const walkSourceFiles = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkSourceFiles(full, out)
    else if (/\.(js|vue)$/.test(entry.name)) out.push(full)
  }
  return out
}

const isViewFile = (file) => /\/src\/Switch\/[^/]+\/[^/]*View\.vue$/.test(toPosix(file))
const isSettingsFile = (file) =>
  /\/src\/components\/(GeneralSettings|AgentVisibilitySettings|SyncDataSettings|AboutSettings)\.vue$/.test(toPosix(file))
const isPageRoot = (file) => isViewFile(file) || isSettingsFile(file)

export const buildServicePageScopes = () => {
  const manifest = require(path.join(ROOT, 'public/preload/services/api-manifest.js'))
  ALL_METHODS = new Set(Object.values(manifest).flat())
  const desktopManifest = require(path.join(ROOT, 'public/preload/services/api-manifest-desktop.js'))
  DESKTOP_ONLY = new Set(Object.values(desktopManifest).flat())

  const pageRoots = collectPageRoots()

  // 启动即挂载的全局方法：只从真正在首帧前运行的入口文件推导。
  // main.js / App.vue / index.vue 会静态 import 所有页面，这里显式跳过页面与设置组件，
  // 否则会把全部页面方法都算成 core。
  const coreRoots = [
    { file: path.join(SRC, 'main.js'), skip: (f) => f === path.join(SRC, 'App.vue') || isPageRoot(f) },
    { file: path.join(SRC, 'App.vue'), skip: (f) => f === path.join(SRC, 'Switch/index.vue') || isPageRoot(f) },
    { file: path.join(SRC, 'Switch/index.vue'), skip: isPageRoot },
    { file: path.join(SRC, 'composables/useLocale.js'), skip: isPageRoot },
    { file: path.join(SRC, 'composables/useAppearance.js'), skip: isPageRoot },
    { file: path.join(SRC, 'composables/useUnitFormat.js'), skip: isPageRoot },
    { file: path.join(SRC, 'composables/useNetworkPrefs.js'), skip: isPageRoot },
    { file: path.join(SRC, 'composables/useAgentVisibility.js'), skip: isPageRoot },
    { file: path.join(SRC, 'composables/useAutoRouteStatus.js'), skip: isPageRoot },
    { file: path.join(SRC, 'composables/useAppUpdate.js'), skip: isPageRoot },
    { file: path.join(SRC, 'utils/modelCatalogState.js'), skip: isPageRoot },
  ]

  const core = new Set()
  const reachable = new Set()
  for (const { file, skip } of coreRoots) {
    if (!fs.existsSync(file)) continue
    for (const f of collectFiles(file, skip)) reachable.add(f)
    for (const f of collectFiles(file, skip)) {
      for (const name of directServiceMethods(f)) core.add(name)
    }
  }
  for (const name of DESKTOP_ONLY) core.delete(name)

  const pages = {}
  for (const [pageId, root] of Object.entries(pageRoots)) {
    const methods = new Set()
    const files = collectFiles(root, () => false)
    for (const f of files) {
      reachable.add(f)
      for (const name of directServiceMethods(f)) methods.add(name)
    }
    const dynamic = extractDynamicConfigMethods(root)
    // 页面使用了安装弹窗却推导不到动态方法时直接报错，避免新页面运行到安装时才缺方法。
    const usesSkillInstall = [...files].some(
      (f) => path.basename(f) === 'SkillInstallDialog.vue' || path.basename(f) === 'useSkillInstall.js',
    )
    if (usesSkillInstall && dynamic.size === 0) {
      throw new Error(`页面 ${pageId} 使用了 Skill 安装能力，但找不到可推导的安装方法配置对象`)
    }
    for (const name of dynamic) methods.add(name)
    for (const name of PAGE_EXTRAS[pageId] || []) {
      if (!ALL_METHODS.has(name)) throw new Error(`PAGE_EXTRAS 中的方法不在 manifest: ${name}`)
      methods.add(name)
    }
    for (const name of core) methods.delete(name)
    for (const name of DESKTOP_ONLY) methods.delete(name)
    pages[pageId] = [...methods].sort()
  }

  // 所有引用 window.services 的源码都必须能从某个页面或全局入口到达；
  // 否则说明新增了全局组件/独立模块，需要显式登记到 core 或页面闭包。
  const uncovered = []
  for (const file of walkSourceFiles(SRC)) {
    const methods = directServiceMethods(file)
    if (methods.size === 0) continue
    if (!reachable.has(file)) uncovered.push(`${toPosix(path.relative(ROOT, file))}: ${[...methods].sort().join(', ')}`)
  }
  if (uncovered.length) {
    throw new Error(`以下文件引用了 window.services，但不在任何页面或全局入口的依赖闭包里:\n${uncovered.join('\n')}`)
  }

  return {
    core: [...core].sort(),
    pages: Object.fromEntries(
      Object.entries(pages).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  }
}

const renderMethodArray = (methods, indent) => {
  if (methods.length === 0) return '[]'
  return `[\n${methods.map((name) => `${indent}  ${JSON.stringify(name)},`).join('\n')}\n${indent}]`
}

export const renderServicePageScopes = ({ core, pages }) => {
  const lines = [
    '// 本文件由 scripts/update-service-page-scopes.mjs 自动生成，请勿手改。',
    '// 运行 `npm run services:scopes` 重新生成；`npm run services:check` 会校验是否最新。',
    '//',
    '// 页面 → 进入该页面时挂载到 window.services 的方法白名单。core 是启动即挂载的全局方法。',
    '// 页面 ID 为 app:tab（如 claude:config / claude:usage / claude:skill）或 settings:<tab>；',
    '// 安装类方法只出现在 :skill / :plugin 页面，用量读取只出现在 :usage / :subscription 页面。',
    '// preload 的 service-scope-runtime.js 只按这份表挂载：配置读写 / 用量统计 / 安装能力',
    '// 不再对全部页面暴露；只有进入过的页面才会挂载对应方法。',
    'module.exports = {',
    `  core: ${renderMethodArray(core, '  ')},`,
    '  pages: {',
  ]
  for (const [pageId, methods] of Object.entries(pages)) {
    lines.push(`    ${JSON.stringify(pageId)}: ${renderMethodArray(methods, '    ')},`)
  }
  lines.push('  },')
  lines.push('};')
  lines.push('')
  return lines.join('\n')
}

export const writeServicePageScopes = () => {
  const scopes = buildServicePageScopes()
  const content = renderServicePageScopes(scopes)
  const previous = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : null
  if (previous !== content) fs.writeFileSync(OUT_FILE, content, 'utf8')
  return { changed: previous !== content, scopes, content }
}

export const checkServicePageScopes = () => {
  const scopes = buildServicePageScopes()
  const expected = renderServicePageScopes(scopes)
  const actual = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : null
  return { ok: actual === expected, expected, actual, scopes }
}

export { OUT_FILE }
