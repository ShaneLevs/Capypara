// 系统 node 候选探测单测：node tests/smoke-sqlite-node-candidates.cjs
//
// 背景：uTools 8 是 Electron 34 / Node 20，没有 node:sqlite。订阅读浏览器 Cookie 库
// （Open Design 等）只能回退到系统 node 22.5+ 子进程。GUI 启动时 PATH 里没有
// nvm / fnm / volta / asdf 装的 node，旧候选表只有 /usr/local/bin 与 /opt/homebrew/bin，
// 导致静默读不到登录态。本测试断言候选表覆盖各版本管理器布局，且 semver 降序。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { buildChildNodeCandidates, nodeSupportsSqlite } = require('../public/preload/services/sqlite-query')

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

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'capypara-node-candidates-'))
const mkdir = (...parts) => fs.mkdirSync(path.join(home, ...parts), { recursive: true })

mkdir('.nvm', 'versions', 'node', 'v20.18.0', 'bin')
mkdir('.nvm', 'versions', 'node', 'v22.5.0', 'bin')
mkdir('.nvm', 'versions', 'node', 'v24.1.0', 'bin')
mkdir('.local', 'share', 'fnm', 'node-versions', 'v22.9.0', 'installation', 'bin')
mkdir('.asdf', 'installs', 'nodejs', '22.3.0', 'bin')

console.log('1. macOS/Linux 版本管理器路径')

const mac = buildChildNodeCandidates(home, {}, 'darwin')
const nvm = mac.filter((p) => p.includes('.nvm'))
ok(nvm.length === 3, 'nvm 各版本都被列出', nvm.join(', '))
ok(nvm[0].includes('v24.1.0') && nvm[1].includes('v22.5.0') && nvm[2].includes('v20.18.0'), 'nvm 按 semver 降序', nvm.join(', '))
ok(mac.some((p) => p.endsWith('.local/share/fnm/node-versions/v22.9.0/installation/bin/node')), '包含 fnm 路径')
ok(mac.some((p) => p.endsWith('.asdf/installs/nodejs/22.3.0/bin/node')), '包含 asdf 路径')
ok(mac.some((p) => p.endsWith('.volta/bin/node')), '包含 volta 路径')
ok(mac.includes('/opt/homebrew/bin/node') && mac.includes('/usr/local/bin/node'), '保留常见安装位置')
ok(mac[mac.length - 1] === 'node', 'PATH 里的 node 放在最后兜底')

console.log('2. Windows 路径')

const winEnv = {
  ProgramFiles: 'C:\\Program Files',
  LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
  APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
  NVM_HOME: 'C:\\Users\\me\\nvm',
  NVM_SYMLINK: 'C:\\nvm4w',
}
const win = buildChildNodeCandidates('C:\\Users\\me', winEnv, 'win32')
ok(win.includes('C:\\Program Files\\nodejs\\node.exe'), '包含 Program Files 安装位置')
ok(win.includes('C:\\nvm4w\\node.exe'), '包含 NVM_SYMLINK')
ok(win.includes('C:\\Users\\me\\AppData\\Local\\Programs\\nodejs\\node.exe'), '包含用户级安装位置')
ok(win[win.length - 1] === 'node', 'PATH 里的 node 放在最后兜底')

console.log('3. 版本门槛')

ok(nodeSupportsSqlite('v22.5.0') === true, '22.5 可用')
ok(nodeSupportsSqlite('v22.4.1') === false, '22.4 不可用')
ok(nodeSupportsSqlite('v20.18.0') === false, '20 不可用')
ok(nodeSupportsSqlite('v24.0.0') === true, '24 可用')

fs.rmSync(home, { recursive: true, force: true })

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
