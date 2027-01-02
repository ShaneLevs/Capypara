// 桌面版专属的订阅登录态采集：
//   1. 从本机浏览器 Cookie 库读取指定站点会话（macOS Keychain / Windows DPAPI 解密）；
//   2. 从 Chromium localStorage（LevelDB）读取指定键（DeepSeek userToken / Wylon 登录态）；
//   3. 读取 Cline 本机登录态（adapter.discover）。
//
// 这个模块只随桌面 sidecar 发布；uTools 构建会把它和 browser-cookies /
// browser-localstorage / 两个 worker 一起排除，uTools 版改用 uBrowser 登录窗口。
const legacy = require('./legacy')
const { inspectDir } = require('./browser-cookies')
const { createWorkerRunner, resolveWorkerPath } = require('./worker-runner')

const CAPTURE_TIMEOUT_MS = 25 * 1000
const captureTimeoutMs = () => {
  const override = Number(legacy.readEnv('cookieCaptureTimeoutMs'))
  return Number.isFinite(override) && override > 0 ? override : CAPTURE_TIMEOUT_MS
}

const scanWithWorker = (workerFile, payload, label = 'cookie') =>
  new Promise((resolve) => {
    let runner = null
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        if (runner) runner.terminate()
      } catch {
        /* ignore */
      }
      resolve(value)
    }
    const timer = setTimeout(() => finish({ timeout: true }), captureTimeoutMs())
    try {
      runner = createWorkerRunner(resolveWorkerPath(workerFile), {
        forceChild: legacy.readEnv('cookieWorkerTransport') === 'child',
        label,
      })
    } catch (e) {
      finish({ error: `worker_unavailable: ${(e && e.message) || e}` })
      return
    }
    // worker 每任务一个：扫描是一次性的重活，复用线程反而要处理上一次的钥匙串状态
    runner.on('message', (msg) => {
      if (!msg || msg.id !== 1) return
      if (msg.ok) finish(msg.result || {})
      else finish({ error: msg.error || 'scan_failed' })
    })
    runner.on('error', (e) => finish({ error: (e && e.message) || 'worker_error' }))
    runner.on('exit', (code) => finish({ error: `worker_exit_${code}` }))
    try {
      runner.postMessage({ ...payload, id: 1 })
    } catch (e) {
      finish({ error: (e && e.message) || 'worker_post_failed' })
    }
  })

const hasCookieTargets = (adapter) =>
  (adapter.authKind || 'cookie') === 'cookie' &&
  !adapter.manualCookieOnly &&
  Array.isArray(adapter.cookieHosts) &&
  adapter.cookieHosts.length > 0 &&
  Array.isArray(adapter.cookieNames) &&
  adapter.cookieNames.length > 0

const hasLocalStorageTargets = (adapter) =>
  Array.isArray(adapter.localStorageOrigins) &&
  adapter.localStorageOrigins.length > 0 &&
  Array.isArray(adapter.localStorageKeys) &&
  adapter.localStorageKeys.length > 0

const hasLocalStorageCredential = (adapter) =>
  (adapter.authKind || 'cookie') === 'apiKey' &&
  !adapter.platformToken &&
  hasLocalStorageTargets(adapter)

// 把浏览器侧的具体失败形态收敛成共享层认识的错误码，共享层不再出现
// keychain / appBound / supported 这些桌面专属字段。
const scanCookies = async (payload) => {
  const raw = await scanWithWorker('cookie-worker.js', payload, 'cookie')
  if (!raw || raw.error) return raw
  if (raw.keychainBlocked) return { error: 'credential_store_denied' }
  if (raw.appBound) return { error: 'app_bound' }
  if (raw.supported === false) return { error: 'unsupported' }
  return raw
}

const provider = {
  mode: 'browser',
  supportsCustomDirs: true,
  supportsLoginWindow: false,
  supportsAutoRead: true,
  canCaptureCookie: hasCookieTargets,
  canCapturePlatformToken: hasLocalStorageTargets,
  canCaptureCredential: hasLocalStorageCredential,
  canDiscover: (adapter) => typeof adapter.discover === 'function',
  scanCookies,
  scanLocalStorage: (payload) =>
    scanWithWorker('localstorage-worker.js', payload, 'localstorage'),
  inspectDir,
  discover: (adapter, extra) => adapter.discover(extra),
}

const register = (subscriptions) => {
  if (!subscriptions || typeof subscriptions.setCaptureProvider !== 'function') {
    throw new Error('subscriptions module does not support capture provider registration')
  }
  subscriptions.setCaptureProvider(provider)
  return provider
}

module.exports = { register, provider }
