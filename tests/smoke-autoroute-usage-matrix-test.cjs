// 网关用量统计矩阵冒烟测试：node tests/smoke-autoroute-usage-matrix-test.cjs（仓库根目录运行）
// 背景：OpenAI Chat 流式默认不下发 usage，上游（wylon / DeepSeek 等）只在请求带
//   stream_options.include_usage 时才在末帧给 usage。同协议直通原样转发请求体，不补这个字段，
//   网关旁路扫描扫不到任何 usage → 日志不显示 token、统计记 0（见网关最近请求里「有耗时没消耗量」）。
// 本测试用一台桩上游，覆盖「入站协议 × 上游协议 × 流式/非流式」共 18 种组合的用量统计：
//   - 入站 anthropic /v1/messages、OpenAI Chat /v1/chat/completions、Responses /v1/responses
//   - 上游 anthropic-messages / openai-completions / openai-responses
//   - 流式与非流式：每种组合的网关日志 usage（未缓存输入 / 输出 / 缓存读 / 缓存写）都必须对得上
//   - 客户端没要 usage 时不得收到网关额外注入产生的 usage-only chunk（帧序列与原样透传一致）
//   - 客户端自己要求 include_usage 时 usage chunk 照常透传给客户端
const http = require('node:http')
const net = require('node:net')

// ==================== 最小 uTools 环境 ====================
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
    getNativeId: () => 'usage-matrix-smoke',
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

// ==================== 上游桩 ====================
// 各协议统一语义：未缓存输入 100、缓存读 30、输出 20；anthropic 额外缓存写 10。
//   chat / responses（OpenAI 口径）：input 含缓存 → prompt_tokens / input_tokens = 130，cached_tokens = 30
//   anthropic（Anthropic 口径）：input_tokens = 100（不含缓存），cache_read = 30，cache_creation = 10
// chat 流式只在 stream_options.include_usage === true 时下发 usage（复刻 wylon / DeepSeek 行为）。
const CHAT_USAGE = { prompt_tokens: 130, completion_tokens: 20, total_tokens: 150, prompt_tokens_details: { cached_tokens: 30 } }
// DeepSeek 原生口径（官方 /chat/completions）：缓存字段是 prompt_cache_hit_tokens 而不是 *_details
const DS_USAGE = { prompt_tokens: 130, completion_tokens: 20, total_tokens: 150, prompt_cache_hit_tokens: 30, prompt_cache_miss_tokens: 100 }
const RESP_USAGE = { input_tokens: 130, output_tokens: 20, total_tokens: 150, input_tokens_details: { cached_tokens: 30 } }
const ANT_USAGE = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 10 }

const seen = [] // 上游收到的请求体，按顺序

const sse = (res, frames, tail = true) => {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
  for (const f of frames) res.write(`data: ${typeof f === 'string' ? f : JSON.stringify(f)}\n\n`)
  if (tail) res.write('data: [DONE]\n\n')
  res.end()
}

const startUpstream = () =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        let body = {}
        try { body = JSON.parse(raw) } catch (e) { /* ignore */ }
        seen.push({ path: req.url, body })
        const stream = body.stream === true
        const model = body.model || ''
        const p = (req.url || '').split('?')[0]

        if (p === '/v1/chat/completions') {
          const usage = model === 'm-ds' ? DS_USAGE : CHAT_USAGE
          if (!stream) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({
              id: 'chatcmpl_1', object: 'chat.completion', created: 1, model,
              choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
              usage,
            }))
            return
          }
          const frames = [
            { id: 'chatcmpl_1', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: null }] },
            { id: 'chatcmpl_1', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
          ]
          const includeUsage = body.stream_options && body.stream_options.include_usage === true
          if (includeUsage) frames.push({ id: 'chatcmpl_1', object: 'chat.completion.chunk', created: 1, model, choices: [], usage })
          sse(res, frames)
          return
        }

        if (p === '/v1/messages') {
          if (!stream) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({
              id: 'msg_1', type: 'message', role: 'assistant', model,
              content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null,
              usage: ANT_USAGE,
            }))
            return
          }
          const frames = [
            { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 30, cache_creation_input_tokens: 10 } } },
            { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
            { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
            { type: 'content_block_stop', index: 0 },
            { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } },
            { type: 'message_stop' },
          ]
          sse(res, frames, false)
          return
        }

        if (p === '/v1/responses') {
          if (!stream) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({
              id: 'resp_1', object: 'response', status: 'completed', model,
              output: [{ id: 'msg_1', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'ok' }] }],
              usage: RESP_USAGE,
            }))
            return
          }
          const frames = [
            { type: 'response.created', response: { id: 'resp_1', object: 'response', status: 'in_progress', model, output: [] } },
            { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 0, content_index: 0, delta: 'ok' },
            { type: 'response.completed', response: { id: 'resp_1', object: 'response', status: 'completed', model, output: [], usage: RESP_USAGE } },
          ]
          res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
          for (const f of frames) res.write(`event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`)
          res.end()
          return
        }

        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: `unknown path ${p}` } }))
      })
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })

// ==================== 网关配置 ====================
const profile = 'usage-matrix-smoke'
const gatewayKey = 'sk-usage-matrix-smoke'
const PROVIDERS = [
  { name: 'p-ant', api: 'anthropic-messages', modelId: 'm-ant' },
  { name: 'p-chat', api: 'openai-completions', modelId: 'm-chat' },
  // p-ds：openai-completions 但用量用 DeepSeek 原生 prompt_cache_hit_tokens 字段
  { name: 'p-ds', api: 'openai-completions', modelId: 'm-ds' },
  { name: 'p-resp', api: 'openai-responses', modelId: 'm-resp' },
]

const configure = (port, upstreamPort) => {
  store.set('common_providers', {
    _id: 'common_providers',
    _rev: nextRev(),
    data: {
      providers: PROVIDERS.map((p) => ({
        name: p.name, api: p.api, baseUrl: `http://127.0.0.1:${upstreamPort}`,
        apiKey: 'sk-upstream', authHeader: true, headers: {},
        models: [{ id: p.modelId, maxTokens: 1024 }],
      })),
    },
  })
  store.set(`autoroute_config_${profile}_utools`, {
    _id: `autoroute_config_${profile}_utools`,
    _rev: nextRev(),
    data: {
      enabled: true, port, key: gatewayKey, mode: 'direct', mappingSeeded: true,
      selection: PROVIDERS.map((p) => ({ provider: p.name, modelId: p.modelId })), mappings: [],
    },
  })
}

// ==================== 入站请求 ====================
const INBOUND = {
  anthropic: { path: '/v1/messages', body: (model, stream) => ({ model, max_tokens: 16, stream, messages: [{ role: 'user', content: 'hi' }] }) },
  chat: { path: '/v1/chat/completions', body: (model, stream) => ({ model, max_tokens: 16, stream, messages: [{ role: 'user', content: 'hi' }] }) },
  responses: { path: '/v1/responses', body: (model, stream) => ({ model, stream, input: 'hi' }) },
}

const post = (port, inboundKey, body) =>
  new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body))
    const req = http.request(
      `http://127.0.0.1:${port}${INBOUND[inboundKey].path}`,
      {
        method: 'POST', agent: false,
        headers: { 'content-type': 'application/json', 'content-length': data.length, authorization: `Bearer ${gatewayKey}`, 'user-agent': 'usage-matrix/1.0' },
      },
      (res) => {
        let out = ''
        res.on('data', (c) => (out += c))
        res.on('end', () => resolve({ status: res.statusCode, body: out }))
        res.on('error', reject)
      },
    )
    req.on('error', reject)
    req.end(data)
  })

const EXPECT = {
  'anthropic-messages': { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 10 },
  'openai-completions': { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 0 },
  'openai-responses': { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 0 },
}

const sameUsage = (u, want) =>
  !!u &&
  u.inputTokens === want.inputTokens &&
  u.outputTokens === want.outputTokens &&
  u.cacheReadTokens === want.cacheReadTokens &&
  u.cacheWriteTokens === want.cacheWriteTokens

;(async () => {
  const upstream = await startUpstream()
  const port = await freePort()
  configure(port, upstream.address().port)
  await autoroute.startAutoRoute()

  console.log('入站协议 × 上游协议 × 流式/非流式')
  for (const inboundKey of Object.keys(INBOUND)) {
    for (const provider of PROVIDERS) {
      for (const stream of [false, true]) {
        const label = `${inboundKey} → ${provider.api} · ${stream ? '流式' : '非流式'}`
        const before = seen.length
        const res = await post(port, inboundKey, INBOUND[inboundKey].body(provider.modelId, stream))
        ok(res.status === 200, `${label} · HTTP 200`, `status=${res.status} body=${String(res.body).slice(0, 200)}`)
        await sleep(20)
        const log = autoroute.getAutoRouteStatus().logs[0]
        ok(sameUsage(log && log.usage, EXPECT[provider.api]), `${label} · 用量统计`, `usage=${JSON.stringify(log && log.usage)}`)
        const sent = seen[before]
        const wantPath = { 'anthropic-messages': '/v1/messages', 'openai-completions': '/v1/chat/completions', 'openai-responses': '/v1/responses' }[provider.api]
        ok(!!sent && sent.path === wantPath, `${label} · 上游路径`, sent && sent.path)
        if (provider.api === 'openai-completions' && stream) {
          const injected = sent && sent.body && sent.body.stream_options && sent.body.stream_options.include_usage === true
          ok(injected, `${label} · 已补 stream_options.include_usage`)
          // 客户端没要 usage：注入产生的 usage-only chunk 必须被丢掉，不能漏进客户端流
          const leaked = /"choices":\[\][^}]*"usage"/.test(res.body) || /"usage":\{[^}]*\}[^}]*"choices":\[\]/.test(res.body)
          ok(!leaked, `${label} · 客户端未收到 usage-only chunk`)
          // 滤帧不能破坏原有帧：chat 入站同协议直通时正文与 [DONE] 仍在（跨协议转换的帧形不同，不在此断言）
          if (inboundKey === 'chat') {
            ok(/"content":"ok"/.test(res.body) && /\[DONE\]/.test(res.body), `${label} · 原有帧保持完整`)
          }
        }
      }
    }
  }

  console.log('客户端自带 stream_options 的处理')
  {
    // 客户端自己要求 include_usage：不注入额外字段，usage chunk 照常透传给客户端
    const provider = PROVIDERS.find((p) => p.api === 'openai-completions')
    const before = seen.length
    const body = INBOUND.chat.body(provider.modelId, true)
    body.stream_options = { include_usage: true }
    const res = await post(port, 'chat', body)
    await sleep(20)
    const sent = seen[before]
    ok(res.status === 200 && sent.body.stream_options.include_usage === true, '客户端已要求 include_usage 时请求保持原样')
    ok(/"usage"/.test(res.body), 'usage chunk 照常透传给客户端')
    const log = autoroute.getAutoRouteStatus().logs[0]
    ok(sameUsage(log && log.usage, EXPECT['openai-completions']), '客户端要求 usage 时统计同样正确')
  }

  console.log('上游拒收 stream_options 的降级')
  {
    // 桩上游拒绝带 stream_options 的请求（错误信息点名该字段），应去掉并重试成功，不记 0 以外的错误
    const rejecting = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        let body = {}
        try { body = JSON.parse(raw) } catch (e) { /* ignore */ }
        if (body.stream_options) {
          res.writeHead(400, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: 'Unrecognized request argument supplied: stream_options' } }))
          return
        }
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
        res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\n`)
        res.end('data: [DONE]\n\n')
      })
    })
    await new Promise((r) => rejecting.listen(0, '127.0.0.1', r))
    const rport = rejecting.address().port
    const data = store.get('common_providers')
    data.data.providers.push({
      name: 'p-reject', api: 'openai-completions', baseUrl: `http://127.0.0.1:${rport}`,
      apiKey: 'sk-upstream', authHeader: true, headers: {}, models: [{ id: 'm-reject', maxTokens: 1024 }],
    })
    store.set('common_providers', data)
    const cfg = store.get(`autoroute_config_${profile}_utools`)
    cfg.data.selection.push({ provider: 'p-reject', modelId: 'm-reject' })
    store.set(cfg._id, cfg)
    // 配置在内存里有缓存？直接走读取 + 重载：stop / start 让网关重读配置
    await autoroute.stopAutoRoute()
    await autoroute.startAutoRoute()
    const res = await post(port, 'chat', INBOUND.chat.body('m-reject', true))
    await sleep(20)
    const log = autoroute.getAutoRouteStatus().logs[0]
    ok(res.status === 200 && log && log.status === 200, '拒收 stream_options 的上游降级后请求成功', `status=${res.status} log=${JSON.stringify(log && { s: log.status, e: log.error })}`)
    ok(log && log.usage && log.usage.inputTokens === 0, '降级后无 usage 时统计记 0（不报错）')
    await new Promise((r) => rejecting.close(r))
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
