// 统一 DB 访问入口，按存储策略分流：
//
// 需要同步的文档（portable-docs.js 白名单）才允许落到 `window.utools.db`；
// 不需要同步的本地专属文档（订阅凭证、用量统计/缓存、机器档偏好等）只写本地库
// `~/.capypara/db`，即使本地库初始化失败也绝不回退到 uTools 同步库。
//
// 三种运行态：
//   - 本地库正常（__CAPYPARA_USE_LOCAL_DB__ === true）：
//     uTools 版可同步文档直接读写宿主库，本地专属文档走本地库；
//     桌面版所有文档走本地库。
//   - 本地库不可用（=== false）：可同步文档可临时使用宿主库；本地专属文档的
//     读取视为不存在、写入抛 LOCAL_DB_UNAVAILABLE（调用方暂停保存并提示用户）。
//   - 未设置（单测 / usage-worker 直接 require service 模块）：沿用注入的
//     `window.utools.db`（内存 mock / worker 写队列 stub），保持既有测试语义。
const nodeCrypto = require('node:crypto')
const {
  isPortableDoc,
  isLocalOnlyDoc,
  isSyncDoc,
  isBookkeepingDoc,
  SYNC_KEY_ID,
} = require('./portable-docs')
const { restoreMirrorDoc, mirrorPayload, hasSyncCiphertext } = require('./portable-sanitize')
const syncKeyStore = require('./sync-key')

const LOCAL_UNAVAILABLE_CODE = 'local_db_unavailable'

const local = () => require('./local-db')

// 走 legacy.readGlobal：旧版注入的全局名也能认
const localState = () => require('./legacy').readGlobal('useLocalDb')
const useLocal = () => localState() === true

const localUnavailableError = (id) => {
  const err = new Error(`本地数据库不可用，拒绝写入本地专属文档: ${id || ''}`)
  err.code = LOCAL_UNAVAILABLE_CODE
  return err
}

const isLocalUnavailable = (err) => !!err && err.code === LOCAL_UNAVAILABLE_CODE

// 本地专属文档当前是否允许写入：
//   true（本地库正常）或 undefined（单测 mock / worker）→ 允许；
//   false（本地库初始化失败）→ 不允许，必须跳过或抛错，禁止转写宿主同步库。
const canWriteLocalOnly = () => localState() !== false

const hostDb = () => {
  if (typeof window !== 'undefined' && window.utools && window.utools.db) return window.utools.db
  return null
}

// uTools 版：可移植文档直接读写 utools.db（由 uTools 账号同步），本地专属文档
// 仍写本机库（插件本地目录）。桌面版不设这个标记，继续全部走 ~/.capypara。
const splitMode = () => require('./legacy').readGlobal('utoolsSplit') === true

const hostSyncKey = (host) => {
  try {
    const doc = host.get(SYNC_KEY_ID)
    return doc ? syncKeyStore.normalizeKey(doc.key) : null
  } catch (e) {
    return null
  }
}

const ensureHostSyncKey = (host) => {
  const existing = hostSyncKey(host)
  if (existing) return existing
  const key = nodeCrypto.randomBytes(32)
  let res
  try {
    res = host.put({
      _id: SYNC_KEY_ID,
      key: key.toString('hex'),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  } catch (e) {
    throw new Error(`创建同步密钥失败: ${e.message || e}`)
  }
  if (res && res.error) {
    if (res.name === 'conflict') {
      const retry = hostSyncKey(host)
      if (retry) return retry
    }
    throw new Error(`创建同步密钥失败: ${res.message || res.name || 'unknown'}`)
  }
  return key
}

// 宿主里的可移植文档是镜像形态（敏感字段为 s1: 共享密钥密文），应用层需要本地形态。
const readHostPortable = (id) => {
  const host = hostDb()
  if (!host) throw localUnavailableError(id)
  const doc = host.get(id)
  if (!doc) return null
  const key = hostSyncKey(host)
  if (!key) {
    if (hasSyncCiphertext(doc)) {
      console.error(`[db] 可移植文档 ${id} 含同步密文，但 utools.db 缺少 sync_key，暂时无法解密`)
    }
    return doc
  }
  try {
    return restoreMirrorDoc(doc, key)
  } catch (e) {
    console.error(`[db] 解密可移植文档 ${id} 失败: ${e.message || e}`)
    return doc
  }
}

const putHostPortable = (doc) => {
  const host = hostDb()
  const id = doc && typeof doc === 'object' ? doc._id : undefined
  if (!host) throw localUnavailableError(id)
  const key = ensureHostSyncKey(host)
  const payload = mirrorPayload(doc, { key })
  const doPut = () => {
    const cur = host.get(payload._id)
    if (cur && cur._rev) payload._rev = cur._rev
    else delete payload._rev
    try {
      return host.put(payload)
    } catch (e) {
      return { error: true, name: 'exception', message: e.message || String(e) }
    }
  }
  let res = doPut()
  if (res && res.error && res.name === 'conflict') res = doPut()
  return res
}

const removeHostPortable = (id, rev) => {
  const host = hostDb()
  if (!host) throw localUnavailableError(id)
  let cur = host.get(id)
  if (!cur) return { ok: true }
  try {
    let res = host.remove(id, rev || cur._rev)
    if (res && res.error && res.name === 'conflict') {
      cur = host.get(id)
      if (cur && cur._rev) res = host.remove(id, cur._rev)
    }
    return res
  } catch (e) {
    return { error: true, name: 'exception', message: e.message || String(e) }
  }
}

const backendFor = (id) => {
  if (splitMode()) {
    if (isPortableDoc(id)) {
      const host = hostDb()
      if (host) return host
      throw localUnavailableError(id)
    }
    return local().db
  }
  const state = localState()
  if (state === true) return local().db
  if (state === false) {
    // 只有需要同步的文档才允许在本地库不可用时落到云同步库
    if (isPortableDoc(id)) {
      const host = hostDb()
      if (host) return host
    }
    throw localUnavailableError(id)
  }
  const host = hostDb()
  if (host) return host
  throw localUnavailableError(id)
}

// 兼容旧调用：不带 ID 的后端只返回当前主后端（本地库正常时是本地库，
// 否则是宿主库；测试 mock 语义不变）。业务读写请走下面的按 ID 分流方法。
const backend = () => {
  const state = localState()
  if (state === true) return local().db
  if (state === false) {
    const host = hostDb()
    if (host) return host
    throw localUnavailableError('')
  }
  const host = hostDb()
  if (host) return host
  throw localUnavailableError('')
}

const get = (id) => {
  const key = String(id)
  // 本地库不可用时，本地专属文档不允许从宿主同步库读出旧数据（视为不存在）
  if (localState() === false && isLocalOnlyDoc(key)) return null
  if (splitMode()) {
    if (isPortableDoc(key)) return readHostPortable(key)
    return local().db.get(key)
  }
  return backendFor(key).get(key)
}

const put = (doc) => {
  const id = doc && typeof doc === 'object' ? doc._id : undefined
  const key = typeof id === 'string' ? id : ''
  if (localState() === false && !isSyncDoc(key)) throw localUnavailableError(key)
  if (splitMode()) {
    if (isPortableDoc(key)) return putHostPortable(doc)
    return local().db.put(doc)
  }
  return backendFor(key).put(doc)
}

const remove = (idOrDoc, rev) => {
  const isDoc = idOrDoc && typeof idOrDoc === 'object'
  const key = String(isDoc ? idOrDoc._id : idOrDoc || '')
  if (localState() === false && !isSyncDoc(key)) throw localUnavailableError(key)
  if (splitMode()) {
    if (isPortableDoc(key)) return removeHostPortable(key, rev)
    return local().db.remove(idOrDoc, rev)
  }
  return backendFor(key).remove(idOrDoc, rev)
}

const allDocsSplit = (arg) => {
  const host = hostDb()
  if (!host) throw localUnavailableError('')
  const key = hostSyncKey(host)
  const hostDocs = (host.allDocs() || [])
    .filter((doc) => doc && isPortableDoc(doc._id))
    .map((doc) => {
      if (!key) {
        if (hasSyncCiphertext(doc)) {
          console.error(`[db] 可移植文档 ${doc._id} 含同步密文，但 utools.db 缺少 sync_key，暂时无法解密`)
        }
        return doc
      }
      try {
        return restoreMirrorDoc(doc, key)
      } catch (e) {
        console.error(`[db] 解密可移植文档 ${doc._id} 失败: ${e.message || e}`)
        return doc
      }
    })
  const localDocs = localState() === true
    ? (local().db.allDocs() || []).filter(
        (doc) => doc && !isPortableDoc(doc._id) && !isBookkeepingDoc(doc._id),
      )
    : []
  const docs = [...localDocs, ...hostDocs]
  if (Array.isArray(arg)) {
    const ids = new Set(arg.map(String))
    return docs.filter((doc) => ids.has(doc._id))
  }
  if (typeof arg === 'string' && arg) {
    return docs.filter((doc) => doc._id.startsWith(arg))
  }
  return docs
}

const allDocs = (arg) => {
  if (splitMode()) return allDocsSplit(arg)
  const state = localState()
  if (state === true) return local().db.allDocs(arg)
  const host = hostDb()
  if (!host) throw localUnavailableError('')
  const docs = host.allDocs(arg) || []
  if (state !== false) return docs
  // 降级态只暴露可同步文档，避免把宿主里历史遗留的本地专属文档当成可用数据
  if (Array.isArray(arg)) {
    return docs.filter((doc) => doc && isPortableDoc(doc._id))
  }
  const prefix = typeof arg === 'string' ? arg : ''
  return docs.filter((doc) => doc && isPortableDoc(doc._id) && (!prefix || doc._id.startsWith(prefix)))
}

// 迁移/导入专用：本地库忽略 _rev 强制写入；mock 环境退化为普通 put。
// 降级态下本地专属文档同样拒绝写入。
const putForce = (doc) => {
  const id = doc && typeof doc === 'object' ? doc._id : undefined
  const key = typeof id === 'string' ? id : ''
  if (splitMode()) {
    if (isPortableDoc(key)) return putHostPortable(doc)
    if (localState() === false) throw localUnavailableError(key)
    return local().putForce(doc)
  }
  if (localState() === false) {
    if (!isSyncDoc(key)) throw localUnavailableError(key)
    const host = hostDb()
    if (!host) throw localUnavailableError(key)
    return host.put(doc)
  }
  return useLocal() ? local().putForce(doc) : backendFor(key).put(doc)
}

const getNativeId = () =>
  useLocal()
    ? local().getNativeId()
    : window.utools.getNativeId()

// 渲染层白名单后端：同样经过存储策略分流，不能绕过本地专属限制。
// 正常本地模式下全部落本地库；降级态下可同步文档走宿主库、本地专属文档拒绝写入。
const rendererBackend = {
  get,
  put,
  remove,
  allDocs,
}

module.exports = {
  backend,
  get,
  put,
  remove,
  allDocs,
  putForce,
  getNativeId,
  useLocal,
  isSyncDoc,
  isLocalOnlyDoc,
  canWriteLocalOnly,
  isLocalUnavailable,
  LOCAL_UNAVAILABLE_CODE,
  rendererBackend,
}
