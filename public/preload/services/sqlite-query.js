// 只读 SQLite 查询的最小公共层（订阅功能读浏览器 Cookie 库用）。
// zcode.js / opencode.js 里有各自的同类实现（带业务 SQL），这里只抽「怎么把一条 SQL 跑出来」：
//   1. 优先 node:sqlite（Node ≥ 22.5 / Electron ≥ 35）
//   2. 退化成系统 node 子进程（uTools 8 = Electron 34 / Node 20 没有 node:sqlite）
// 两条路都只读、都在临时副本上跑（浏览器开着时原库被占用，直连可能拿到 SQLITE_BUSY）。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

let nativeSqlite
const resolveNativeSqlite = () => {
  if (nativeSqlite !== undefined) return nativeSqlite
  try {
    ;({ DatabaseSync: nativeSqlite } = require('node:sqlite'))
  } catch {
    nativeSqlite = null
  }
  return nativeSqlite
}

// ============ 系统 node 探测（>= 22.5） ============
//
// 与 src-tauri/src/node_runtime.rs 同一套思路：uTools 是 GUI 应用，从 Dock/桌面启动时
// PATH 只有 /usr/bin:/bin:…，homebrew / nvm / fnm / volta / asdf 装的 node 都不可见
// （execFileSync('node') 会 ENOENT，且 preload 的 console.warn 渲染层看不到，静默变空数据）。
// 所以除了 PATH 与常见安装位置，还要按「版本管理器的目录布局」显式找一遍：
//   nvm   ~/.nvm/versions/node/<ver>/bin/node
//   fnm   ~/.local/share/fnm/node-versions/<ver>/installation/bin/node
//   asdf  ~/.asdf/installs/nodejs/<ver>/bin/node
//   n     /usr/local/n/versions/node/<ver>/bin/node
//   volta ~/.volta/bin/node
// 有版本号的按 semver 降序（新版本优先），volta 等比过版本号的路径靠后。

const parseNodeVersion = (version) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version || '').trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

// 目录名形如 v22.1.0 / 22.1.0；解析不出 semver 的返回 null（排在最后）
const dirVersion = (name) => parseNodeVersion(name)

const cmpVersionDesc = (a, b) => {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  return b[0] - a[0] || b[1] - a[1] || b[2] - a[2]
}

const listChildDirs = (dir) => {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    return []
  }
}

// 枚举一个「版本目录」根下的 node 可执行文件，按版本降序
const pushVersionedBins = (out, root, relBin, P) => {
  const entries = listChildDirs(root)
    .map((name) => ({ name, ver: dirVersion(name) }))
    .filter((e) => e.ver)
    .sort((a, b) => cmpVersionDesc(a.ver, b.ver))
  for (const e of entries) out.push(P.join(root, e.name, relBin))
}

const PATH_NODE = 'node'
const WINDOWS_APPS_RE = /WindowsApps/i

const buildChildNodeCandidates = (home, env, platform = process.platform) => {
  const isWin = platform === 'win32'
  const P = isWin ? path.win32 : path.posix
  const e = env || {}
  const out = []
  const push = (p) => {
    if (p && !out.includes(p)) out.push(p)
  }

  if (!isWin) {
    // 版本管理器的 node（新版本在前）
    pushVersionedBins(out, P.join(home, '.nvm', 'versions', 'node'), P.join('bin', 'node'), P)
    pushVersionedBins(
      out,
      P.join(home, '.local', 'share', 'fnm', 'node-versions'),
      P.join('installation', 'bin', 'node'),
      P,
    )
    pushVersionedBins(out, P.join(home, '.asdf', 'installs', 'nodejs'), P.join('bin', 'node'), P)
    pushVersionedBins(out, '/usr/local/n/versions/node', P.join('bin', 'node'), P)
    push(P.join(home, '.volta', 'bin', 'node'))
    // 常见安装位置（官方 pkg / Homebrew / MacPorts），PATH 里的 node 放最后兜底
    for (const p of ['/usr/local/bin/node', '/opt/homebrew/bin/node', '/usr/local/opt/node/bin/node', '/opt/local/bin/node']) {
      push(p)
    }
    push(PATH_NODE)
    return out
  }

  // Windows：官方安装包 / volta / nvm-windows 符号链接
  for (const key of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']) {
    const base = e[key]
    if (!base) continue
    push(P.join(base, 'nodejs', 'node.exe'))
    push(P.join(base, 'Programs', 'nodejs', 'node.exe'))
    push(P.join(base, 'Volta', 'bin', 'node.exe'))
  }
  if (e.NVM_SYMLINK) push(P.join(e.NVM_SYMLINK, 'node.exe'))

  // nvm-windows / fnm 的版本目录，按 semver 降序
  const nvmRoots = []
  if (e.NVM_HOME) nvmRoots.push(e.NVM_HOME)
  if (e.APPDATA) nvmRoots.push(P.join(e.APPDATA, 'nvm'))
  for (const root of nvmRoots) pushVersionedBins(out, root, 'node.exe', P)

  const fnmRoots = []
  if (e.APPDATA) fnmRoots.push(P.join(e.APPDATA, 'fnm', 'node-versions'))
  if (e.LOCALAPPDATA) fnmRoots.push(P.join(e.LOCALAPPDATA, 'fnm', 'node-versions'))
  for (const root of fnmRoots) pushVersionedBins(out, root, P.join('installation', 'node.exe'), P)

  // PATH 兜底：`where node`，跳过 WindowsApps 的商店别名（执行它会拉起应用商店）
  try {
    const { execFileSync } = require('node:child_process')
    const found = execFileSync('where', ['node'], {
      encoding: 'utf-8',
      timeout: 4_000,
      windowsHide: true,
    })
    for (const line of String(found).split(/\r?\n/)) {
      const p = line.trim()
      if (p && !WINDOWS_APPS_RE.test(p)) push(p)
    }
  } catch {
    /* 没装 where 或 PATH 里没有 node */
  }
  push(PATH_NODE)
  return out
}

const nodeSupportsSqlite = (version) => {
  const m = /^v(\d+)\.(\d+)\./.exec(String(version).trim())
  if (!m) return false
  const major = Number(m[1])
  const minor = Number(m[2])
  return major > 22 || (major === 22 && minor >= 5)
}

// 给测试 / 诊断用：按当前用户环境列出候选 node 路径（已过滤掉不存在的绝对路径）
const childNodeCandidates = (platform = process.platform, home = os.homedir(), env = process.env) =>
  buildChildNodeCandidates(home, env, platform).filter(
    (bin) => bin === PATH_NODE || (WINDOWS_APPS_RE.test(bin) === false && fs.existsSync(bin)),
  )

let childNodeBin
const findChildNode = () => {
  if (childNodeBin !== undefined) return childNodeBin
  const { execFileSync } = require('node:child_process')
  for (const bin of childNodeCandidates()) {
    if (bin !== PATH_NODE && WINDOWS_APPS_RE.test(bin)) continue
    try {
      const v = execFileSync(bin, ['--version'], { encoding: 'utf-8', timeout: 5_000, windowsHide: true }).trim()
      if (nodeSupportsSqlite(v)) {
        childNodeBin = bin
        return childNodeBin
      }
    } catch {
      /* 试下一个 */
    }
  }
  childNodeBin = null
  return childNodeBin
}

/** 是否有可用的 SQLite 执行通路（含子进程回退）；没有时调用方应给出「不支持」提示 */
const sqliteAvailable = () => !!resolveNativeSqlite() || !!findChildNode()

const noSqliteError = () => {
  const err = new Error('no usable node with node:sqlite (>= 22.5)')
  err.code = 'no_sqlite'
  return err
}

const runNative = (dbPath, sql, DatabaseSync) => {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db.prepare(sql).all()
  } finally {
    db.close()
  }
}

const runChild = (dbPath, sql) => {
  const nodeBin = findChildNode()
  if (!nodeBin) throw noSqliteError()
  const { execFileSync } = require('node:child_process')
  const tmpScript = path.join(os.tmpdir(), `sqlite_read_${process.pid}.js`)
  fs.writeFileSync(
    tmpScript,
    `const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(${JSON.stringify(dbPath)}, { readOnly: true });
const rows = db.prepare(${JSON.stringify(sql)}).all();
db.close();
process.stdout.write(JSON.stringify(rows));`
  )
  try {
    const stdout = execFileSync(nodeBin, ['--experimental-sqlite', tmpScript], {
      encoding: 'utf-8',
      timeout: 15_000,
      windowsHide: true,
    })
    return JSON.parse(stdout)
  } finally {
    try {
      fs.unlinkSync(tmpScript)
    } catch {
      /* ignore */
    }
  }
}

/**
 * 在数据库副本上执行一条 SQL（只读）。
 * 复制是必须的：浏览器进程持有原库，直连会碰到 SQLITE_BUSY / 读到半个事务。
 */
const queryCopy = (dbPath, sql) => {
  if (!dbPath || !fs.existsSync(dbPath)) return []
  const tmpPath = path.join(os.tmpdir(), `sqlite_${process.pid}_${Date.now()}.sqlite`)
  fs.copyFileSync(dbPath, tmpPath)
  try {
    const DatabaseSync = resolveNativeSqlite()
    if (DatabaseSync) {
      try {
        return runNative(tmpPath, sql, DatabaseSync)
      } catch (e) {
        // 原生模块在（Node 22.5+ 但库损坏）时，别把整个功能判死，交给子进程再试一次
        if (!findChildNode()) throw e
      }
    }
    return runChild(tmpPath, sql)
  } finally {
    try {
      fs.unlinkSync(tmpPath)
    } catch {
      /* ignore */
    }
  }
}

module.exports = {
  queryCopy,
  sqliteAvailable,
  findChildNode,
  childNodeCandidates,
  buildChildNodeCandidates,
  nodeSupportsSqlite,
}
