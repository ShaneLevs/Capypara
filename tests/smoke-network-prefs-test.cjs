// 网络访问与自动刷新偏好冒烟测试：node tests/smoke-network-prefs-test.cjs
//
// 验证：
//   1. 自动刷新偏好默认开启，可通过 window.services 读写并按机器落本地库；
//   2. uTools 版不会把偏好写进随账号同步的 utools.db；
//   3. 设置页、模型目录、订阅页与托盘面板都接到了对应开关；
//   4. 桌面专属目录选择已从共享 manifest 拆到 api-manifest-desktop.js。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-prefs-home-'))
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-prefs-data-'))
process.env.CAPYPARA_DATA_DIR = DATA
process.env.CAPYPARA_NO_MODEL_CATALOG_REFRESH = '1'

const hostStore = new Map()
global.window = {
  utools: {
    getPath: () => HOME,
    getNativeId: () => 'network-prefs-test',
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
        hostStore.set(doc._id, doc)
        return { ok: true, rev: doc._rev || '1-host' }
      },
      remove: (id) => {
        hostStore.delete(id)
        return { ok: true }
      },
      allDocs: () => Array.from(hostStore.values()),
    },
  },
}

require(path.join(ROOT, 'public/preload/services.js'))
const svc = window.services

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
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

console.log('1. 自动刷新偏好读写')
const defaults = svc.getNetworkPrefs()
ok(defaults.autoModelCatalog === true, '模型目录自动更新默认开启')
ok(defaults.autoSubscriptionRefresh === true, '订阅用量自动刷新默认开启')

const saved = svc.setNetworkPrefs({ autoModelCatalog: false, autoSubscriptionRefresh: false })
ok(saved.autoModelCatalog === false, 'setNetworkPrefs 返回关闭后的模型目录偏好')
ok(saved.autoSubscriptionRefresh === false, 'setNetworkPrefs 返回关闭后的订阅偏好')
const reloaded = svc.getNetworkPrefs()
ok(reloaded.autoModelCatalog === false, '关闭后的模型目录偏好已持久化')
ok(reloaded.autoSubscriptionRefresh === false, '关闭后的订阅偏好已持久化')

svc.setNetworkPrefs({ autoModelCatalog: true })
ok(
  svc.getNetworkPrefs().autoModelCatalog === true &&
    svc.getNetworkPrefs().autoSubscriptionRefresh === false,
  '只更新传入的字段，其余保持原值',
)

const hostPrefDocs = Array.from(hostStore.keys()).filter((id) => id.startsWith('network_prefs'))
ok(hostPrefDocs.length === 0, 'uTools 版不把自动刷新偏好写进随账号同步的 utools.db')

console.log('2. 设置页与运行路径接入开关')
const settingsView = read('src/components/SyncDataSettings.vue')
ok(settingsView.includes('autoModelCatalog'), '设置页有模型目录自动更新开关')
ok(settingsView.includes('autoSubscriptionRefresh'), '设置页有订阅用量自动刷新开关')
ok(settingsView.includes('settings.network.scopeTitle'), '设置页展示联网范围说明')
ok(read('src/composables/usePageRefresh.js').includes('isAutoSubscriptionRefreshEnabled'), '订阅页自动刷新受开关控制')
ok(read('src/Switch/common/SubscriptionsView.vue').includes('isAutoSubscriptionRefreshEnabled'), '订阅页首次进入受开关控制')
ok(read('src/utils/modelCatalogState.js').includes('isAutoModelCatalogEnabled'), '模型目录窗口可见检查受开关控制')
ok(read('public/preload/services/model-catalog.js').includes('autoModelCatalog'), 'preload 启动自动刷新受开关控制')
ok(read('shared/panel/panel.html').includes('getNetworkPrefs'), '托盘/快捷面板自动刷新受开关控制')

for (const locale of ['zh-CN', 'en-US']) {
  const settings = JSON.parse(read(`shared/i18n/${locale}/settings.json`)).settings
  ok(!!(settings.network && settings.network.modelCatalogAuto && settings.network.subscriptionAuto), `${locale}: 自动刷新文案齐全`)
  ok(!!(settings.network && settings.network.scopeModel && settings.network.scopeSubscription && settings.network.scopeOther), `${locale}: 联网范围文案齐全`)
  ok(!!(settings.section && settings.section.network), `${locale}: 网络访问分组标题存在`)
}

console.log('3. 桌面专属目录选择已拆出共享清单')
const sharedManifest = read('public/preload/services/api-manifest.js')
const desktopManifest = read('public/preload/services/api-manifest-desktop.js')
ok(!sharedManifest.includes('pickSubscriptionCookieDir'), '共享 API 清单不含桌面目录选择')
ok(desktopManifest.includes('pickSubscriptionCookieDir'), '桌面 API 清单声明目录选择')
ok(!read('public/preload/services/subscriptions.js').includes('pickCookieDir'), '共享 subscriptions 不再持有目录选择实现')
ok(read('public/preload/services/subscription-capture-desktop.js').includes('pickCookieDir'), '桌面 provider 持有目录选择实现')

fs.rmSync(HOME, { recursive: true, force: true })
fs.rmSync(DATA, { recursive: true, force: true })
console.log(`\n${failed === 0 ? '✅' : '❌'} passed=${passed} failed=${failed}`)
process.exit(failed === 0 ? 0 : 1)
