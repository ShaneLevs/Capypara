// uTools 订阅登录窗口冒烟测试：node tests/smoke-subscription-login-window-test.cjs
//
// 用假的 uBrowser 验证：
//   1. uTools provider 只暴露 login-window 模式，不提供本机浏览器目录选择；
//   2. 没有打开登录窗口时读取返回 login_required，而不是回退到系统浏览器；
//   3. openLogin 打开插件登录窗口后，只读取适配器声明的 Cookie 名 / localStorage 键；
//   4. 手动 Cookie 型（Alibaba）仍走系统浏览器，不打开 uBrowser。
process.env.CAPYPARA_LOCALE = process.env.CAPYPARA_LOCALE || 'zh-CN'

const store = new Map()
let rev = 0
const externalOpened = []
const ubrowserCalls = []
let nextWindowId = 1

const cookieStore = [
  { name: '__Secure-better-auth.session_token', value: 'od-session' },
  { name: 'unrelated', value: 'must-not-be-read' },
]
const localStorageStore = new Map([
  ['userToken', '{"value":"ds-platform-token"}'],
  ['neo-dashboard-auth-session', '{"accessToken":"wylon-session"}'],
])

const makeChain = (ops) => ({
  goto(url) {
    return makeChain([...ops, { type: 'goto', url }])
  },
  cookies(filter) {
    return makeChain([...ops, { type: 'cookies', filter }])
  },
  evaluate(fn, args) {
    return makeChain([...ops, { type: 'evaluate', fn, args }])
  },
  run(target) {
    if (target && typeof target === 'object') {
      ubrowserCalls.push({ ops, options: target })
      return Promise.resolve([undefined, { id: nextWindowId++ }])
    }
    ubrowserCalls.push({ ops, windowId: target })
    const op = ops[ops.length - 1]
    let result
    if (op && op.type === 'cookies') {
      result = cookieStore
        .filter((cookie) => !op.filter.name || cookie.name === op.filter.name)
        .map((cookie) => ({ name: cookie.name, value: cookie.value }))
    } else if (op && op.type === 'evaluate') {
      result = op.fn(op.args)
    }
    return Promise.resolve([result, { id: target }])
  },
})

global.window = {
  localStorage: {
    getItem: (key) => (localStorageStore.has(key) ? localStorageStore.get(key) : null),
  },
  utools: {
    getNativeId: () => 'login-window-test',
    shellOpenExternal: (url) => {
      externalOpened.push(url)
    },
    ubrowser: {
      goto: (url) => makeChain([{ type: 'goto', url }]),
      cookies: (filter) => makeChain([{ type: 'cookies', filter }]),
      evaluate: (fn, args) => makeChain([{ type: 'evaluate', fn, args }]),
    },
    db: {
      get: (id) => {
        const doc = store.get(id)
        return doc ? JSON.parse(JSON.stringify(doc)) : null
      },
      put: (doc) => {
        const next = { ...doc, _rev: `${++rev}-x` }
        store.set(doc._id, next)
        return { ok: true, id: doc._id, rev: next._rev }
      },
      remove: (id) => {
        store.delete(id)
        return { ok: true }
      },
    },
  },
}

const subs = require('../public/preload/services/subscriptions')
const capture = require('../public/preload/services/subscription-capture-utools')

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

;(async () => {
  capture.register(subs)
  subs._internal.setConsentForTest(true)

  console.log('1. 能力与适配器声明')
  const caps = subs.getCaptureCapabilities()
  ok(caps.mode === 'login-window', 'uTools provider 是 login-window 模式')
  ok(caps.supportsLoginWindow === true, '支持插件登录窗口')
  ok(caps.supportsCustomDirs === false, '不提供本机浏览器目录选择')
  const providers = subs.getProviders()
  ok(providers.find((p) => p.id === 'open-design')?.manualCookieOnly === false, 'Open Design 支持窗口登录')
  ok(providers.find((p) => p.id === 'alibaba')?.manualCookieOnly === true, 'Alibaba 仍为手动 Cookie')
  ok(providers.find((p) => p.id === 'cline')?.discoverable === false, 'uTools 不自动读取 Cline 本机登录态')

  console.log('2. 未打开登录窗口时不会回退到系统浏览器')
  const before = await subs.probeCookie('open-design')
  ok(before.found === false && before.error === 'login_required', '读取 Cookie 返回 login_required')
  const beforePlatform = await subs.probePlatformToken('deepseek')
  ok(
    beforePlatform.found === false && beforePlatform.error === 'login_required',
    '读取平台登录态返回 login_required',
  )
  ok(ubrowserCalls.length === 0, '未打开窗口时没有调用 uBrowser')

  console.log('3. 打开插件登录窗口并读取指定 Cookie')
  const opened = await subs.openLogin('open-design', {})
  ok(opened.ok === true, 'openLogin 打开 uBrowser 窗口')
  ok(
    ubrowserCalls[0].ops.some(
      (op) => op.type === 'goto' && op.url === 'https://open-design.ai/cloud/dashboard',
    ),
    '登录窗口打开的是适配器声明的登录页',
  )
  const cookieProbe = await subs.probeCookie('open-design')
  ok(cookieProbe.found === true, '登录后读到 Cookie')
  ok(cookieProbe.browser === 'uBrowser', '来源标记为插件登录窗口')
  const cookieCall = ubrowserCalls.find((call) =>
    call.ops.some((op) => op.type === 'cookies' && op.filter.name === '__Secure-better-auth.session_token'),
  )
  ok(!!cookieCall, '只按声明的 Cookie 名查询')
  const stepOpen = await subs.openLogin('stepfun', {})
  ok(stepOpen.ok === true, 'StepFun 登录窗口已打开')
  const stepProbe = await subs.probeCookie('stepfun')
  ok(
    stepProbe.found === false && stepProbe.error === 'not_found',
    '窗口里还没有目标 Cookie 时按未找到处理',
  )
  ok(stepProbe.supported !== false, '不会把未登录误报成环境不支持')

  console.log('4. localStorage 型平台登录态')
  const openedDs = await subs.openLogin('deepseek', {})
  ok(openedDs.ok === true, 'DeepSeek 登录窗口已打开')
  const platformProbe = await subs.probePlatformToken('deepseek')
  ok(platformProbe.found === true, '读到 DeepSeek userToken')
  const openedWylon = await subs.openLogin('wylon', {})
  ok(openedWylon.ok === true, 'Wylon 登录窗口已打开')
  const wylonProbe = await subs.probePlatformToken('wylon')
  ok(wylonProbe.found === true, '读到 Wylon 登录态')

  console.log('5. 手动 Cookie 型仍走系统浏览器')
  const external = await subs.openLogin('alibaba', { variant: 'cn' })
  ok(external.ok === true && external.external === true, 'Alibaba 走外部浏览器')
  ok(externalOpened.length === 1, '调用了一次 shellOpenExternal')
  ok(
    !ubrowserCalls.some((call) =>
      call.ops.some((op) => op.type === 'goto' && String(op.url).includes('aliyun.com')),
    ),
    'Alibaba 没有打开 uBrowser',
  )

  console.log('6. 桌面 provider 仍保留浏览器采集能力')
  const desktopCapture = require('../public/preload/services/subscription-capture-desktop')
  ok(desktopCapture.provider.mode === 'browser', '桌面 provider 是本机浏览器模式')
  ok(desktopCapture.provider.supportsCustomDirs === true, '桌面版支持手选浏览器目录')
  ok(
    desktopCapture.provider.canCaptureCookie({
      authKind: 'cookie',
      cookieHosts: ['example.test'],
      cookieNames: ['sid'],
    }) === true,
    '桌面版仍可读取声明的 Cookie',
  )
  ok(
    desktopCapture.provider.canDiscover({ discover: () => null }) === true,
    '桌面版仍可发现 Cline 本机登录态',
  )

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
