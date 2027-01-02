// 页面服务作用域策略冒烟测试：node tests/smoke-service-scopes-test.cjs
//
// 验证：
//   1. 生成文件与源码一致（页面里新增 window.services 调用后必须运行 npm run services:scopes）；
//   2. 安装类方法只出现在 Skill / Plugin 页面；配置页不挂载用量统计，用量页不挂载安装能力；
//   3. core 只保留启动必需方法；
//   4. 桌面 sidecar 仍一次性挂载全部方法（activateAll），uTools 不暴露桌面目录选择。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const scopes = require('../public/preload/services/service-page-scopes')
const manifest = require('../public/preload/services/api-manifest')
const allowed = new Set(Object.values(manifest).flat())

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

console.log('1. 生成文件是最新的')
{
  const res = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/update-service-page-scopes.mjs'), '--check'],
    { encoding: 'utf8', timeout: 60000 },
  )
  ok(res.status === 0, 'service-page-scopes.js 与当前源码一致', (res.stderr || res.stdout || '').trim())
}

console.log('\n2. 安装 / 配置 / 用量按页面分离')
const pages = scopes.pages
const pageIds = Object.keys(pages)
const installActions = [
  'installSkill',
  'installSkillFromModelScope',
  'completeSkillInstall',
  'cancelSkillInstall',
  'installOpencodeSkill',
  'installOpencodeSkillFromModelScope',
  'completeOpencodeSkillInstall',
  'cancelOpencodeSkillInstall',
  'installCommonSkill',
  'installCommonSkillFromModelScope',
  'completeCommonSkillInstall',
  'cancelCommonSkillInstall',
  'installCommonSkillFromSkillsSh',
  'installGrokSkill',
  'installGrokSkillFromModelScope',
  'completeGrokSkillInstall',
  'cancelGrokSkillInstall',
  'installClineSkill',
  'installClineSkillFromModelScope',
  'completeClineSkillInstall',
  'cancelClineSkillInstall',
  'installCommandCodeSkill',
  'installCommandCodeSkillFromModelScope',
  'completeCommandCodeSkillInstall',
  'cancelCommandCodeSkillInstall',
  'installPlugin',
  'uninstallPlugin',
  'updatePlugin',
  'addMarketplace',
  'updateMarketplace',
  'installOpencodePlugin',
  'uninstallOpencodePlugin',
  'searchOpencodePlugins',
  'installPiExtension',
  'uninstallPiExtension',
  'updatePiExtensions',
  'fetchPiDevPackages',
  'fetchPiDevPackage',
]
const isInstallPage = (pageId) => /:(skill|plugin)$/.test(pageId)
const leakedInstall = []
for (const pageId of pageIds) {
  if (isInstallPage(pageId)) continue
  for (const method of installActions) {
    if (pages[pageId].includes(method)) leakedInstall.push(`${pageId}.${method}`)
  }
}
ok(leakedInstall.length === 0, '安装类方法只出现在 Skill / Plugin 页面', leakedInstall.join(', '))
ok(
  installActions.some((method) => pages['claude:skill'].includes(method)),
  'Skill 页面确实挂载了安装方法',
)
ok(
  pages['claude:plugin'].includes('installPlugin') && pages['pi:plugin'].includes('installPiExtension'),
  'Plugin 页面挂载对应安装方法',
)

const usageReadPattern = /^(read[A-Za-z]+Usage(Async)?|readPersistedUsage|readAgentUsageFromHistory|readCommonUsage|readCommonUsageAsync|collectCommonUsageAsync|refreshSubscription|refreshSubscriptions|exportAutoRouteReceipt|getMcpUsage)$/
const configPages = pageIds.filter((pageId) => pageId.endsWith(':config'))
const configUsageLeaks = []
for (const pageId of configPages) {
  for (const method of pages[pageId]) {
    if (usageReadPattern.test(method)) configUsageLeaks.push(`${pageId}.${method}`)
  }
}
ok(configUsageLeaks.length === 0, '配置页不挂载用量统计 / 订阅刷新方法', configUsageLeaks.join(', '))

const usagePages = pageIds.filter((pageId) => pageId.endsWith(':usage') || pageId === 'common:subscription')
const usageInstallLeaks = []
for (const pageId of usagePages) {
  for (const method of pages[pageId]) {
    if (installActions.includes(method)) usageInstallLeaks.push(`${pageId}.${method}`)
  }
}
ok(usageInstallLeaks.length === 0, '用量页不挂载安装方法', usageInstallLeaks.join(', '))

ok(
  !scopes.core.some((method) => installActions.includes(method) || usageReadPattern.test(method)),
  'core 不含安装或用量读取方法',
)
ok(
  scopes.core.includes('getNativeId') &&
    scopes.core.includes('getNetworkPrefs') &&
    scopes.core.includes('setNetworkPrefs') &&
    scopes.core.includes('getModelCatalogData') &&
    scopes.core.includes('refreshModelCatalog') &&
    scopes.core.includes('readAutoRouteConfig') &&
    scopes.core.includes('syncAgentCommands') &&
    scopes.core.includes('setLocale') &&
    scopes.core.includes('syncQuickPanelFeature') &&
    scopes.core.includes('handleQuickPanelEnter'),
  'core 保留首帧必需的语言 / 模型目录 / 网络偏好 / 网关状态方法',
)
ok(scopes.core.length <= 12, `core 保持精简（got=${scopes.core.length}）`)

console.log('\n3. 所有页面方法都已登记')
{
  const unknown = []
  for (const pageId of pageIds) {
    for (const method of pages[pageId]) {
      if (!allowed.has(method)) unknown.push(`${pageId}.${method}`)
    }
  }
  ok(unknown.length === 0, '页面白名单方法都在 manifest 中', unknown.join(', '))
  ok(
    !JSON.stringify(scopes).includes('pickSubscriptionCookieDir'),
    '生成文件不含桌面专属目录选择',
  )
  ok(
    !JSON.stringify(scopes).includes('"readCommonProviders"'),
    '页面白名单不暴露解密后的通用供应商读取',
  )
  ok(
    pages['claude:usage'].includes('getCommonProviderModels') &&
      pages['common:autoroute'].includes('getCommonProviderModels'),
    '用量 / 网关页只读取脱敏的供应商模型清单',
  )
}

console.log('\n3b. 渲染层与 preload 接线')
{
  const switchSource = fs.readFileSync(path.join(ROOT, 'src/Switch/index.vue'), 'utf8')
  const helperSource = fs.readFileSync(
    path.join(ROOT, 'src/composables/usePageServiceScope.js'),
    'utf8',
  )
  const servicesSource = fs.readFileSync(path.join(ROOT, 'public/preload/services.js'), 'utf8')
  ok(switchSource.includes('activatePageServices'), 'Switch 引入页面服务激活函数')
  ok(
    switchSource.includes('activatePageServices(`${activeApp.value}:${activeTab.value}`)'),
    'Switch 在进入 app:tab 时激活对应页面',
  )
  ok(
    switchSource.includes('activatePageServices(`settings:${tab}`)'),
    'Switch 在打开/切换设置页签时激活对应设置页',
  )
  ok(helperSource.includes('window.capyparaPageServices?.activate?.'), '渲染层通过 capyparaPageServices 激活')
  ok(
    servicesSource.includes('window.capyparaPageServices = scoped.pageServices') &&
      servicesSource.includes('scoped.activateAll()'),
    'preload 在 uTools 暴露页面激活接口、桌面版全量挂载',
  )
  ok(
    servicesSource.includes('panel.setServiceSource(() => allServices)'),
    '快捷面板直接读私有全量服务',
  )
}

console.log('\n4. 桌面版仍一次性挂载全量方法')
{
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-scope-desktop-'))
  const script = `
    const shim = require(${JSON.stringify(path.join(ROOT, 'desktop/sidecar/utools-shim.js'))});
    globalThis.window = globalThis;
    globalThis.window.utools = shim.createUtoolsShim();
    require(${JSON.stringify(path.join(ROOT, 'public/preload/services.js'))});
    const keys = Object.keys(globalThis.window.services);
    process.stdout.write(JSON.stringify({
      count: keys.length,
      hasPageServices: typeof globalThis.window.capyparaPageServices,
      hasInstallSkill: keys.includes('installSkill'),
      hasGetLocale: keys.includes('getLocale'),
      hasReadClaudeSettings: keys.includes('readClaudeSettings'),
      hasPickDir: keys.includes('pickSubscriptionCookieDir'),
    }));
  `
  const res = spawnSync(process.execPath, ['-e', script], {
    env: {
      ...process.env,
      CAPYPARA_DATA_DIR: DATA,
      CAPYPARA_NO_MODEL_CATALOG_REFRESH: '1',
      CAPYPARA_LOCALE: 'zh-CN',
    },
    encoding: 'utf8',
    timeout: 60000,
  })
  fs.rmSync(DATA, { recursive: true, force: true })
  ok(res.status === 0, '桌面模式 preload 可以装载', (res.stderr || '').slice(-400))
  if (res.status === 0) {
    const out = JSON.parse(res.stdout.trim().split('\n').pop())
    ok(out.count > 400, `桌面版挂载全部方法（got=${out.count}）`)
    ok(out.hasPageServices === 'undefined', '桌面版不暴露 uTools 页面激活接口')
    ok(out.hasInstallSkill === true && out.hasReadClaudeSettings === true, '桌面版配置 / 安装方法可用')
    ok(out.hasGetLocale === true, '桌面版保留 panel 使用的 getLocale')
    ok(out.hasPickDir === false, 'pickSubscriptionCookieDir 由 sidecar 在装载后单独挂载')
  }
}

console.log(`\n${failed === 0 ? '✅' : '❌'} passed=${passed} failed=${failed}`)
process.exit(failed === 0 ? 0 : 1)
