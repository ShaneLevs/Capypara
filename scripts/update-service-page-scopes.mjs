// 生成 / 校验 public/preload/services/service-page-scopes.js。
//   node scripts/update-service-page-scopes.mjs          重新生成
//   node scripts/update-service-page-scopes.mjs --check  仅校验（构建前置）
import {
  checkServicePageScopes,
  writeServicePageScopes,
} from './service-page-scopes.mjs'

const check = process.argv.includes('--check')

if (check) {
  const result = checkServicePageScopes()
  if (result.ok) {
    console.log(
      `✓ 页面服务作用域是最新的（${Object.keys(result.scopes.pages).length} 个页面，core ${result.scopes.core.length} 个方法）`,
    )
    process.exit(0)
  }
  console.error('✗ public/preload/services/service-page-scopes.js 已过期')
  console.error('  页面 / 视图里的 window.services 调用有变化，请运行：npm run services:scopes')
  process.exit(1)
}

const result = writeServicePageScopes()
console.log(
  `${result.changed ? '✓ 已更新' : '✓ 无变化'} public/preload/services/service-page-scopes.js` +
    `（${Object.keys(result.scopes.pages).length} 个页面，core ${result.scopes.core.length} 个方法）`,
)
