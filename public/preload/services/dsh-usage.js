const db = require('./db')
const fs = require('node:fs')
const path = require('node:path')
const { decompress } = require('fzstd')
const dsh = require('./dsh')
const usage = require('./usage')

// ==================== DSH（DeepSeek Harness）使用统计 ====================
// 数据源：<DSH_HOME>/sessions/<项目目录>/<会话目录>/session[.vN].jsonl[.zstd]
//   DSH_HOME / profile 解析复用 dsh.js（DSH_HOME 环境变量优先，默认 ~/.dsh）。
//   日志是「多个独立 zstd 帧拼接」的容器，每帧内含若干行 JSONL 事件（追加写入 = 追加帧）。
//   关键事件（其余事件一律跳过）：
//     {"type":"session", "id","cwd","createdAt","isSeeded"}              会话头
//     {"type":"request/context","data":{"provider","model"}}             当前路由（尝试事件没有模型字段）
//     {"type":"assistant/message","time":<ms>,
//        "data":{"usage":{...},"message":{"source":{"provider","model"}}}}  一次模型回复及其用量
//     {"type":"assistant/attempt","data":{"turn","step","stream":[...]}}     失败/中止/重试的已计费尝试
//     {"type":"compaction/summary","data":{"provider","model","usage"}}      压缩摘要请求
//     {"type":"session/end-seed","data":{"inherited":true}}             分叉继承前缀的切点
// 口径（与 Claude / OpenCode / Pi 统计页保持一致，UsagePage 的日期筛选也依赖该形状）：
//   输入（含缓存）= inputTokens + cacheReadTokens + cacheWriteTokens；输出 = outputTokens
//   单日 tokens = 输入 + 输出；day.models[name] 存「未缓存输入 / 输出 / 缓存读 / 缓存写」，
//   day.inputTokens 存含缓存输入（OpenCode 同口径，页面日期筛选直接取该字段）。
//   summary.inputTokens = 总 tokens - 输出（含缓存），modelStats 同样按含缓存口径重算。
// 历史落库：每日聚合落 agent_usage_dsh_<nativeId>（与「通用」统计页同源，不另存一份），
//   文档内同时保留 sessionDays（会话 → 日期 → 用量）；读取时按会话合并再重算 days：
//   旧会话日志被清理后历史不缩水，同一天新增的其它会话也能累加；日志全没了就直接回放历史。
// 计费口径对齐 DSH 的 tokenUsage 投影：assistant/message 与 assistant/attempt 的用量都计入。
// attempt 通常没有 data.usage，用量在 stream 最后一个 usage chunk；模型取最近一条 request/context。
// 同一 turn/step 的后续样本替换前一份（attempt stream 已结束 / 出现 retry-started 则关闭槽位），
// 避免流式中间样本与最终消息重复计数。compaction/summary 是真实计费的摘要请求，按它自带的
// provider/model 计入；会话标题、web search 等未在会话日志里记录 usage 的请求仍无法从源日志统计。
// 分叉 / 侧边对话 / subagent fork 的子日志会复制父会话继承前缀；继承前缀截至最后一个带
// data.inherited=true 的 session/end-seed，这部分由源会话（或历史档）统计，子日志必须跳过，
// 否则每次 fork 都会把父会话历史重复计一遍。
// 已知取舍：解析失败的帧（进程崩溃留下的断尾帧）跳过，最多丢掉该会话最后一个未落盘批次，
// 下次文件 size/mtime 变化时会重新全量解析补上。
// 为什么自带 zstd 解码：uTools 8（Electron 34）的 Node 是 20.x，node:zlib 从 Node 22.15
// 才有 zstd；这里用纯 JS 的 fzstd 逐帧解压，帧边界靠 scanZstdFrames 结构扫描（与 dsh 自身
// session-persistence-jsonl 的 scanZstdFrames 同构，不解压即可定位完整帧）。

const ZSTD_MAGIC = 0xfd2fb528
// 会话目录内的日志文件名：v0 无版本后缀，之后为 session.v<N>.jsonl[.zstd]
const SESSION_LOG_RE = /^session(?:\.v(\d+))?\.jsonl(\.zstd)?$/

const getDshSessionsRoot = () => path.join(dsh.getDshHome(), 'sessions')

// ==================== zstd 帧扫描 / 解码 ====================

// 结构扫描完整帧边界（RFC 8878 帧头 + 块头）：不合法或断尾处即停止，
// 返回已确认完整的帧区间（tornStart 仅用于诊断）。
const scanZstdFrames = (buffer) => {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) return { frames, tornStart: start }
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) return { frames, tornStart: start }
    offset += 4
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 24) !== 0) return { frames, tornStart: start }
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 32) !== 0
    const checksum = (descriptor & 4) !== 0
    const dictionaryFlag = descriptor & 3
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) return { frames, tornStart: start }
    offset += remainingHeaderBytes
    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 3
      const blockSize = blockHeader >>> 3
      if (blockType === 3) return { frames, tornStart: start }
      const payloadBytes = blockType === 1 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) return { frames, tornStart: start }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (checksum) {
      if (buffer.length - offset < 4) return { frames, tornStart: start }
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return { frames }
}

// 逐行回调日志内容：按帧解压，只保留跨帧的半行，避免把整份明文拼进内存。
const forEachLogLine = (filePath, isZstd, onLine) => {
  const buffer = fs.readFileSync(filePath)
  if (!isZstd) {
    for (const line of buffer.toString('utf-8').split('\n')) onLine(line)
    return
  }
  const { frames } = scanZstdFrames(buffer)
  let carry = ''
  for (const frame of frames) {
    let text
    try {
      text = Buffer.from(decompress(buffer.subarray(frame.start, frame.end))).toString('utf-8')
    } catch {
      continue // 断尾 / 校验失败的帧：跳过
    }
    const parts = (carry + text).split('\n')
    carry = parts.pop() || ''
    for (const line of parts) onLine(line)
  }
  if (carry.trim()) onLine(carry)
}

// ==================== 会话发现 ====================

// 同一会话可能残留多个格式世代，取版本号最高的那个
const pickSessionLog = (dir) => {
  let best = null
  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return null
  }
  for (const name of names) {
    const m = SESSION_LOG_RE.exec(name)
    if (!m) continue
    const version = m[1] === undefined ? 0 : Number(m[1])
    if (!best || version > best.version) {
      best = { file: path.join(dir, name), version, zstd: !!m[2] }
    }
  }
  return best
}

// 会话日志清单：常规为 sessions/<项目>/<会话>/session*.jsonl[.zstd]，
// 外层项目目录直接放日志文件的老布局也一并收进来。
const listSessionLogs = () => {
  const root = getDshSessionsRoot()
  if (!fs.existsSync(root)) return []
  const logs = []
  let projects = []
  try {
    projects = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())
  } catch {
    return []
  }
  for (const project of projects) {
    const projectDir = path.join(root, project.name)
    const legacy = pickSessionLog(projectDir)
    if (legacy) logs.push({ ...legacy, projectDir })
    let sessions = []
    try {
      sessions = fs.readdirSync(projectDir, { withFileTypes: true }).filter((d) => d.isDirectory())
    } catch {
      sessions = []
    }
    for (const session of sessions) {
      const found = pickSessionLog(path.join(projectDir, session.name))
      if (found) logs.push({ ...found, projectDir, sessionDir: session.name })
    }
  }
  return logs
}

// ==================== 解析 / 聚合 ====================

// 只解析可能是目标事件的行，避免把 tool/result 之类的大 payload 全部 JSON.parse
const EVENT_HINTS = [
  '"assistant/message"',
  '"assistant/attempt"',
  '"compaction/summary"',
  '"request/context"',
  '"llm/retry-started"',
  '"session/end-seed"',
  '"type":"session"',
]
const parseEvent = (line) => {
  if (line.charCodeAt(0) !== 0x7b) return null // '{'
  if (!EVENT_HINTS.some((hint) => line.indexOf(hint) !== -1)) return null
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

const toNumber = (v) => (typeof v === 'number' && isFinite(v) ? v : 0)

// DSH 的 stream 是紧凑记录数组：usage / finish 等原始 chunk 包在 { type: 'chunk', chunk } 里
const lastStreamChunk = (stream, type) => {
  if (!Array.isArray(stream)) return null
  for (let i = stream.length - 1; i >= 0; i--) {
    const record = stream[i]
    if (record && record.type === 'chunk' && record.chunk && record.chunk.type === type) return record.chunk
  }
  return null
}

const eventUsage = (event) => {
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  if (event.type === 'assistant/message') {
    if (data.usage && typeof data.usage === 'object') return data.usage
    return lastStreamChunk(data.stream, 'usage')?.usage || null
  }
  if (event.type === 'assistant/attempt') return lastStreamChunk(data.stream, 'usage')?.usage || null
  if (event.type === 'compaction/summary') {
    return data.usage && typeof data.usage === 'object' ? data.usage : null
  }
  return null
}

const modelName = (v) => String(v || '').trim() || 'unknown'

const recordFromUsage = (sessionId, model, timeMs, u) => {
  const input = toNumber(u.inputTokens)
  const output = toNumber(u.outputTokens)
  const cacheRead = toNumber(u.cacheReadTokens)
  const cacheWrite = toNumber(u.cacheWriteTokens)
  const total = toNumber(u.totalTokens) || input + output + cacheRead + cacheWrite
  return {
    sessionId,
    model,
    date: usage.localDayKey(timeMs || Date.now()),
    timestamp: timeMs,
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheCreationTokens: cacheWrite,
    totalTokens: total,
  }
}

const collectRecords = () => {
  const usageRecords = []
  const sessionMap = new Map()
  let messageCount = 0
  const logs = listSessionLogs()

  for (const log of logs) {
    const fallbackId = log.sessionDir || path.basename(log.projectDir)
    let sessionId = fallbackId
    let sessionCwd = log.projectDir
    let sessionCreatedAt = ''
    let sawSessionHeader = false
    let logRecords = []
    let logMessageCount = 0
    // 同一 turn/step 的最近一份用量样本；后续样本替换它，避免重复计数（对齐 DSH tokenUsage 投影）
    let pending = null
    // 最近一条 request/context 的 provider / model（attempt 事件本身不带模型字段）
    let currentRoute = {}

    const commitPending = () => {
      if (!pending) return
      logRecords.push(pending.record)
      pending = null
    }
    // 分叉子日志的继承前缀：在最后一个 tagged session/end-seed 处清空已收集的用量，
    // 路由元信息保留（子会话第一条请求路由没变时不会再写 request/context）。
    const resetInherited = () => {
      logRecords = []
      logMessageCount = 0
      pending = null
    }

    try {
      forEachLogLine(log.file, log.zstd, (line) => {
        const event = parseEvent(line)
        if (!event) return
        if (event.type === 'session') {
          sawSessionHeader = true
          if (typeof event.id === 'string' && event.id) sessionId = event.id
          if (typeof event.cwd === 'string' && event.cwd) sessionCwd = event.cwd
          if (typeof event.createdAt === 'number') sessionCreatedAt = new Date(event.createdAt).toISOString()
          return
        }
        if (event.type === 'request/context') {
          const d = event.data && typeof event.data === 'object' ? event.data : {}
          if (typeof d.provider === 'string') currentRoute.provider = d.provider
          if (typeof d.model === 'string') currentRoute.model = d.model
          return
        }
        if (event.type === 'session/end-seed') {
          if (event.data && event.data.inherited === true) resetInherited()
          return
        }
        if (event.type === 'llm/retry-started') {
          const d = event.data && typeof event.data === 'object' ? event.data : {}
          if (pending && pending.turn === d.turn && pending.step === d.step) commitPending()
          return
        }
        if (event.type === 'compaction/summary') {
          const u = eventUsage(event)
          if (!u) return
          const d = event.data && typeof event.data === 'object' ? event.data : {}
          const model = modelName(d.model || currentRoute.model)
          logRecords.push(recordFromUsage(sessionId, model, toNumber(event.time), u))
          return
        }
        if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return
        const u = eventUsage(event)
        if (!u) return
        const d = event.data && typeof event.data === 'object' ? event.data : {}
        const source = (d.message && d.message.source) || {}
        // 模型名只取 model（不带 provider 前缀，同 ZCode 统计口径）；同名模型跨路由用量合并展示
        const model = modelName(source.model || currentRoute.model)
        const record = recordFromUsage(sessionId, model, toNumber(event.time), u)
        // 早期日志的 assistant/message 可能没有 turn/step：无法做槽位去重，按独立样本计入
        if (typeof d.turn === 'number' && typeof d.step === 'number') {
          if (pending && pending.turn === d.turn && pending.step === d.step) {
            pending.record = record
          } else {
            commitPending()
            pending = { turn: d.turn, step: d.step, record }
          }
        } else {
          logRecords.push(record)
        }
        if (event.type === 'assistant/message') logMessageCount += 1
        // attempt 的 stream 已结束说明该次尝试对后续重试/最终消息是独立计费样本
        if (event.type === 'assistant/attempt' && lastStreamChunk(d.stream, 'finish')) commitPending()
      })
    } catch {
      /* 单个会话读取失败不影响整体统计 */
    }
    commitPending()

    if (logRecords.length > 0 || sawSessionHeader) {
      let s = sessionMap.get(sessionId)
      if (!s) {
        s = {
          sessionId,
          timestamp: sessionCreatedAt,
          cwd: sessionCwd,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        }
        sessionMap.set(sessionId, s)
      }
      if (sessionCwd && !s.cwd) s.cwd = sessionCwd
      if (sessionCreatedAt && (!s.timestamp || sessionCreatedAt > s.timestamp)) s.timestamp = sessionCreatedAt
      for (const rec of logRecords) {
        usageRecords.push(rec)
        s.inputTokens += rec.inputTokens
        s.outputTokens += rec.outputTokens
        s.cacheReadTokens += rec.cacheReadTokens
        s.cacheWriteTokens += rec.cacheCreationTokens
        const ts = new Date(rec.timestamp || Date.now()).toISOString()
        if (!s.timestamp || ts > s.timestamp) s.timestamp = ts
      }
      messageCount += logMessageCount
    }
  }

  return { usageRecords, messageRecords: usageRecords, messageCount, sessionMap }
}

const emptyResult = () => {
  return {
    summary: { totalTokens: 0, inputTokens: 0, outputTokens: 0, messageCount: 0, sessionCount: 0 },
    modelStats: [],
    contributions: usage.emptyContributions(),
    avgTokensPerSession: 0,
    sessionCount: 0,
    messageCount: 0,
  }
}

// 从 contributions 重算 summary / modelStats：口径与 Claude 统计页一致（输入含缓存），
// 也与 UsagePage 选中日期区间后的本地重算结果一致。
// 注意两处 inputTokens 语义不同（对齐 UsagePage 各自的消费方式）：
//   day.inputTokens          = 当天输入（含缓存）——日期区间筛选直接取该字段显示
//   day.models[].inputTokens = 当天该模型的未缓存输入——页面/下面的重算会再叠加
//                              cacheReadTokens + cacheCreationTokens，存含缓存会重复计数
// 幂等：day.inputTokens 恒等于 tokens - outputTokens，历史合并后可直接整体重算。
const aggregate = (contributions, messageCount, sessionCount, avgTokensPerSession) => {
  let totalTokens = 0
  let outputTokens = 0
  const modelMap = new Map()
  for (const day of contributions) {
    totalTokens += day.tokens || 0
    outputTokens += day.outputTokens || 0
    // calculateStats 写入的是未缓存输入，这里改写成含缓存输入
    day.inputTokens = (day.tokens || 0) - (day.outputTokens || 0)
    for (const [name, m] of Object.entries(day.models || {})) {
      if (!modelMap.has(name)) modelMap.set(name, { name, tokens: 0, inputTokens: 0, outputTokens: 0 })
      const mm = modelMap.get(name)
      const cacheRead = m.cacheReadTokens || 0
      const cacheWrite = m.cacheCreationTokens || 0
      const input = m.inputTokens || 0
      const output = m.outputTokens || 0
      mm.tokens += input + output + cacheRead + cacheWrite
      mm.inputTokens += input + cacheRead + cacheWrite
      mm.outputTokens += output
    }
  }
  return {
    summary: {
      totalTokens,
      inputTokens: totalTokens - outputTokens,
      outputTokens,
      messageCount,
      sessionCount,
    },
    modelStats: Array.from(modelMap.values()).sort((a, b) => b.tokens - a.tokens),
    contributions,
    avgTokensPerSession: avgTokensPerSession || 0,
    sessionCount,
    messageCount,
  }
}

// ==================== 历史合并 ====================
// DSH 会清理 / 压缩旧会话日志，这里用「通用」统计页共用的落库文档当历史档
// （agent_usage_dsh_<nativeId>，days = { 'YYYY-MM-DD': { tokens, inputTokens, outputTokens, models } }）。
// 文档另存 sessionDays（sessionId → 日期 → 用量）：
//   - 同一天旧会话被删、新会话仍在时，历史会话与当前会话各自保留、按会话合并后重算 days；
//     旧的「整天取较大值」会把同一天新会话的增量吞掉。
//   - 旧文档没有 sessionDays：先按旧逻辑把历史日总量减去当前已解析的同日总量，余量记入
//     __legacy__ 合成会话，首次迁移不重复也不丢历史；之后按会话增量累计。
// 旧版落库的 models 键带 provider 前缀（路由/model）：只在一次性迁移时剥前缀并把
// modelKeyVersion 写为 2，之后不再按 / 猜模型名（真实模型 ID 也可能带 /）。
// 注：readAllAgentUsage 只消费 tokens / outputTokens / models，本页写回的 day.inputTokens（含缓存）
// 不会被它当成未缓存输入再叠加一次缓存。
const HISTORY_MODEL_KEY_VERSION = 2
const LEGACY_SESSION_ID = '__legacy__'

const stripProviderPrefix = (models) => {
  if (!models || typeof models !== 'object') return models
  const next = {}
  for (const [name, m] of Object.entries(models)) {
    const bare = name.includes('/') ? name.slice(name.indexOf('/') + 1) : name
    const merged = next[bare] || { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
    for (const k of Object.keys(merged)) merged[k] += (m && m[k]) || 0
    next[bare] = merged
  }
  return next
}

const modelUsageTotal = (m) => (
  ((m && m.inputTokens) || 0) + ((m && m.outputTokens) || 0) +
  ((m && m.cacheReadTokens) || 0) + ((m && m.cacheCreationTokens) || 0)
)
const cloneModels = (models) => {
  const next = {}
  for (const [name, m] of Object.entries(models || {})) {
    next[name] = {
      inputTokens: toNumber(m && m.inputTokens),
      outputTokens: toNumber(m && m.outputTokens),
      cacheReadTokens: toNumber(m && m.cacheReadTokens),
      cacheCreationTokens: toNumber(m && m.cacheCreationTokens),
    }
  }
  return next
}
const cloneDay = (day) => {
  const tokens = toNumber(day && day.tokens)
  const outputTokens = toNumber(day && day.outputTokens)
  return { tokens, outputTokens, inputTokens: tokens - outputTokens, models: cloneModels(day && day.models) }
}
const dayHasUsage = (day) => (
  (day.tokens || 0) > 0 || (day.outputTokens || 0) > 0 ||
  Object.values(day.models || {}).some((m) => modelUsageTotal(m) > 0)
)
const pruneSessions = (sessions) => {
  const next = {}
  for (const [sid, byDate] of Object.entries(sessions || {})) {
    const dates = {}
    for (const [date, day] of Object.entries(byDate || {})) {
      if (day && dayHasUsage(day)) dates[date] = cloneDay(day)
    }
    if (Object.keys(dates).length > 0) next[sid] = dates
  }
  return next
}
const mergeDayMax = (stored, incoming) => {
  const models = cloneModels(stored && stored.models)
  for (const [name, m] of Object.entries((incoming && incoming.models) || {})) {
    const prev = models[name]
    if (!prev || modelUsageTotal(m) >= modelUsageTotal(prev)) models[name] = cloneModels({ [name]: m })[name]
  }
  const tokens = Math.max(toNumber(stored && stored.tokens), toNumber(incoming && incoming.tokens))
  const outputTokens = Math.max(toNumber(stored && stored.outputTokens), toNumber(incoming && incoming.outputTokens))
  return { tokens, outputTokens, inputTokens: tokens - outputTokens, models }
}
const deriveDays = (sessions) => {
  const days = {}
  for (const byDate of Object.values(sessions || {})) {
    for (const [date, day] of Object.entries(byDate || {})) {
      if (!days[date]) days[date] = { tokens: 0, inputTokens: 0, outputTokens: 0, models: {} }
      const target = days[date]
      target.tokens += day.tokens || 0
      target.outputTokens += day.outputTokens || 0
      for (const [name, m] of Object.entries(day.models || {})) {
        if (!target.models[name]) target.models[name] = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
        const tm = target.models[name]
        tm.inputTokens += m.inputTokens || 0
        tm.outputTokens += m.outputTokens || 0
        tm.cacheReadTokens += m.cacheReadTokens || 0
        tm.cacheCreationTokens += m.cacheCreationTokens || 0
      }
    }
  }
  for (const day of Object.values(days)) day.inputTokens = day.tokens - day.outputTokens
  return days
}
const subtractDay = (legacy, current) => {
  const cur = current || { tokens: 0, outputTokens: 0, models: {} }
  const tokens = Math.max(0, toNumber(legacy && legacy.tokens) - toNumber(cur.tokens))
  const outputTokens = Math.max(0, toNumber(legacy && legacy.outputTokens) - toNumber(cur.outputTokens))
  const models = {}
  for (const [name, m] of Object.entries((legacy && legacy.models) || {})) {
    const c = (cur.models && cur.models[name]) || {}
    const delta = {
      inputTokens: Math.max(0, toNumber(m && m.inputTokens) - toNumber(c.inputTokens)),
      outputTokens: Math.max(0, toNumber(m && m.outputTokens) - toNumber(c.outputTokens)),
      cacheReadTokens: Math.max(0, toNumber(m && m.cacheReadTokens) - toNumber(c.cacheReadTokens)),
      cacheCreationTokens: Math.max(0, toNumber(m && m.cacheCreationTokens) - toNumber(c.cacheCreationTokens)),
    }
    if (modelUsageTotal(delta) > 0) models[name] = delta
  }
  return { tokens, outputTokens, inputTokens: tokens - outputTokens, models }
}
const cloneSessions = (sessions) => {
  const next = {}
  for (const [sid, byDate] of Object.entries(sessions || {})) {
    next[sid] = {}
    for (const [date, day] of Object.entries(byDate || {})) next[sid][date] = cloneDay(day)
  }
  return next
}
const buildSessionDays = (records) => {
  const sessions = {}
  for (const rec of records) {
    const sid = rec.sessionId || 'unknown'
    if (!sessions[sid]) sessions[sid] = {}
    if (!sessions[sid][rec.date]) {
      sessions[sid][rec.date] = { tokens: 0, inputTokens: 0, outputTokens: 0, models: {} }
    }
    const day = sessions[sid][rec.date]
    day.tokens += rec.totalTokens
    day.outputTokens += rec.outputTokens
    if (!day.models[rec.model]) {
      day.models[rec.model] = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
    }
    const m = day.models[rec.model]
    m.inputTokens += rec.inputTokens
    m.outputTokens += rec.outputTokens
    m.cacheReadTokens += rec.cacheReadTokens
    m.cacheCreationTokens += rec.cacheCreationTokens
  }
  for (const byDate of Object.values(sessions)) {
    for (const [date, day] of Object.entries(byDate)) {
      if (!dayHasUsage(day)) delete byDate[date]
      else day.inputTokens = day.tokens - day.outputTokens
    }
  }
  return pruneSessions(sessions)
}
const normalizeLegacyDays = (days) => {
  const next = {}
  for (const [date, day] of Object.entries(days || {})) {
    if (!day || typeof day !== 'object') continue
    next[date] = { ...day, models: stripProviderPrefix(day.models) || {} }
  }
  return next
}
const hasStoredSessions = (doc) => (
  !!(doc && doc.sessionDays && typeof doc.sessionDays === 'object' &&
    Object.keys(doc.sessionDays).length > 0)
)
const readHistoryDoc = () => {
  try {
    return usage.readAgentUsageDoc('dsh')
  } catch (e) {
    console.error('[DSH Usage] 读历史统计失败:', e)
    return null
  }
}
const mergeHistory = (currentSessionDays) => {
  const doc = readHistoryDoc()
  let sessions = hasStoredSessions(doc) ? cloneSessions(doc.sessionDays) : {}
  // 旧档只有天级 days：减法保留历史里比当前源日志多出来的部分；当前会话逐条并入
  if (doc && !hasStoredSessions(doc)) {
    const legacyDays = doc.modelKeyVersion === HISTORY_MODEL_KEY_VERSION
      ? (doc.days || {})
      : normalizeLegacyDays(doc.days)
    const currentDays = deriveDays(currentSessionDays)
    for (const [date, legacyDay] of Object.entries(legacyDays)) {
      const delta = subtractDay(legacyDay, currentDays[date])
      // 与旧版「整天取较大值」一致：只有历史日总量更大时才保留差额，避免模型明细与日总量错位
      if ((delta.tokens || 0) <= 0) continue
      if (!sessions[LEGACY_SESSION_ID]) sessions[LEGACY_SESSION_ID] = {}
      sessions[LEGACY_SESSION_ID][date] = delta
    }
  }
  for (const [sid, byDate] of Object.entries(currentSessionDays || {})) {
    if (!sessions[sid]) sessions[sid] = {}
    for (const [date, day] of Object.entries(byDate || {})) {
      sessions[sid][date] = sessions[sid][date] ? mergeDayMax(sessions[sid][date], day) : cloneDay(day)
    }
  }
  sessions = pruneSessions(sessions)
  return { doc, sessions, days: deriveDays(sessions) }
}
const contributionsFromDays = (days) => usage.fillEmptyContributions(
  Object.keys(days).sort().map((date) => ({
    ...days[date],
    date,
    inputTokens: (days[date].tokens || 0) - (days[date].outputTokens || 0),
    models: days[date].models || {},
  })),
)
const saveHistory = (doc, sessions, days) => {
  if (!db.canWriteLocalOnly()) return false
  if (Object.keys(days).length === 0) return false
  try {
    const docId = usage.agentUsageDocId('dsh')
    const existing = doc || usage.readAgentUsageDoc('dsh')
    const payload = {
      ...(existing || {}),
      _id: docId,
      nativeId: db.getNativeId(),
      agent: 'dsh',
      days,
      sessionDays: sessions,
      modelKeyVersion: HISTORY_MODEL_KEY_VERSION,
      updatedAt: Date.now(),
    }
    db.put(payload)
    return true
  } catch (e) {
    console.error('[DSH Usage] 写历史统计失败:', e)
    return false
  }
}

// 会话日志全没了（被清理 / 换机）：直接回放历史档，避免历史归零；无历史返回 null
const statsFromHistory = () => {
  const { doc, sessions, days } = mergeHistory({})
  if (Object.keys(days).length === 0) return null
  const result = aggregate(contributionsFromDays(days), 0, 0, 0)
  // 旧档首次回放时顺便落成新结构（sessionDays + 模型键版本），后续不再反复迁移
  if (doc && (doc.modelKeyVersion !== HISTORY_MODEL_KEY_VERSION || !hasStoredSessions(doc))) {
    saveHistory(doc, sessions, days)
  }
  return result
}

// 快速路径（统计页进页面先用）：纯读落库历史重建统计，不解析会话日志；无历史返回 null
const readDshUsageFromHistory = () => {
  try {
    return statsFromHistory()
  } catch (e) {
    console.error('[DSH Usage] 读历史统计失败:', e)
    return null
  }
}

const buildStats = () => {
  const { usageRecords, messageCount, sessionMap } = collectRecords()
  const stats = usage.calculateStats(usageRecords, sessionMap)
  const { doc, sessions, days } = mergeHistory(buildSessionDays(usageRecords))
  const contributions = contributionsFromDays(days)
  const result = aggregate(
    contributions,
    messageCount,
    stats.summary?.sessionCount || 0,
    stats.avgTokensPerSession,
  )
  // 落库（「通用」统计页数据源 + 本页历史档）：无用量时不写，避免清空历史
  saveHistory(doc, sessions, days)
  return result
}

// ==================== 缓存 ====================
// 会话文件可能累计到很大，按「文件数 + 总字节 + 最新 mtime」做签名，命中即跳过解压；
// 文档按机器隔离（同 usage_cache / heatmap 先例）。无 uTools 环境（单测）时自动跳过。
const cacheDocId = () => `dsh_usage_cache_${db.getNativeId()}`

const getCache = () => {
  // 缓存只允许本地库；本地库不可用时直接按未命中处理（不向同步库读旧缓存）
  if (!db.canWriteLocalOnly()) return null
  try {
    const doc = db.get(cacheDocId())
    return doc && doc.stats ? doc : null
  } catch {
    return null
  }
}

const saveCache = (signature, stats) => {
  // 缓存可从会话日志重新生成，属于本地专属数据：本地库不可用时跳过写入，
  // 绝不回退到 uTools 同步库。
  if (!db.canWriteLocalOnly()) return
  try {
    const docId = cacheDocId()
    const doc = { _id: docId, signature, stats, updatedAt: Date.now() }
    const existing = db.get(docId)
    if (existing) doc._rev = existing._rev
    db.put(doc)
  } catch (error) {
    console.error('[DSH Usage] 写缓存失败:', error)
  }
}

const calcSignature = (logs) => {
  let totalSize = 0
  let maxMtime = 0
  for (const log of logs) {
    try {
      const st = fs.statSync(log.file)
      totalSize += st.size
      if (st.mtimeMs > maxMtime) maxMtime = st.mtimeMs
    } catch {
      /* ignore */
    }
  }
  return `${logs.length}:${totalSize}:${Math.round(maxMtime)}`
}

// ==================== 对外入口 ====================

const readDshUsage = (forceRefresh = false) => {
  try {
    const logs = listSessionLogs()
    // 日志全没了（被清理 / 换机）：回放落库历史，避免历史归零；无历史才返回空档
    if (logs.length === 0) return statsFromHistory() || emptyResult()
    const signature = calcSignature(logs)
    if (!forceRefresh) {
      const cached = getCache()
      if (cached && cached.signature === signature) return cached.stats
    }
    const stats = buildStats()
    saveCache(signature, stats)
    return stats
  } catch (error) {
    console.error('[DSH Usage] 统计失败:', error)
    return emptyResult()
  }
}

module.exports = {
  readDshUsage,
  readDshUsageFromHistory,
  getDshSessionsRoot,
  // 诊断 / 单测用
  scanZstdFrames,
  listSessionLogs,
  collectRecords,
}
