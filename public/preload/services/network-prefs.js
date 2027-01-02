// 网络访问与自动刷新偏好（按机器保存在本地库，不参与 uTools 同步）。
//
// 默认两项自动刷新都开启：
//   autoModelCatalog       —— 启动 / 窗口重新可见时按 24 小时节流检查 models.dev
//   autoSubscriptionRefresh —— 进入订阅页、切回页签或展开托盘面板时自动请求订阅用量
// 关闭后只是不再自动发起对应请求，设置页的手动拉取 / 刷新仍然可用。
const db = require('./db')

const DOC_BASE = 'network_prefs'
const DEFAULTS = {
  autoModelCatalog: true,
  autoSubscriptionRefresh: true,
}

const docId = () => {
  let nativeId = ''
  try {
    nativeId = db.getNativeId() || ''
  } catch (e) {
    /* 本地库不可用时使用无后缀 ID，读取仍会走默认值 */
  }
  return nativeId ? `${DOC_BASE}_${nativeId}` : DOC_BASE
}

const normalize = (doc) => ({
  autoModelCatalog: !(doc && doc.autoModelCatalog === false),
  autoSubscriptionRefresh: !(doc && doc.autoSubscriptionRefresh === false),
})

const getPrefs = () => {
  try {
    return normalize(db.get(docId()))
  } catch (e) {
    return { ...DEFAULTS }
  }
}

const setPrefs = (patch = {}) => {
  const next = getPrefs()
  for (const key of Object.keys(DEFAULTS)) {
    if (patch && typeof patch[key] === 'boolean') next[key] = patch[key]
  }
  try {
    const id = docId()
    const existing = db.get(id)
    const doc = { _id: id, ...next, updatedAt: Date.now() }
    if (existing && existing._rev) doc._rev = existing._rev
    const res = db.put(doc)
    if (res && res.error && res.name === 'conflict') {
      const latest = db.get(id)
      if (latest && latest._rev) {
        db.put({ ...doc, _rev: latest._rev })
      }
    }
  } catch (e) {
    console.error('[network-prefs] 保存自动刷新偏好失败:', e && e.message ? e.message : e)
  }
  return next
}

module.exports = { getPrefs, setPrefs, DEFAULTS }
