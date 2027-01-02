// uTools 版专属的订阅登录态采集：用 uTools 的 uBrowser 打开插件自己的登录窗口，
// 用户在窗口里登录后，只读取该站点声明的 Cookie 或 localStorage 键。
//
// 这里不读取系统浏览器、不碰 Keychain / DPAPI，也不做 Cookie 解密。uBrowser 的
// 会话按插件隔离且持久化，登录一次后后续读取仍可用；插件只保存命中的那一条会话。
const windows = new Map() // provider -> uBrowser window id

const getUbrowser = () => {
  try {
    const ub = typeof window !== 'undefined' && window.utools && window.utools.ubrowser
    return ub && typeof ub.goto === 'function' ? ub : null
  } catch (e) {
    return null
  }
}

const lastInstance = (value) => (Array.isArray(value) ? value[value.length - 1] : value)
const firstResult = (value) => (Array.isArray(value) ? value[0] : value)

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

const canCaptureAny = (adapter) =>
  hasCookieTargets(adapter) || hasLocalStorageTargets(adapter)

const openLogin = async ({ provider, adapter, url }) => {
  const ub = getUbrowser()
  if (!ub) return { ok: false, error: 'ubrowser_unavailable' }
  if (!url) return { ok: false, error: 'no_login_url' }
  const existing = windows.get(provider)
  if (existing !== undefined) {
    try {
      await ub.goto(url).run(existing)
      return { ok: true, reused: true }
    } catch (e) {
      // 用户可能已经关掉了窗口：清掉旧 id，下面重新创建。
      windows.delete(provider)
    }
  }
  try {
    const result = await ub.goto(url).run({
      show: true,
      title: adapter.label || provider || 'Capypara',
      width: 1000,
      height: 800,
      center: true,
    })
    const instance = lastInstance(result)
    const id = instance && instance.id
    if (id === undefined || id === null) return { ok: false, error: 'login_window_failed' }
    windows.set(provider, id)
    return { ok: true }
  } catch (e) {
    windows.delete(provider)
    return { ok: false, error: 'login_window_failed' }
  }
}

const readCookies = async ({ provider, hosts, names }) => {
  const ub = getUbrowser()
  if (!ub) return { error: 'ubrowser_unavailable' }
  const id = windows.get(provider)
  if (id === undefined) return { error: 'login_required' }
  if (!Array.isArray(hosts) || !hosts.length || !Array.isArray(names) || !names.length) {
    return { cookies: [] }
  }
  try {
    for (const host of hosts) {
      if (!host) continue
      // 只按适配器声明的名称逐个查询，不读取该域名下的其他 Cookie。
      for (const wantedName of names) {
        const out = await ub.cookies({ url: `https://${host}/`, name: wantedName }).run(id)
        const raw = firstResult(out)
        const list = Array.isArray(raw)
          ? raw
          : raw && Array.isArray(raw.cookies)
            ? raw.cookies
            : []
        const cookies = list
          .filter(
            (c) =>
              c &&
              names.includes(c.name) &&
              typeof c.value === 'string',
          )
          .map((c) => ({ name: c.name, value: c.value, browser: 'uBrowser' }))
        if (cookies.length) return { cookies }
      }
    }
    return { cookies: [] }
  } catch (e) {
    windows.delete(provider)
    return { error: 'login_window_closed' }
  }
}

const readLocalStorage = async ({ provider, origins, keys }) => {
  const ub = getUbrowser()
  if (!ub) return { error: 'ubrowser_unavailable' }
  const id = windows.get(provider)
  if (id === undefined) return { error: 'login_required' }
  if (!Array.isArray(origins) || !origins.length || !Array.isArray(keys) || !keys.length) {
    return { values: [] }
  }
  const origin = origins[0]
  try {
    // 登录可能停在 SSO / 登录页；先回到站点根，再读 localStorage。
    await ub.goto(`https://${origin}/`).run(id)
    const out = await ub
      .evaluate((wanted) => {
        const result = {}
        for (const key of wanted) {
          try {
            const value = window.localStorage.getItem(key)
            if (typeof value === 'string' && value) result[key] = value
          } catch (e) {
            /* ignore */
          }
        }
        return result
      }, keys)
      .run(id)
    const value = firstResult(out)
    const values = Array.isArray(keys)
      ? keys
          .filter((key) => value && typeof value[key] === 'string' && value[key])
          .map((key) => ({ key, value: value[key], browser: 'uBrowser' }))
      : []
    return { values }
  } catch (e) {
    windows.delete(provider)
    return { error: 'login_window_closed' }
  }
}

const provider = {
  mode: 'login-window',
  supportsCustomDirs: false,
  supportsLoginWindow: true,
  supportsAutoRead: true,
  canCaptureCookie: hasCookieTargets,
  canCapturePlatformToken: hasLocalStorageTargets,
  canCaptureCredential: hasLocalStorageCredential,
  canDiscover: () => false,
  canOpenLogin: canCaptureAny,
  openLogin,
  scanCookies: readCookies,
  scanLocalStorage: readLocalStorage,
}

const register = (subscriptions) => {
  if (!subscriptions || typeof subscriptions.setCaptureProvider !== 'function') {
    throw new Error('subscriptions module does not support capture provider registration')
  }
  subscriptions.setCaptureProvider(provider)
  return provider
}

module.exports = { register, provider }
