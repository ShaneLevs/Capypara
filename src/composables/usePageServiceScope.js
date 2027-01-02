// 通知 preload 当前页面需要挂载哪些 window.services 方法。
//
// uTools 版：preload 按 public/preload/services/service-page-scopes.js 的页面白名单挂载，
// 启动只暴露 core；进入页面时调用 activate(pageId)，配置读写 / 用量统计 / 安装能力随页面
// 逐步挂载。pageId 由 APP_TABS 的 app:tab 与设置页签的 settings:<tab> 组成。
// 桌面版：sidecar 启动时已全量挂载，没有 window.capyparaPageServices，这里直接跳过。
export function activatePageServices(pageId) {
  if (!pageId) return false
  try {
    return window.capyparaPageServices?.activate?.(String(pageId)) === true
  } catch (e) {
    console.error(`[services] 激活页面服务作用域失败: ${pageId}`, e)
    return false
  }
}
