// 网关来源图标关键词匹配：node tests/smoke-source-icon-match-test.cjs（仓库根目录运行）
// 来源展示文本永远是原始 UA，这里只验证「挂哪个图标」的判定：
// 不区分大小写的子串匹配，关键词前后不能紧贴字母/数字（`pi` 不能误命中 `pinterest`）。
const path = require('node:path')
const { pathToFileURL } = require('node:url')

let passed = 0
let failed = 0
const ok = (cond, name, detail) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.error(`  ✗ ${name}${detail ? `（${detail}）` : ''}`) }
}

;(async () => {
  const { matchSourceIcon, SOURCE_ICON_RULES } = await import(
    pathToFileURL(path.join(__dirname, '../src/utils/sourceIconMatch.js')).href
  )

  console.log('真实 UA')
  const cases = [
    ['claude-cli/1.0.0 (external, cli)', 'claude'],
    ['pi', 'pi'],
    ['pi/0.12.3', 'pi'],
    ['codex_cli_rs/0.50.0', 'codex'],
    ['opencode/0.3.12', 'opencode'],
    ['deepseek-harness/0.0.1', 'dsh'],
    ['deepseek-harness/0.0.1 (+https://github.com/deepseek-ai)', 'dsh'],
    ['kimi-code/1.2.0', 'kimi'],
    ['MiniMax-Code/2.0', 'minimax'],
    ['qoder/1.0', 'qoder'],
    ['zcode-cli/0.9', 'zcode'],
    ['hermes-cli/1.0', 'hermes'],
    ['grok-cli/0.5', 'grok'],
    ['cline/3.1.0', 'cline'],
    ['command-code/0.8.0', 'commandcode'],
    ['CommandCode/1.0', 'commandcode'],
    ['omp/1.2.3', 'omp'],
    ['oh-my-pi/0.4', 'omp'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'mozilla'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'mozilla'],
  ]
  for (const [ua, expected] of cases) {
    const got = matchSourceIcon(ua)
    ok(got === expected, `${ua} → ${expected}`, `got=${JSON.stringify(got)}`)
  }

  console.log('旧版统计里的折叠展示名（历史数据兼容）')
  const legacy = [
    ['Claude Code', 'claude'],
    ['Pi Agent', 'pi'],
    ['DSH', 'dsh'],
    ['Command Code', 'commandcode'],
    ['Grok Build', 'grok'],
  ]
  for (const [label, expected] of legacy) {
    const got = matchSourceIcon(label)
    ok(got === expected, `${label} → ${expected}`, `got=${JSON.stringify(got)}`)
  }

  console.log('不该误命中')
  const misses = [
    ['ShaneLevs/GoodJob', ''],
    ['curl/8.7.1', ''],
    ['pinterest/1.0', ''],
    ['spider/2.0', ''],
    ['', ''],
    [null, ''],
    [undefined, ''],
  ]
  for (const [ua, expected] of misses) {
    const got = matchSourceIcon(ua)
    ok(got === expected, `${String(ua)} → 不匹配`, `got=${JSON.stringify(got)}`)
  }

  console.log('每个图标 id 都有对应图标')
  const { AGENT_META } = await import(
    pathToFileURL(path.join(__dirname, '../src/composables/agentMeta.js')).href
  ).catch(() => ({ AGENT_META: null }))
  if (AGENT_META) {
    // agentMeta.js 依赖 import.meta.env.BASE_URL，Node 直跑会失败，仅在有值时校验
    for (const [id] of SOURCE_ICON_RULES) {
      ok(!!AGENT_META[id] || id === 'mozilla', `规则 ${id} 有图标来源`)
    }
  }
  const fs = require('node:fs')
  ok(fs.existsSync(path.join(__dirname, '../public/icon-mozilla.svg')), 'public/icon-mozilla.svg 存在')

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
