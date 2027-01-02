// 网关「最近请求」来源冒烟测试：node tests/smoke-autoroute-client-ua-test.cjs（仓库根目录运行）
// 来源就是原始 User-Agent，preload 不改写、不折叠（旧行为会映射成 Claude Code / DSH 等标签）；
// Agent 图标由渲染层按关键词匹配（src/utils/sourceIconMatch.js），与展示文本无关。
const http = require('node:http')
const net = require('node:net')

const store = new Map()
let rev = 0
const nextRev = () => `${++rev}-fake`

global.window = {
  utools: {
    db: {
      get: (id) => {
        const d = store.get(String(id))
        return d ? JSON.parse(JSON.stringify(d)) : null
      },
      put: (doc) => {
        if (!doc || !doc._id) return { error: true, message: 'bad doc' }
        const cur = store.get(doc._id)
        if (cur && cur._rev && doc._rev !== cur._rev) return { error: true, name: 'conflict', message: 'conflict' }
        const r = nextRev()
        store.set(doc._id, { ...JSON.parse(JSON.stringify(doc)), _rev: r })
        return { ok: true, id: doc._id, rev: r }
      },
    },
    getNativeId: () => 'client-ua-smoke',
    getPath: () => require('node:os').homedir(),
  },
}

const autoroute = require('../public/preload/services/autoroute')

let passed = 0
let failed = 0
const ok = (cond, name, detail) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.error(`  ✗ ${name}${detail ? `（${detail}）` : ''}`) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port
      s.close(() => resolve(port))
    })
  })

// 上游桩：直连 Anthropic Messages，非流式返回固定内容
const startUpstream = () =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        let body = {}
        try { body = JSON.parse(raw) } catch (e) { /* ignore */ }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          id: 'msg_1', type: 'message', role: 'assistant', model: body.model,
          content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn',
          usage: { input_tokens: 1, output_tokens: 1 },
        }))
      })
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })

const profile = 'client-ua-smoke'
const gatewayKey = 'sk-client-ua-smoke'
const configure = (port, upstreamPort) => {
  store.set('common_providers', {
    _id: 'common_providers',
    _rev: nextRev(),
    data: {
      providers: [{
        name: 'mock', api: 'anthropic-messages', baseUrl: `http://127.0.0.1:${upstreamPort}`,
        apiKey: 'sk-upstream', authHeader: true, headers: {},
        models: [{ id: 'm1', maxTokens: 1024 }],
      }],
    },
  })
  store.set(`autoroute_config_${profile}_utools`, {
    _id: `autoroute_config_${profile}_utools`,
    _rev: nextRev(),
    data: {
      enabled: true, port, key: gatewayKey, mode: 'direct', mappingSeeded: true,
      selection: [{ provider: 'mock', modelId: 'm1' }], mappings: [],
    },
  })
}

const post = (port, userAgent) =>
  new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify({
      model: 'm1', max_tokens: 16, stream: false,
      messages: [{ role: 'user', content: 'hi' }],
    }))
    const req = http.request(
      `http://127.0.0.1:${port}/v1/messages`,
      {
        method: 'POST', agent: false,
        headers: {
          'content-type': 'application/json',
          'content-length': data.length,
          authorization: `Bearer ${gatewayKey}`,
          'user-agent': userAgent,
        },
      },
      (res) => {
        let body = ''
        res.on('data', (c) => (body += c))
        res.on('end', () => resolve({ status: res.statusCode, body }))
        res.on('error', reject)
      },
    )
    req.on('error', reject)
    req.end(data)
  })

const waitClient = async () => {
  for (let i = 0; i < 50; i++) {
    const log = autoroute.getAutoRouteStatus().logs[0]
    if (log && log.status !== null && log.status !== undefined) return log.client || ''
    await sleep(20)
  }
  return null
}

;(async () => {
  const upstream = await startUpstream()
  const port = await freePort()
  configure(port, upstream.address().port)
  await autoroute.startAutoRoute()

  console.log('来源 = 原始 UA（不改写）')
  const cases = [
    // 产品名自带斜杠：原样保留
    ['ShaneLevs/GoodJob', 'ShaneLevs/GoodJob'],
    // 浏览器 UA：不再截成 Mozilla
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'],
    // 命令行的 curl：不再去掉版本号
    ['curl/8.7.1', 'curl/8.7.1'],
    ['GoodJob/v1.2.0', 'GoodJob/v1.2.0'],
    // 已接入 Agent：不再折叠成展示名
    ['claude-cli/1.0.0 (external, cli)', 'claude-cli/1.0.0 (external, cli)'],
    ['pi', 'pi'],
    ['pi/0.12.3', 'pi/0.12.3'],
    ['codex_cli_rs/0.50.0', 'codex_cli_rs/0.50.0'],
    // DSH（DeepSeek Harness）实际 UA：原样保留，图标靠 deepseek 关键词匹配
    ['deepseek-harness/0.0.1', 'deepseek-harness/0.0.1'],
    ['deepseek-harness/0.0.1 (+https://github.com/deepseek-ai)', 'deepseek-harness/0.0.1 (+https://github.com/deepseek-ai)'],
    // 没有 UA：不展示来源
    ['', ''],
  ]
  for (const [ua, expected] of cases) {
    const response = await post(port, ua)
    ok(response.status === 200, `请求成功（UA: ${ua || '空'}）`, `status=${response.status}`)
    const client = await waitClient()
    ok(client === expected, `来源应为原始 UA「${expected}」`, `实际「${client}」`)
  }

  await autoroute.stopAutoRoute()
  await new Promise((resolve) => upstream.close(resolve))
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(async (error) => {
  console.error(error)
  try { await autoroute.stopAutoRoute() } catch (e) { /* ignore */ }
  process.exit(1)
})
