import { ref } from 'vue'

// 网络访问与自动刷新偏好：按机器保存在本地库（network_prefs_<nativeId>），
// 由 preload 的 getNetworkPrefs / setNetworkPrefs 读写。默认两项自动刷新都开启。
const DEFAULTS = {
  autoModelCatalog: true,
  autoSubscriptionRefresh: true,
}

const prefs = ref({ ...DEFAULTS })
let installed = false

const readFromHost = () => {
  try {
    const value = window.services?.getNetworkPrefs?.()
    if (value && typeof value === 'object') {
      return {
        autoModelCatalog: value.autoModelCatalog !== false,
        autoSubscriptionRefresh: value.autoSubscriptionRefresh !== false,
      }
    }
  } catch (e) {
    /* 读取失败按默认开启处理，不能因为偏好读不到就阻断正常功能 */
  }
  return { ...DEFAULTS }
}

export const installNetworkPrefs = () => {
  if (installed) return
  installed = true
  prefs.value = readFromHost()
}

export const getNetworkPrefs = () => {
  installNetworkPrefs()
  return prefs.value
}

export const isAutoModelCatalogEnabled = () => getNetworkPrefs().autoModelCatalog !== false
export const isAutoSubscriptionRefreshEnabled = () =>
  getNetworkPrefs().autoSubscriptionRefresh !== false

export const setNetworkPrefs = (patch = {}) => {
  installNetworkPrefs()
  const next = { ...prefs.value }
  for (const key of Object.keys(DEFAULTS)) {
    if (patch && typeof patch[key] === 'boolean') next[key] = patch[key]
  }
  prefs.value = next
  try {
    const saved = window.services?.setNetworkPrefs?.(patch)
    if (saved && typeof saved === 'object') {
      prefs.value = {
        autoModelCatalog: saved.autoModelCatalog !== false,
        autoSubscriptionRefresh: saved.autoSubscriptionRefresh !== false,
      }
    }
  } catch (e) {
    /* 保持乐观更新；preload 写入失败会在下次读取时回到已保存值 */
  }
  try {
    window.dispatchEvent(new CustomEvent('capypara:network-prefs-changed', { detail: { ...prefs.value } }))
  } catch (e) {
    /* ignore */
  }
  return prefs.value
}

export const useNetworkPrefs = () => {
  installNetworkPrefs()
  return { prefs, setNetworkPrefs }
}
