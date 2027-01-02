// 桌面版专属的订阅登录态采集：
//   1. 从本机浏览器 Cookie 库读取指定站点会话（macOS Keychain / Windows DPAPI 解密）；
//   2. 从 Chromium localStorage（LevelDB）读取指定键（DeepSeek userToken / Wylon 登录态）；
//   3. 读取 Cline 本机登录态（adapter.discover）。
//
// 这个模块只随桌面 sidecar 发布；uTools 构建会把它和 browser-cookies /
// browser-localstorage / 两个 worker 一起排除，uTools 版改用 uBrowser 登录窗口。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const legacy = require('./legacy')
const { t } = require('./i18n')
const { inspectDir } = require('./browser-cookies')
const { createWorkerRunner, resolveWorkerPath } = require('./worker-runner')

let subscriptionsRef = null
// 用户通过系统目录选择器确认过的目录；只在本次运行内有效，重启后位于已知浏览器
// 数据根目录内的路径仍会通过校验。
let approvedCookieDirs = new Set()

const allowedCookieRoots = () => {
  const home = os.homedir()
  const roots = [
    path.join(home, 'Library', 'Application Support'),
    path.join(home, 'AppData', 'Local'),
    path.join(home, 'AppData', 'Roaming'),
    path.join(home, '.config'),
    path.join(home, '.mozilla'),
  ]
  return roots.map((p) => path.resolve(p))
}

// 只接受绝对路径，且要么来自系统选择器，要么位于已知浏览器数据根目录内；
// 渲染层不能凭字符串直接指向任意本机目录。
const normalizeCustomDirs = (dirs) =>
  Array.from(
    new Set(
      (Array.isArray(dirs) ? dirs : [])
        .map((d) => (typeof d === 'string' ? d.trim() : ''))
        .filter((d) => {
          if (!d || !path.isAbsolute(d)) return false
          const resolved = path.resolve(d)
          if (approvedCookieDirs.has(resolved)) return true
          const filename = path.basename(resolved).toLowerCase()
          if (filename === 'cookies' || filename.endsWith('.sqlite')) return false
          return allowedCookieRoots().some((root) => {
            const rel = path.relative(root, resolved)
            return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
          })
        }),
    ),
  ).slice(0, 8)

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
  const safePayload = {
    ...payload,
    customDirs: normalizeCustomDirs(payload && payload.customDirs),
  }
  const raw = await scanWithWorker('cookie-worker.js', safePayload, 'cookie')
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
    scanWithWorker(
      'localstorage-worker.js',
      { ...payload, customDirs: normalizeCustomDirs(payload && payload.customDirs) },
      'localstorage',
    ),
  inspectDir,
  discover: (adapter, extra) => adapter.discover(extra),
}

/**
 * 桌面版：让用户手选一个浏览器数据目录（浏览器清单之外的兜底）。
 * 返回 {ok, dir, kind, name, dbCount} 或 {ok:false, canceled:true}；
 * 目录存在但没有 Cookie 库时 ok:false + kind:'unknown'，UI 据此提示选错了。
 */
const pickCookieDir = async () => {
  const requireConsent = subscriptionsRef && subscriptionsRef._internal
    ? subscriptionsRef._internal.requireSubscriptionConsent
    : null
  if (typeof requireConsent === 'function') requireConsent()
  let picked = null
  try {
    picked = window.utools.showOpenDialog({
      title: t('service.subscription.pickDirTitle'),
      properties: ['openDirectory'],
      buttonLabel: t('service.subscription.pickDirConfirm'),
    })
  } catch (e) {
    console.error('[subscriptions] 选择目录失败:', e)
    return { ok: false, error: 'dialog_failed' }
  }
  const dir = Array.isArray(picked) ? picked[0] : picked
  if (!dir) return { ok: false, canceled: true }
  const info = inspectDir(dir)
  if (!info.ok) return { ok: false, dir, kind: info.kind || 'unknown', error: 'no_cookie_db' }
  const resolved = path.resolve(dir)
  try {
    if (!fs.statSync(resolved).isDirectory()) {
      return { ok: false, dir, kind: info.kind || 'unknown', error: 'no_cookie_db' }
    }
  } catch (e) {
    return { ok: false, dir, kind: info.kind || 'unknown', error: 'no_cookie_db' }
  }
  approvedCookieDirs.add(resolved)
  return { ok: true, dir: resolved, kind: info.kind, name: info.name, dbCount: info.dbCount }
}

const register = (subscriptions) => {
  if (!subscriptions || typeof subscriptions.setCaptureProvider !== 'function') {
    throw new Error('subscriptions module does not support capture provider registration')
  }
  subscriptionsRef = subscriptions
  subscriptions.setCaptureProvider(provider)
  return provider
}

module.exports = { register, provider, pickCookieDir }
