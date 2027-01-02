// window.services 的页面作用域挂载器。
//
// 所有业务方法仍由 services.js 组装在 allServices 私有对象里，但 uTools 渲染层拿到的
// 只有本模块创建的 facade：
//   - 启动时只挂载 service-page-scopes.js 的 core（语言、模型目录、网络偏好等首帧必需项）；
//   - 渲染层进入页面时调用 window.capyparaPageServices.activate(pageId)，只挂载该页白名单
//     里的方法。白名单由 scripts/update-service-page-scopes.mjs 从视图依赖闭包推导，
//     激活接口只接受页面 ID，不能按方法名任意扩权。
//   - 已访问页面用 v-show 保活，对应方法在本次会话内保留；重新进入插件后按需重新挂载。
// 桌面 sidecar 的 RPC 桥在启动时读取完整清单，调用 activateAll() 保持原有行为。
const normalizePageId = (pageId) => (typeof pageId === 'string' ? pageId.trim() : '')

const createScopedServices = (allServices, pageScopes) => {
  const source = allServices && typeof allServices === 'object' ? allServices : {}
  const allowed = new Set(Object.keys(source))
  const core = Array.isArray(pageScopes && pageScopes.core) ? pageScopes.core : []
  const pages = (pageScopes && pageScopes.pages) || {}
  const services = {}
  const mounted = new Set()
  const activatedPages = new Set()

  const mount = (methods) => {
    if (!Array.isArray(methods)) return 0
    let count = 0
    for (const name of methods) {
      if (typeof name !== 'string' || mounted.has(name) || !allowed.has(name)) continue
      // 定义成只读属性，避免页面侧误覆盖服务实现；后续仍可按页面继续追加。
      Object.defineProperty(services, name, {
        value: source[name],
        enumerable: true,
        configurable: true,
        writable: false,
      })
      mounted.add(name)
      count += 1
    }
    return count
  }

  mount(core)

  const activate = (pageId) => {
    const id = normalizePageId(pageId)
    if (!id || activatedPages.has(id)) return false
    const methods = pages[id]
    if (!Array.isArray(methods)) return false
    activatedPages.add(id)
    mount(methods)
    return true
  }

  // 桌面 sidecar：启动即挂载全部已登记方法，行为与改造前的全量出口一致。
  const activateAll = () => {
    mount(Object.keys(source))
    for (const id of Object.keys(pages)) activatedPages.add(id)
    return mounted.size
  }

  return {
    services,
    activate,
    activateAll,
    // 渲染层只拿到 activate；不能访问 allServices、activateAll 或页面方法清单。
    pageServices: Object.freeze({ activate }),
    mountedMethods: () => [...mounted],
    activatedPages: () => [...activatedPages],
  }
}

module.exports = { createScopedServices }
