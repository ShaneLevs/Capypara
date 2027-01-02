// uTools 快捷面板冒烟测试：能力判定、动态指令、机器语言/统计单位读取、IPC 服务白名单。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-quick-panel-'))
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-quick-panel-data-'))
process.env.CAPYPARA_DATA_DIR = DATA
process.env.CAPYPARA_LOCALE = 'zh-CN'

// 品牌/预设数据不随包分发：把 tests/fixtures 样本写成运行时缓存包，preload 侧品牌解析只读这份缓存
{
  const ROOT = path.join(__dirname, '..')
  const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/model-catalog.json'), 'utf8'))
  const cacheDir = path.join(DATA, 'cache', 'model-catalog')
  fs.mkdirSync(cacheDir, { recursive: true })
  fs.writeFileSync(
    path.join(cacheDir, 'catalog.json'),
    JSON.stringify({ schemaVersion: 1, fetchedAt: 1, generatedAt: '', presets: fixture.presets, brands: fixture.brands }),
    'utf8',
  )
}

let passed = 0
let failed = 0
const ok = (cond, name, detail) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.error(`  ✗ ${name}${detail ? `（${detail}）` : ''}`) }
}

const windows = []
const features = new Map()
const dispatchedEvents = []
const mainShown = []
const redirects = []
const windowStub = () => {
  const win = {
    destroyed: false,
    visible: false,
    size: [400, 420],
    position: [100, 100],
    topLevel: null,
    sent: [],
    show() { this.visible = true },
    focus() {},
    hide() { this.visible = false },
    close() { this.destroyed = true; this.visible = false },
    isDestroyed() { return this.destroyed },
    isVisible() { return this.visible },
    setSize(width, height) { this.size = [width, height] },
    getPosition() { return this.position.slice() },
    setPosition(x, y) { this.position = [x, y] },
    setAlwaysOnTop(flag, level) { this.topLevel = flag ? (level || 'always') : null },
    setVisibleOnAllWorkspaces() {},
    webContents: { send: (channel, payload) => win.sent.push([channel, payload]) },
  }
  return win
}

const ipcHandlers = new Map()
global.window = {
  location: { href: 'file:///plugin/index.html', origin: '' },
  dispatchEvent: (event) => {
    dispatchedEvents.push(event)
    return true
  },
  utools: {
    getPath: () => HOME,
    getNativeId: () => 'quick-panel-native',
    getCursorScreenPoint: () => ({ x: 100, y: 100 }),
    getDisplayNearestPoint: () => ({
      workArea: { x: 0, y: 0, width: 1200, height: 800 },
      bounds: { x: 0, y: 0, width: 1200, height: 800 },
    }),
    createBrowserWindow: (url, options, callback) => {
      const win = windowStub()
      windows.push({ url, options, callback, win })
      if (callback) setImmediate(callback)
      return win
    },
    sendToParent: () => {},
    hideMainWindow: () => true,
    showMainWindow: () => {
      mainShown.push(true)
      return true
    },
    redirect: (label, payload) => {
      redirects.push([label, payload])
      return true
    },
    redirectHotKeySetting: () => {},
    getCmdHotKey: () => null,
    setFeature: (feature) => features.set(feature.code, feature),
    removeFeature: (code) => features.delete(code),
    onPluginEnter: (callback) => ipcHandlers.set('enter', callback),
    db: {
      get: () => null,
      put: () => ({ ok: true }),
      remove: () => ({ ok: true }),
      allDocs: () => [],
    },
    shellOpenPath: () => {},
    shellOpenExternal: () => {},
    copyText: () => {},
    showOpenDialog: () => null,
    isWindows: () => false,
    isMacOS: () => true,
    isLinux: () => false,
  },
  services: {
    getLocale: () => 'zh-CN',
    getAutoRouteStatus: () => ({ running: true, port: 17877 }),
    readAutoRouteConfig: () => ({ enabled: true, port: 17877 }),
    writeAutoRouteConfig: (patch) => patch,
    getGatewayRouteOptions: () => [],
    getSkillCategories: () => ({ categories: [], activeIds: [], enabled: false }),
    setActiveSkillCategories: () => ({}),
    readCommonUsageForTray: () => [],
    collectCommonUsageAsync: async () => ({}),
    getSubscriptionsTray: () => [],
    refreshSubscription: async () => ({}),
    refreshSubscriptions: async () => ({}),
    stopAutoRoute: async () => ({}),
    startAutoRoute: async () => ({}),
  },
}

// Electron 由宿主提供；测试里只验证主 preload 能拿到 ipcRenderer 注册回调。
const Module = require('node:module')
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { ipcRenderer: { on: (channel, cb) => ipcHandlers.set(channel, cb) } }
  return originalLoad.call(this, request, parent, isMain)
}

const support = require('../public/preload/services/panel-support')
const localDb = require('../public/preload/services/local-db')
globalThis.__CAPYPARA_USE_LOCAL_DB__ = true
const nativeId = localDb.getNativeId()
const panel = require('../public/preload/services/panel')
const commands = require('../public/preload/services/commands')

async function main() {
  console.log('1. 能力判定与指令注册')
  ok(support.isSupported() === true, 'uTools 宿主支持快捷面板')
  commands.syncQuickPanelFeature()
  const feature = features.get(panel.PANEL_CODE)
  ok(!!feature, 'quickPanel 动态指令已注册')
  ok(feature && feature.mainHide === true, '动态指令不主动拉起主窗口')
  ok(feature && feature.cmds.includes(panel.PANEL_CMD), '动态指令包含功能指令')

  console.log('\n2. 主窗口语言与统计单位从机器档读取')
  const db = require('../public/preload/services/db')
  db.put({ _id: `locale_${nativeId}`, locale: 'en-US' })
  db.put({ _id: `stats_unit_${nativeId}`, unit: 'cn' })
  const context = panel.panelContext()
  ok(context.locale === 'en-US', '语言按本机文档读取')
  ok(context.statsUnit === 'cn', '统计单位按本机文档读取')
  ok(context.i18n.setHotkey === 'Set hotkey', '文案按语言选择')

  console.log('\n3. 入口拉起独立窗口')
  panel.init()
  ok(typeof panel.handleEnter === 'function', '导出统一入口处理函数')
  ok(panel.isPanelEntry({ code: 'quickPanel' }) === true, '快捷面板 code 命中入口')
  ok(panel.isPanelEntry({ code: 'commonConfig', payload: '快捷面板' }) === true, '指令文案落到默认功能时仍命中入口')
  ok(panel.isPanelEntry({ code: 'commonConfig', payload: 'Capypara' }) === false, '普通通用配置入口不误命中')
  panel.handleEnter({ code: panel.PANEL_CODE, type: 'text', payload: '', from: 'hotkey' })
  await new Promise((resolve) => setImmediate(resolve))
  ok(windows.length === 1, '创建 1 个自定义窗口')
  ok(windows[0] && windows[0].url === 'panel.html', '生产环境加载相对页面')
  ok(windows[0] && windows[0].options.show === false, '页面加载前不显示窗口')
  ok(windows[0] && windows[0].options.webPreferences.preload === 'preload/panel-bridge.js', '自定义窗口加载 IPC preload')
  ok(windows[0] && windows[0].win.visible === true, '页面加载完成后显示窗口')

  console.log('\n4. IPC 白名单与动作')
  const rpcHandler = ipcHandlers.get(panel.IPC_REQUEST)
  ok(typeof rpcHandler === 'function', '注册了服务调用 IPC')
  await rpcHandler({}, { id: 'ctx', method: 'getPanelContext', args: [] })
  await rpcHandler({}, { id: 'status', method: 'getAutoRouteStatus', args: [] })
  await rpcHandler({}, { id: 'bad', method: 'readClaudeJson', args: [] })
  const sent = windows[0].win.sent
  const byId = Object.fromEntries(sent.map(([channel, payload]) => [payload.id, payload]))
  ok(byId.ctx && byId.ctx.ok === true, '上下文调用成功')
  ok(byId.status && byId.status.value.running === true, '白名单服务调用成功')
  ok(byId.bad && byId.bad.ok === false, '白名单外调用被拒绝')

  const actionHandler = ipcHandlers.get(panel.IPC_ACTION)
  ok(typeof actionHandler === 'function', '注册了动作 IPC')
  await actionHandler({}, { id: 'height', action: 'report-height', args: { height: 999 } })
  ok(windows[0].win.size[1] === 600, '窗口高度被限制到上限')
  await actionHandler({}, { action: 'drag-window', args: { phase: 'start', x: 500, y: 500 } })
  await actionHandler({}, { action: 'drag-window', args: { phase: 'move', x: 540, y: 520 } })
  ok(windows[0].win.position.join(',') === '140,120', '拖动标题栏按指针位移移动窗口')
  await actionHandler({}, { action: 'drag-window', args: { phase: 'end', x: 540, y: 520 } })
  await actionHandler({}, { action: 'drag-window', args: { phase: 'move', x: 700, y: 700 } })
  ok(windows[0].win.position.join(',') === '140,120', '拖动结束后不再移动窗口')
  await actionHandler({}, { id: 'panel2', action: 'report-height', args: { height: 360 } })
  ok(windows[0].win.size.join(',') === '400,360', '面板高度按内容上报，宽度固定 400')
  await actionHandler({}, { id: 'hide', action: 'hide', args: {} })
  ok(windows[0].win.destroyed === true, '隐藏动作关闭自定义窗口')

  panel.handleEnter({ code: panel.PANEL_CODE, type: 'text', payload: '', from: 'hotkey' })
  await new Promise((resolve) => setImmediate(resolve))
  ok(windows.length === 2 && windows[1].win.visible === true, '隐藏后再次触发入口重新打开面板')
  ok(windows[1].win.topLevel === 'floating', '面板保持置顶层级')
  panel.handleEnter({ code: panel.PANEL_CODE, type: 'text', payload: '', from: 'hotkey' })
  ok(windows[1].win.destroyed === true, '面板已显示时再次触发入口将其关闭')
  ok(windows[1].options.movable === true, '窗口允许移动')

  panel.handleEnter({ code: panel.PANEL_CODE, type: 'text', payload: '', from: 'hotkey' })
  await new Promise((resolve) => setImmediate(resolve))
  const manageWindow = windows[2] && windows[2].win
  await actionHandler({}, { id: 'manage-subs', action: 'manage-subscriptions', args: {} })
  ok(!!manageWindow && manageWindow.destroyed === true, '订阅管理动作收起面板')
  ok(mainShown.length === 1, '订阅管理动作显示主窗口')
  ok(
    redirects.some(([label]) => Array.isArray(label) && label[0] === 'Capypara' && label[1] === '通用配置'),
    '订阅管理动作进入通用配置',
  )
  const navEvent = dispatchedEvents.find((event) => event && event.type === 'capypara-navigate')
  ok(
    !!navEvent && !!navEvent.detail && navEvent.detail.app === 'common' && navEvent.detail.tab === 'subscription',
    '订阅管理动作派发主窗口导航事件',
  )

  console.log('\n5. uTools 标题栏')
  const panelHtml = fs.readFileSync(path.join(__dirname, '../shared/panel/panel.html'), 'utf8')
  const bridgeSource = fs.readFileSync(path.join(__dirname, '../public/preload/panel-bridge.js'), 'utf8')
  ok(panelHtml.includes('id="panel-head"'), '面板包含标题栏')
  ok(panelHtml.includes('id="panel-close"'), '标题栏包含关闭按钮')
  ok(panelHtml.includes('html.cc-panel-utools .panel-head'), '标题栏只在 uTools 版显示')
  ok(panelHtml.includes('-webkit-app-region: drag'), '标题栏声明系统拖动区域')
  ok(panelHtml.includes("dragWindow('move'"), '标题栏提供指针拖动兜底')
  ok(bridgeSource.includes('function dragWindow'), '自定义窗口 bridge 转发拖动动作')

  console.log('\n6. 网关 / 用量重构')
  ok(!panelHtml.includes('id="mini"'), '面板不再包含小浮窗容器')
  ok(!panelHtml.includes('cc-mini'), '不再保留小浮窗样式与贴边布局')
  ok(!panelHtml.includes('data-action="shrink"'), '底部不再提供缩小按钮')
  ok(!panelHtml.includes('renderMini'), '不再保留小浮窗渲染逻辑')
  ok(!panelHtml.includes('mini-close') && !panelHtml.includes('mini-expand'), '不再保留小浮窗动作')
  ok(panelHtml.includes('LIVE_STATUS_REFRESH_MS = 500'), '浮窗实时状态每 500ms 刷新')
  ok(!panelHtml.includes('id="scope"'), '网关统计不再提供口径切换')
  ok(panelHtml.includes("t('todayStats')"), '网关统计固定展示今日口径')
  ok(panelHtml.includes('history.today'), '今日统计读取 history.today')
  ok(panelHtml.includes('id="tps-pill"'), '实时输出速率放在网关状态行')
  ok(panelHtml.includes("+ '<small>tps</small>'"), '实时速率胶囊直接标注 tps 单位')
  ok(panelHtml.includes('today-grid'), '今日统计为 2×2 网格')
  ok(panelHtml.includes('id="mapping-summary"') || panelHtml.includes('mapping-summary'), '映射行收起态为流式单行')
  ok(panelHtml.includes('data-mapping-toggle'), '映射行点击展开行内编辑')
  ok(panelHtml.includes('mapping-editor'), '映射展开态在行内编辑别名 / 策略 / 多模型')
  ok(panelHtml.includes('brandMarkHtml(model.markKey, routeLogos'), '映射目标沿用模型品牌图标')
  ok(panelHtml.includes('function targetMarkHtml'), '映射目标图标按供应商 + 模型 ID 解析')
  ok(panelHtml.includes('category-wrap'), 'Skill 分类容器为分组卡内平铺')
  ok(panelHtml.includes('flex-wrap: wrap'), 'Skill 分类自动换行，不做横向滚动')
  ok(!panelHtml.includes('overflow-x: auto'), 'Skill 分类不横向滚动')
  ok(panelHtml.includes('id="usage-total-value"'), '用量页展示近 14 天总量摘要')
  ok(panelHtml.includes('usageDailyAvg'), '用量页展示日均值')
  ok(panelHtml.includes('grid-template-columns: 1fr 1fr'), '排行榜图例为两列布局')
  ok(panelHtml.includes('legend-value'), '图例带占比数值')
  ok(panelHtml.includes('agentMarkHtml'), '用量页 Agent 维度使用彩色 Agent 图标')
  ok(panelHtml.includes('brandMarkHtml(cat.markKey, usageLogos'), '用量页模型维度使用品牌图标')
  ok(panelHtml.includes('id="subs-manage"'), '订阅区提供管理入口')
  ok(panelHtml.includes("invokeAction('manage-subscriptions')"), '订阅管理按钮请求直达订阅页的动作')
  ok(panelHtml.includes('id="subs-refresh"'), '订阅区提供全部刷新按钮')
  ok(panelHtml.includes('sub-peak-pill'), '余额型订阅显示峰谷标签')
  const desktopAdapter = fs.readFileSync(path.join(__dirname, '../shared/panel/desktop-adapter.js'), 'utf8')
  ok(desktopAdapter.includes('tray_popup_drag'), '桌面版拖动走原生命令')
  ok(!desktopAdapter.includes('separateMiniWindow'), '桌面版不再声明独立小浮窗能力')
  ok(!desktopAdapter.includes('mini_popup_open'), '桌面版不再调用小浮窗命令')
  const rustSource = fs.readFileSync(path.join(__dirname, '../src-tauri/src/main.rs'), 'utf8')
  ok(rustSource.includes('fn tray_popup_drag'), 'Rust 暴露托盘弹窗拖动命令')
  ok(rustSource.includes('"manage-subscriptions"'), 'Rust 托盘动作支持订阅管理')
  ok(rustSource.includes('capypara-navigate'), 'Rust 托盘动作派发主窗口导航事件')
  ok(!rustSource.includes('MINI_POPUP'), 'Rust 不再创建独立小浮窗窗口')
  ok(!rustSource.includes('fn mini_popup_'), 'Rust 不再保留小浮窗命令')
  ok(!rustSource.includes('MINI_DOCK_THRESHOLD'), 'Rust 不再保留贴边吸附逻辑')

  console.log('\n7. 托盘模型图标契约')
  // 面板是原生 JS，拿不到渲染层的品牌解析：网关清单与用量都必须自带 markKey，
  // 并附一次本次出现的 logos，避免整包 200KB 图标每次都传。
  const routePayload = panel.SERVICE_METHODS.has('getGatewayRouteOptions')
  ok(routePayload === true, '网关清单仍在托盘白名单里')
  // 直接验 preload 的返回结构（临时 HOME，绝不碰真实配置）
  const common = require('../public/preload/services/common')
  const db2 = require('../public/preload/services/db')
  db2.put({
    _id: 'common_providers',
    data: {
      providers: [
        {
          name: 'DeepSeek 官方',
          baseUrl: 'https://api.deepseek.com',
          api: 'openai-completions',
          apiKey: '',
          models: [
            { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', contextWindow: 128000 },
            { id: 'flash', name: 'flash', contextWindow: 0 },
          ],
        },
      ],
    },
  })
  const options = common.getGatewayRouteOptions()
  ok(Array.isArray(options.providers) && options.providers.length === 1, '网关清单返回供应商数组')
  const models = (options.providers[0] && options.providers[0].models) || []
  ok(models.length === 2, '模型清单保留全部模型')
  ok(models.every((m) => Object.prototype.hasOwnProperty.call(m, 'markKey')), '每个模型都带 markKey 字段')
  const hit = models.find((m) => m.id === 'deepseek-v4-pro')
  const alias = models.find((m) => m.id === 'flash')
  ok(!!hit && hit.markKey === 'deepseek', `命中品牌的模型给出 logo id（实际 ${hit && hit.markKey}）`)
  ok(!!alias && alias.markKey === '', `未命中的模型 markKey 为空串（实际 ${JSON.stringify(alias && alias.markKey)}）`)
  ok(!!options.logos && typeof options.logos === 'object', '响应附 logos 字典')
  ok(
    Object.keys(options.logos || {}).sort().join(',') === [...new Set(models.map((m) => m.markKey).filter(Boolean))].sort().join(','),
    'logos 只包含被引用的 key',
  )
  ok(!!options.logos[hit.markKey] && /\S/.test(options.logos[hit.markKey].body || ''), 'logos 里的条目带 SVG body')
  ok(!!options.logos[hit.markKey] && /\S/.test(options.logos[hit.markKey].viewBox || ''), 'logos 里的条目带 viewBox')

  // 用量：模型维度每行带 markKey（三元组 [名字, tokens, markKey]），并附 logos
  const usage = require('../public/preload/services/usage')
  const today = usage.localDayKey(new Date())
  usage.saveAgentUsage('claude', [
    {
      date: today,
      tokens: 1200,
      inputTokens: 1000,
      outputTokens: 200,
      models: { 'claude-sonnet-4-6': { inputTokens: 1000, outputTokens: 200 } },
    },
  ])
  const tray = usage.readCommonUsageForTray(7)
  ok(tray && Array.isArray(tray.days), '用量返回 { days, logos } 结构')
  ok(tray && !!tray.logos && typeof tray.logos === 'object', '用量响应附 logos 字典')
  const modelRows = tray.days.flatMap((d) => d.models)
  ok(modelRows.length > 0, '用量里有模型行')
  ok(modelRows.every((row) => row.length === 3), '模型行是 [名字, tokens, markKey]')
  const knownRow = modelRows.find((row) => row[0] === 'claude-sonnet-4-6')
  ok(!!knownRow && knownRow[2] === 'claude', `按名字命中时给出 Claude 模型图标（实际 ${knownRow && knownRow[2]}）`)
  ok(
    modelRows.every((row) => row[2] === '' || Object.keys(tray.logos).includes(row[2])),
    '用量 logos 覆盖被引用的 markKey',
  )

  console.log('\n8. 桌面 / 旧宿主降级')
  globalThis.__CAPYPARA_DESKTOP__ = true
  ok(support.isSupported() === false, '桌面 sidecar 不注册快捷面板')
  delete globalThis.__CAPYPARA_DESKTOP__
  delete global.window.utools.createBrowserWindow
  ok(support.isSupported() === false, '缺少 createBrowserWindow 时降级')

  console.log('\n9. 入口注册不被生命周期回调覆盖')
  const servicesSource = fs.readFileSync(path.join(__dirname, '../public/preload/services.js'), 'utf8')
  const appSource = fs.readFileSync(path.join(__dirname, '../src/App.vue'), 'utf8')
  ok((servicesSource.match(/window\.utools\.onPluginEnter\(/g) || []).length === 1, 'preload 只注册一个 onPluginEnter')
  ok(servicesSource.includes('panel.handleEnter(action)'), 'preload 入口回调里处理快捷面板')
  ok(appSource.includes('handleQuickPanelEnter'), '页面把 enter 转回 preload')
  ok(appSource.includes('capypara-navigate'), '页面监听主窗口导航事件')
  const switchSource = fs.readFileSync(path.join(__dirname, '../src/Switch/index.vue'), 'utf8')
  ok(switchSource.includes('applyNavigation'), 'Switch 处理主窗口导航请求')
  ok(switchSource.includes('navigation-consumed'), 'Switch 应用导航后通知清理')

  fs.rmSync(HOME, { recursive: true, force: true })
  fs.rmSync(DATA, { recursive: true, force: true })
  Module._load = originalLoad
  console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
  process.exit(failed ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
