import { createApp } from 'vue'
import TDesign from 'tdesign-vue-next'
import 'tdesign-vue-next/es/style/index.css'
import './theme.css'
import './main.css'
import App from './App.vue'
import { i18n } from './i18n'
import { installLocale } from './composables/useLocale'
import { installAppearance } from './composables/useAppearance'
import { installUnitFormat } from './composables/useUnitFormat'
import { loadModelCatalog } from './utils/modelCatalogState'
import { installNetworkPrefs } from './composables/useNetworkPrefs'

// 禁用整个应用的默认右键菜单：桌面版 WKWebView 与 uTools 宿主会弹出
// 「Reload / Inspect Element」等调试项，应用内不需要。捕获阶段拦下所有元素。
window.addEventListener('contextmenu', (e) => e.preventDefault(), true)

// 首帧前解析语言、外观与统计单位，避免界面闪变
installLocale()
installAppearance()
installUnitFormat()
installNetworkPrefs()

// 模型目录（预设 + 品牌图标）不在包内：启动时从 preload 缓存取一份灌入渲染层，
// 没拉到数据时界面暂时无图标，拿到后靠版本号自动补上，不阻塞首帧。
loadModelCatalog()

const app = createApp(App)
app.use(TDesign)
app.use(i18n)
app.mount('#app')
