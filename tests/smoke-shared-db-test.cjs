// uTools 版存储分流冒烟测试：node tests/smoke-shared-db-test.cjs（仓库根目录运行）
// 模拟 uTools 装载 preload 的完整入口 services.js，验证：
//   1. 可移植配置（common_providers 等）直接读写 utools.db，敏感字段按共享密钥镜像
//   2. 本地专属文档（overridden_env、runtime_id、统计/凭据/偏好）写 ~/.capypara/db，
//      与桌面版共用本地库
//   3. 不再启动 utools-sync 的定时 reconcile，本地专属写入不会回写宿主库
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-split-home-'))
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-split-data-'))
process.env.CAPYPARA_DATA_DIR = DATA
process.env.CAPYPARA_NO_MODEL_CATALOG_REFRESH = '1'
delete process.env.CAPYPARA_LOCALE

const HOST_ID = 'utools-host-native-id-abcdef'
const SYNC_KEY = 'a'.repeat(64)
const syncKeyStore = require(path.join(ROOT, 'public/preload/services/sync-key.js'))
const hostKeyCipher = syncKeyStore.encryptWithSyncKey(SYNC_KEY, 'sk-host-secret')

// uTools 宿主 DB（内存模拟）
const hostStore = new Map()
const hostDoc = (id, fields) => ({ ...fields, _id: id, _rev: '1-host' })
hostStore.set('sync_key', hostDoc('sync_key', { key: SYNC_KEY, createdAt: 1, updatedAt: 1 }))
hostStore.set(
  'common_providers',
  hostDoc('common_providers', {
    data: {
      providers: [
        {
          name: 'P1',
          apiKey: hostKeyCipher,
          baseUrl: 'https://x',
          api: 'openai-completions',
          models: [],
        },
      ],
    },
    updatedAt: 1,
  }),
)
const hostCalls = { put: 0, remove: 0 }
global.window = {
  utools: {
    getPath: () => HOME,
    getNativeId: () => HOST_ID,
    shellOpenPath() {},
    shellOpenExternal() {},
    copyText() {},
    showOpenDialog: () => null,
    setFeature() {},
    removeFeature() {},
    getFeatures: () => [],
    onPluginEnter() {},
    onPluginOut() {},
    db: {
      get: (id) => hostStore.get(id) || null,
      put: (doc) => {
        hostCalls.put += 1
        hostStore.set(doc._id, doc)
        return { ok: true, rev: doc._rev || '2-host' }
      },
      remove: (id) => {
        hostCalls.remove += 1
        hostStore.delete(id)
        return { ok: true }
      },
      allDocs: () => Array.from(hostStore.values()),
    },
  },
}

require(path.join(ROOT, 'public/preload/services.js'))
// uTools 版按页面挂载 window.services：本测试覆盖配置读写，进入配置页后挂载对应方法。
window.capyparaPageServices.activate('claude:config')
window.capyparaPageServices.activate('common:config')
const localDb = require(path.join(ROOT, 'public/preload/services/local-db.js'))

let passed = 0
let failed = 0
const ok = (cond, name) => {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name}`)
  }
}
const eq = (a, b, name) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${name}（got=${JSON.stringify(a)} want=${JSON.stringify(b)}）`)

const localDbDir = path.join(DATA, 'db')
const dbFiles = (dir) => {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
  } catch (e) {
    return []
  }
}

ok(!!window.capyparaDb, 'preload 向渲染层暴露 window.capyparaDb')
const serviceKeys = Object.keys(window.services)
ok(!serviceKeys.some((key) => key.startsWith('_')), 'window.services 不暴露内部下划线方法')
ok(!serviceKeys.includes('exportConfigsToFile') && !serviceKeys.includes('importConfigsFromFile'), 'window.services 不暴露任意文件读写入口')
eq(window.services.getNativeId(), localDb.getNativeId(), 'window.services.getNativeId 使用本地设备 ID')
ok(/^[0-9a-f]{32}$/.test(localDb.getNativeId()), '本地设备 ID 为 32 位哈希')

eq(
  window.services.getCommonProviderList().map((p) => p.name),
  ['P1'],
  '可移植配置直接从 utools.db 读取',
)
eq(
  window.services.getCommonProviderList()[0].apiKey,
  'sk-host-secret',
  '宿主 s1 密文经存储边界还原后可解密',
)

ok(fs.existsSync(localDbDir), '本地专属库落在 ~/.capypara/db（测试里是 CAPYPARA_DATA_DIR）')
ok(dbFiles(localDbDir).length > 0, '本地库已有本地专属文档')
ok(!fs.existsSync(path.join(HOME, 'capypara-plugin-data')), '不再使用插件本地目录')
ok(!!localDb.get('utools_local_migrate_v1'), '写入一次性本地迁移标记')

const hostPutsBefore = hostCalls.put
window.services.saveOverriddenEnv({ FOO: 'bar' })
eq(window.services.getOverriddenEnv(), { FOO: 'bar' }, '本地专属文档写入后可读回')
eq(hostCalls.put, hostPutsBefore, '本地专属写入不回写 utools.db')
ok(dbFiles(localDbDir).some((f) => f.includes('overridden_env')), '本地专属文档落在 ~/.capypara 本地库')

const putsBeforePortable = hostCalls.put
window.services.addCommonProvider({
  name: 'P2',
  apiKey: 'sk-p2',
  baseUrl: 'https://x',
  api: 'openai-completions',
  models: [],
})
ok(hostCalls.put > putsBeforePortable, '可移植配置直接写入 utools.db')
const mirrored = hostStore.get('common_providers')
const p2 = mirrored && mirrored.data && mirrored.data.providers.find((p) => p.name === 'P2')
ok(!!p2, 'utools.db 中能看到新供应商')
ok(typeof p2.apiKey === 'string' && p2.apiKey.startsWith('s1:'), '宿主库里的 API Key 是共享密钥密文')
ok(!String(p2.apiKey).includes('sk-p2'), '宿主库不落 API Key 明文')
eq(
  window.services.getCommonProviderList().find((p) => p.name === 'P2').apiKey,
  'sk-p2',
  '从宿主库读回时还原为明文',
)
eq(localDb.db.get('common_providers'), null, '可移植配置不再写本地库')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
;(async () => {
  const putsBeforeWait = hostCalls.put
  await sleep(500)
  eq(hostCalls.put, putsBeforeWait, '没有定时轮询自动写 utools.db')
  ok(!('getUtoolsSyncStatus' in window.services), '不再暴露旧同步状态接口')
  ok(!('syncUtoolsNow' in window.services), '不再暴露旧手动同步接口')

  fs.rmSync(HOME, { recursive: true, force: true })
  fs.rmSync(DATA, { recursive: true, force: true })

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})()
