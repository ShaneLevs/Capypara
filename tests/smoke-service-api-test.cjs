// window.services API manifest 静态检查 + 运行时暴露面断言。
// uTools 版按页面挂载：启动只挂 core，进入页面后只追加该页白名单的方法。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')

const root = path.resolve(__dirname, '..')
const manifest = require('../public/preload/services/api-manifest')
const sections = Object.values(manifest)
const allowed = new Set(sections.flat())
const pageScopes = require('../public/preload/services/service-page-scopes')
const { createScopedServices } = require('../public/preload/services/service-scope-runtime')

let passed = 0
let failed = 0
const ok = (cond, name, detail) => {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name}${detail ? `（${detail}）` : ''}`)
  }
}

console.log('1. API manifest 自身')
ok(sections.length > 0, '按功能域声明了 API')
ok(allowed.size === new Set(sections.flat()).size, 'manifest 没有重复方法')
ok(![...allowed].some((key) => key.startsWith('_')), 'manifest 不包含内部下划线方法')
ok(!allowed.has('exportConfigsToFile') && !allowed.has('importConfigsFromFile'), 'manifest 不包含任意文件读写入口')
// 桌面专属项单独放 api-manifest-desktop.js，uTools 构建会排除该文件。
const desktopManifest = require('../public/preload/services/api-manifest-desktop')
const desktopOnly = new Set(Object.values(desktopManifest).flat())
ok(
  Object.values(desktopManifest).flat().includes('pickSubscriptionCookieDir'),
  '桌面专属清单包含本机浏览器目录选择',
)
const sharedManifestSource = fs.readFileSync(
  path.join(root, 'public/preload/services/api-manifest.js'),
  'utf8',
)
ok(
  !sharedManifestSource.includes('"pickSubscriptionCookieDir"'),
  '共享清单不声明桌面专属目录选择',
)

console.log('\n2. 页面作用域白名单')
ok(Array.isArray(pageScopes.core) && pageScopes.core.length > 0, 'core 是启动即挂载的方法集合')
ok(
  pageScopes.core.every((key) => allowed.has(key)),
  'core 方法都在 manifest 中',
)
ok(
  !pageScopes.core.some((key) => /^install|^fetchPiDev|^addMarketplace$/.test(key)),
  'core 不含安装类方法',
)
const scopePages = Object.keys(pageScopes.pages || {})
ok(scopePages.length > 40, `页面作用域覆盖全部页签（got=${scopePages.length}）`)
ok(
  scopePages.every((pageId) => Array.isArray(pageScopes.pages[pageId])),
  '每个页面白名单都是数组',
)
const scopeMethods = Object.values(pageScopes.pages).flat()
ok(
  scopeMethods.every((key) => allowed.has(key)),
  '页面白名单方法都在 manifest 中',
)
ok(
  !scopeMethods.some((key) => desktopOnly.has(key)),
  '页面白名单不含桌面专属方法（uTools 产物不会出现 pickSubscriptionCookieDir）',
)
ok(
  !JSON.stringify(pageScopes).includes('pickSubscriptionCookieDir'),
  '页面作用域生成文件不含桌面专属目录选择字符串',
)
ok(
  scopePages.every((pageId) => pageScopes.pages[pageId].length === new Set(pageScopes.pages[pageId]).size),
  '单个页面白名单没有重复方法',
)
ok(
  !scopeMethods.some((key) => pageScopes.core.includes(key)),
  '页面白名单已扣除 core，避免重复挂载',
)

// 解析 APP_TABS：每个 app:tab 都必须有页面白名单。
const parseAppTabs = () => {
  const source = fs.readFileSync(path.join(root, 'src/Switch/appTabs.js'), 'utf8')
  const start = source.indexOf('export const APP_TABS')
  const end = source.indexOf('export const DEEP_LINK_ROUTES')
  const block = source.slice(start, end === -1 ? undefined : end)
  const apps = {}
  let current = null
  for (const line of block.split(/\r?\n/)) {
    const appMatch = line.match(/^ {2}([A-Za-z]\w*):\s*\[(.*)$/)
    if (appMatch) {
      current = appMatch[1]
      apps[current] = []
      const inline = (appMatch[2] || '').match(/key:\s*["']([^"']+)["']/)
      if (inline) apps[current].push(inline[1])
      continue
    }
    if (!current) continue
    const tabMatch = line.match(/key:\s*["']([^"']+)["']/)
    if (tabMatch) apps[current].push(tabMatch[1])
  }
  return apps
}
const appTabs = parseAppTabs()
const expectedPages = []
for (const [app, tabs] of Object.entries(appTabs)) {
  for (const tab of tabs) expectedPages.push(`${app}:${tab}`)
}
for (const tab of ['general', 'agents', 'sync', 'about']) expectedPages.push(`settings:${tab}`)
const missingPages = expectedPages.filter((pageId) => !(pageId in pageScopes.pages))
ok(missingPages.length === 0, 'APP_TABS 与设置页签都有对应页面作用域', missingPages.join(', '))
const extraPages = scopePages.filter((pageId) => !expectedPages.includes(pageId))
ok(extraPages.length === 0, '页面作用域没有多余页面', extraPages.join(', '))

const has = (pageId, method) => (pageScopes.pages[pageId] || []).includes(method)
ok(has('claude:config', 'readClaudeSettings') && has('claude:config', 'writeClaudeSettings'), '配置页包含配置读写方法')
ok(!has('claude:config', 'installSkill'), '配置页不包含 Skill 安装方法')
ok(!has('claude:config', 'readClaudeUsageAsync'), '配置页不包含用量统计方法')
ok(has('claude:skill', 'installSkill') && has('claude:skill', 'completeSkillInstall'), 'Skill 页包含安装方法')
ok(has('claude:usage', 'readClaudeUsageAsync') && has('claude:usage', 'readPersistedUsage'), '统计页包含用量读取方法')
ok(has('common:subscription', 'refreshSubscriptions'), '订阅页包含订阅刷新方法')
ok(has('settings:general', 'getSubscriptionConsent'), '设置-隐私页包含订阅授权方法')
ok(has('settings:agents', 'getAgentInstallInfo'), '设置-Agent 页包含安装状态方法')
ok(has('common:autoroute', 'writeAutoRouteConfig') && has('common:autoroute', 'getAutoRouteStatus'), '网关页包含网关配置/状态方法')
ok(has('common:usage', 'collectCommonUsageAsync') && has('common:usage', 'readCommonUsage'), '通用统计页包含通用统计方法')
ok(!has('common:usage', 'installSkill'), '通用统计页不包含安装方法')

// 渲染层、共享面板、桌面 bridge 里出现的 window.services 方法必须在清单里。
const sourceFiles = []
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist', 'dist-app', 'release'].includes(entry.name)) continue
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p)
    else if (/\.(js|vue|cjs)$/.test(entry.name)) sourceFiles.push(p)
  }
}
for (const dir of ['src', 'shared', 'desktop/bridge']) walk(path.join(root, dir))
const source = sourceFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')
const referenced = new Set()
for (const re of [/window\.services\s*\??\.\s*([A-Za-z_$][\w$]*)/g, /\bSVC\.([A-Za-z_$][\w$]*)/g]) {
  let match
  while ((match = re.exec(source))) referenced.add(match[1])
}
// 动态调用（useSkillInstall cfg、共享面板 SERVICE_METHODS）按字符串清单登记。
for (const file of ['src/composables/useSkillInstall.js', 'public/preload/services/panel.js']) {
  const text = fs.readFileSync(path.join(root, file), 'utf8')
  for (const match of text.matchAll(/['"]([A-Za-z_$][\w$]*)['"]/g)) {
    if (/^[a-z]/.test(match[1]) || /^[A-Z]/.test(match[1])) referenced.add(match[1])
  }
}
// 面板内部 RPC 名称，不经过 window.services；其余名称必须能在 manifest 对应分组找到。
const ignored = new Set(['quickPanel', 'getPanelContext'])
const missing = [...referenced].filter((key) => key.length > 2 && /^[a-z]/.test(key) && /[A-Z]/.test(key) && !allowed.has(key) && !ignored.has(key))
ok(missing.length === 0, '渲染层/面板/bridge 引用的方法都在 manifest 中', missing.join(', '))

console.log('\n3. 作用域运行时单元测试')
{
  const fake = { a() {}, b() {}, c() {} }
  const scoped = createScopedServices(fake, { core: ['a'], pages: { 'p:1': ['b'] } })
  ok(JSON.stringify(Object.keys(scoped.services)) === JSON.stringify(['a']), '启动只挂 core')
  ok(scoped.activate('p:1') === true && typeof scoped.services.b === 'function', '进入页面后挂载该页方法')
  ok(scoped.activate('p:1') === false, '重复进入同一页面不重复挂载')
  ok(scoped.activate('p:2') === false && !('c' in scoped.services), '未知页面不能挂载方法')
  ok(scoped.activate('b') === false && !('c' in scoped.services), '页面 ID 不能按方法名扩权')
  ok(JSON.stringify(Object.keys(scoped.pageServices)) === JSON.stringify(['activate']), '渲染层只拿到 activate')
  ok(scoped.activateAll() === 3 && typeof scoped.services.c === 'function', '桌面版 activateAll 挂载全部方法')
}

console.log('\n4. 运行时暴露面（uTools 模式）')
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-api-home-'))
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-api-data-'))
process.env.CAPYPARA_DATA_DIR = DATA
process.env.CAPYPARA_NO_MODEL_CATALOG_REFRESH = '1'
global.window = {
  utools: {
    getPath: () => HOME,
    getNativeId: () => 'api-test',
    shellOpenPath() {},
    shellOpenExternal() {},
    copyText() {},
    showOpenDialog: () => null,
    setFeature() {},
    removeFeature() {},
    getFeatures: () => [],
    onPluginEnter() {},
    onPluginOut() {},
    db: { get: () => null, put: () => ({ ok: true }), remove: () => ({ ok: true }), allDocs: () => [] },
  },
}
require('../public/preload/services.js')

const activate = (pageId) => {
  try {
    return window.capyparaPageServices && window.capyparaPageServices.activate(pageId)
  } catch (e) {
    return false
  }
}
const runtimeKeys = () => Object.keys(window.services)
const initialKeys = runtimeKeys().slice().sort()
ok(
  JSON.stringify(initialKeys) === JSON.stringify([...pageScopes.core].sort()),
  '启动时 window.services 只暴露 core',
  `got=${initialKeys.length}`,
)
ok(
  window.capyparaPageServices &&
    JSON.stringify(Object.keys(window.capyparaPageServices)) === JSON.stringify(['activate']),
  '渲染层只暴露页面激活接口 activate',
)
ok(!initialKeys.some((key) => /^install|^fetchPiDev|^addMarketplace$/.test(key)), '启动时没有安装类方法')
ok(!initialKeys.includes('pickSubscriptionCookieDir'), 'uTools 版不暴露本机浏览器目录选择接口')
ok(!initialKeys.includes('readClaudeSettings'), '启动时没有页面配置方法')

// 配置页：只追加配置读写，不出现安装/统计方法。
ok(activate('claude:config') === true, '激活 Claude 配置页')
ok(runtimeKeys().includes('readClaudeSettings') && runtimeKeys().includes('writeClaudeSettings'), '配置页可用配置读写方法')
ok(runtimeKeys().includes('getAutoRouteTakeover') && runtimeKeys().includes('releaseAutoRouteTakeover'), '配置页可用网关接管状态方法')
ok(!runtimeKeys().includes('installSkill'), '配置页不挂载 Skill 安装方法')
ok(!runtimeKeys().includes('readClaudeUsageAsync'), '配置页不挂载 Claude 用量统计方法')

// 安装页：只在这里出现安装方法。
ok(activate('claude:skill') === true, '激活 Claude Skill 页')
ok(runtimeKeys().includes('installSkill') && runtimeKeys().includes('completeSkillInstall'), 'Skill 页挂载安装方法')
ok(runtimeKeys().includes('getSkillsPath') && runtimeKeys().includes('fetchSkillInfo'), 'Skill 页挂载安装辅助方法')
ok(!runtimeKeys().includes('readClaudeUsageAsync'), 'Skill 页仍不挂载用量统计方法')

// 统计页：用量方法只在这里出现。
ok(activate('claude:usage') === true, '激活 Claude 统计页')
ok(runtimeKeys().includes('readClaudeUsageAsync') && runtimeKeys().includes('readPersistedUsage'), '统计页挂载用量读取方法')
ok(runtimeKeys().includes('exportAutoRouteReceipt') && runtimeKeys().includes('getCommonProviderModels'), '统计页挂载小票导出/供应商模型清单方法')
ok(!runtimeKeys().includes('readCommonProviders'), '统计页不暴露解密后的通用供应商读取方法')
ok(runtimeKeys().includes('readClaudeSettings'), '配置页已挂载的方法在本次会话保留')

// 设置页签。
ok(activate('settings:general') === true, '激活设置-隐私页')
ok(runtimeKeys().includes('getSubscriptionConsent'), '设置-隐私页可用订阅授权读取接口')
ok(runtimeKeys().includes('requestSubscriptionConsent'), '设置-隐私页可用订阅授权申请接口（preload 原生确认）')
ok(runtimeKeys().includes('revokeSubscriptionConsent'), '设置-隐私页可用订阅授权撤销接口')
ok(!runtimeKeys().includes('setSubscriptionConsent'), '不再向页面开放直接写入授权开关的接口')
ok(!runtimeKeys().includes('captureSubscriptionCookie'), '不向页面返回 Cookie 明文的读取接口')
ok(!runtimeKeys().includes('captureSubscriptionPlatformToken'), '不向页面返回平台登录证明文的读取接口')

ok(activate('common:subscription') === true, '激活订阅页')
ok(runtimeKeys().includes('probeSubscriptionCookie'), 'Cookie 探测接口只返回状态')
ok(runtimeKeys().includes('probeSubscriptionPlatformToken'), '平台登录态探测接口只返回状态')
ok(runtimeKeys().includes('getSubscriptionCaptureCapabilities'), '订阅采集能力查询接口可用')
ok(!runtimeKeys().includes('pickSubscriptionCookieDir'), 'uTools 版不暴露本机浏览器目录选择接口')
const captureCaps = window.services.getSubscriptionCaptureCapabilities()
ok(captureCaps.mode === 'login-window', 'uTools 版订阅采集走插件登录窗口')

ok(activate('settings:agents') === true, '激活设置-Agent 页')
ok(runtimeKeys().includes('getAgentInstallInfo'), '设置-Agent 页可用安装状态接口')
ok(activate('settings:sync') === true, '激活设置-同步页')
ok(runtimeKeys().includes('getModelCatalogStatus'), '设置-同步页可用模型目录状态接口')
ok(activate('common:usage') === true, '激活通用统计页')
ok(runtimeKeys().includes('readCommonUsage') && runtimeKeys().includes('collectCommonUsageAsync'), '通用统计页可用通用统计接口')
ok(activate('grok:config') === true, '激活 Grok 配置页')
ok(runtimeKeys().includes('getGrokUngroupedModels'), 'Grok 未分组模型接口可用')

const beforeAbout = runtimeKeys().length
ok(activate('settings:about') === true, '激活设置-关于页')
ok(runtimeKeys().length === beforeAbout, '关于页没有额外方法')
const beforeUnknown = runtimeKeys().length
ok(activate('no:such-page') === false, '未知页面不能激活')
ok(runtimeKeys().length === beforeUnknown, '未知页面不增加暴露方法')
ok(activate('claude:config') === false, '重复激活同一页面不重复挂载')

ok(runtimeKeys().every((key) => allowed.has(key)), '运行时没有 manifest 之外的方法')
ok(!runtimeKeys().some((key) => key.startsWith('_')), '运行时没有内部下划线方法')
ok(!runtimeKeys().includes('exportConfigsToFile') && !runtimeKeys().includes('importConfigsFromFile'), '运行时没有任意文件读写入口')
ok(
  window.services.getNetworkPrefs().autoModelCatalog === true &&
    window.services.getNetworkPrefs().autoSubscriptionRefresh === true,
  '自动刷新偏好默认开启',
)

console.log('\n5. 未过滤导出完整性')
// 运行时白名单会静默删除未登记方法；这里替换作用域区块，直接挂出私有全量对象，
// 确保 services.js 组装的每个方法都已在 manifest 登记，避免页面调用时才出现 is not a function。
const servicesFile = path.join(root, 'public/preload/services.js')
let servicesSource = fs.readFileSync(servicesFile, 'utf8')
const scopeBegin = servicesSource.indexOf('// ===== SERVICE_SCOPE_BEGIN =====')
const scopeEnd = servicesSource.indexOf('// ===== SERVICE_SCOPE_END =====')
ok(scopeBegin >= 0 && scopeEnd > scopeBegin, '找到 services.js 页面作用域区块')
if (scopeBegin >= 0 && scopeEnd > scopeBegin) {
  servicesSource =
    servicesSource.slice(0, scopeBegin) +
    'window.services = allServices;\n' +
    servicesSource.slice(scopeEnd + '// ===== SERVICE_SCOPE_END ====='.length)
  const servicesModule = new Module(servicesFile, module)
  servicesModule.filename = servicesFile
  servicesModule.paths = Module._nodeModulePaths(path.dirname(servicesFile))
  servicesModule._compile(servicesSource, servicesFile)
  const unfilteredKeys = Object.keys(window.services)
  const undeclared = unfilteredKeys.filter((key) => !allowed.has(key))
  ok(undeclared.length === 0, 'services.js 组装的方法都在 manifest 中', undeclared.join(', '))
}

fs.rmSync(HOME, { recursive: true, force: true })
fs.rmSync(DATA, { recursive: true, force: true })
console.log(`\n通过 ${passed} / ${passed + failed}`)
if (failed) process.exit(1)
