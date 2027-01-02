// dsh-usage.js 冒烟测试：node tests/smoke-dsh-usage-test.cjs（仓库根目录运行）
// 放在 tests/ 而非 public/：public 下文件会被 Vite 原样复制进 dist 随插件打包
// 会话日志的 zstd 帧以 base64 常量内嵌（由 node:zlib zstdCompressSync 生成），
// 好处是任意 Node 版本都能跑——uTools 的 Node 20 没有 zstd 压缩 API，但解码用的是 fzstd。
// 注意：帧内嵌了固定时间戳（2026-01-05 / 01-06，UTC），需落在统计的最近 365 天窗口内；
// 若窗口外需重新生成（内容见下方 FIXTURE_* 注释）。
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-usage-test-'))
process.env.DSH_HOME = tmp

// dsh-usage 经 usage.js 间接依赖 config.js（模块加载时读 window.utools.getPath），
// 先搭最小 uTools 环境；db 用内存 Map 模拟，便于验证缓存写入/命中
const savedDocs = new Map()
global.window = {
  utools: {
    getPath: () => os.homedir(),
    getNativeId: () => 'test-native',
    shellOpenPath() {},
    db: {
      get: (id) => savedDocs.get(id) || null,
      put: (doc) => { savedDocs.set(doc._id, { ...doc }); return { ok: true } },
    },
  },
}

process.env.CAPYPARA_LOCALE = process.env.CAPYPARA_LOCALE || 'zh-CN'
const dshUsage = require('../public/preload/services/dsh-usage')

let passed = 0
let failed = 0
const ok = (cond, name) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.error(`  ✗ ${name}`) }
}
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), `${name}（got=${JSON.stringify(a)} want=${JSON.stringify(b)}）`)

// ==================== fixtures ====================
// 帧 A（4 行，含会话头 / 非目标事件 / 一条 assistant/message）
//   assistant/message: deepseek-official/deepseek-flash，input 100 + cacheRead 900 + cacheWrite 50, output 20
const FRAME_A = Buffer.from(
  'KLUv/WAxAaUKAGZSQDVgRZsOAwZgGKYM/IcQQNcQV1kBhpIRCkFLpCxqu12r++jLxjwSSAdZGlzTxya6opHoiCXgAS8ALQAwAO3Irg8GOS3HqtpxmN6eSHoiUkSC3PvgbevO6e2q+njwDeLmWt4eJWRevvtaD30sl4TcOW5FJvRlRXjMXQS7oMxbOR21GTJrBrlj7tr6oK1gv0XuDctv76nNTpxXk4l8VHbZ2n13n/ugRU7r7dQ+WUVYmeYl+Zh7yx7pgSht2W9PwTacCgZPF2Epk0Ydjiw7AAEZCUymIoKAxQCNxqXABUYzESBDAbG5ZGwwNjQDl0ju3nE7yimCUBfvdCgpO8tOYaUmCicYISBgApmDtgNQ9HwBmRGJqxUoYpx/E4oBE4kXsjGql38ihkqOTpq40N5VxEsHZpprCAB7JQPnARjdz2QhMlI9e7spiOO4qniMzOxwW6htEAM=',
  'base64',
)
// 帧 B（1 行，追加帧）：newapi/glm-5.3-flash，input 7，output 3，日期 2026-01-06
const FRAME_B = Buffer.from(
  'KLUv/SDr/QQAYgohH2BJqwMUXWwiXLu724BUfgqnhiCFMP/f32YqK4JcAieGGGN8gjUZFAhAUqiEeD7tYermqKnCrufdHpTAXFvcY3yYN9E4kjbrbeQKjKM7sIlFlxukH7tR8rz2gBH0awsd5jvMa+u5MQQOykE58qtQ3yR5hOWbL0KZVwX00mbErM9vW+jDCQAtwS+G6JlE4zR6MzOkCEXTBFR3ygD2',
  'base64',
)
// 帧 B 截断到 60%（断尾帧：结构完整但解压失败，必须被安全跳过）
const FRAME_B_TORN = Buffer.from(
  'KLUv/SDr/QQAYgohH2BJqwMUXWwiXLu724BUfgqnhiCFMP/f32YqK4JcAieGGGN8gjUZFAhAUqiEeD7tYermqKnCrufdHpTAXFvcY3yYN9E4kjbrbeQKjKM7sIlFlxukH7tR8rz2gBH0awsd5jvMa+u5MQQOykE58qtQ3yR5hOWbL0KZVwX00mbErM9vW+jDCQAtwS+G6JlE4zR6MzOkCEXTBFR3ygD2',
  'base64',
).subarray(0, 100)
// 无 zstd 的明文日志（compression: none 的部署）
const PLAIN_LINES = [
  JSON.stringify({ type: 'session', version: 4, id: 'session-plain', createdAt: Date.parse('2026-01-07T08:00:00Z'), cwd: '/tmp/proj-plain' }),
  JSON.stringify({ type: 'assistant/message', seq: 2, time: Date.parse('2026-01-07T08:01:00Z'), data: { usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10 }, message: { source: { model: 'deepseek-v4-pro' } } } }),
].join('\n') + '\n'
// 与帧 A 同一天（2026-01-05）但量更小的明文日志：验证历史合并「同一天取较大值」
const SMALL_SAME_DAY = [
  JSON.stringify({ type: 'session', version: 4, id: 'session-small', createdAt: Date.parse('2026-01-05T09:00:00Z'), cwd: '/tmp/proj-small' }),
  JSON.stringify({ type: 'assistant/message', time: Date.parse('2026-01-05T09:01:00Z'), data: { usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, message: { source: { model: 'retired-model' } } } }),
].join('\n') + '\n'

// 新用例的通用构造器：v4 会话头 / 带 turn+step 的 assistant/message / 明文 JSONL 日志
const usageOf = (input, output, cacheRead = 0, cacheWrite = 0) => ({
  inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite,
  totalTokens: input + output + cacheRead + cacheWrite,
})
const sessionHeader = (id, createdAt, extra = {}) => ({
  type: 'session', version: 4, id, createdAt, cwd: `/tmp/${id}`, isSeeded: false, delegationDepth: 0, ...extra,
})
const assistantMessage = (seq, time, usage, model = 'deepseek-flash', turn = 1, step = 1) => ({
  type: 'assistant/message', seq, time,
  data: { turn, step, usage, message: { source: { kind: 'model', provider: 'deepseek-official', model } } },
})
const plainLog = (events) => Buffer.from(events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8')

const sessionsRoot = path.join(tmp, 'sessions')
const HISTORY_DOC = 'agent_usage_dsh_test-native'
const writeLog = (relDir, name, chunks) => {
  const dir = path.join(sessionsRoot, relDir)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), Buffer.concat(chunks))
}
// 只删会话日志（保留落库历史）
const rmLogs = () => fs.rmSync(sessionsRoot, { recursive: true, force: true })
// 会话日志 + DSH 落库历史一起清空：历史会被合并进统计，分区用例需要干净环境
const rmSessions = () => { rmLogs(); savedDocs.delete(HISTORY_DOC) }

// ==================== 1. 空档 ====================
console.log('1. 空档')
rmSessions()
eq(dshUsage.getDshSessionsRoot(), sessionsRoot, 'sessions 根目录 = <DSH_HOME>/sessions')
eq(dshUsage.listSessionLogs(), [], '无 sessions 目录时无日志')
let result = dshUsage.readDshUsage(true)
eq(result.summary, { totalTokens: 0, inputTokens: 0, outputTokens: 0, messageCount: 0, sessionCount: 0 }, '空档 summary 全 0')
eq(result.contributions.length, 365, '空档仍补满 365 天（与 Pi 统计页一致）')
eq(result.modelStats, [], '空档无模型分布')

// ==================== 2. 多帧解析 + 按天/按模型聚合 ====================
console.log('2. 多帧解析与聚合')
writeLog(path.join('proj-a', 'session-aaa'), 'session.v4.jsonl.zstd', [FRAME_A, FRAME_B])
result = dshUsage.readDshUsage(true)
eq(result.summary.messageCount, 2, '两条 assistant/message 被统计')
eq(result.summary.sessionCount, 1, '一个会话')
eq(result.summary.totalTokens, 1080, '总 tokens = 1070 + 10')
eq(result.summary.inputTokens, 1057, '输入（含缓存）= 总 - 输出')
eq(result.summary.outputTokens, 23, '输出 tokens')

const dayA = result.contributions.find((d) => d.date === '2026-01-05')
ok(!!dayA, 'fixture 日期 2026-01-05 落在 365 天窗口内（否则需重新生成 fixture）')
eq(dayA.tokens, 1070, '单日 tokens = 输入(含缓存 1050) + 输出(20)')
eq(dayA.inputTokens, 1050, '单日 inputTokens 含缓存（日期筛选直接取该值）')
eq(dayA.outputTokens, 20, '单日 outputTokens')
eq(dayA.models['deepseek-flash'], { inputTokens: 100, outputTokens: 20, cacheReadTokens: 900, cacheCreationTokens: 50 }, '模型维度存未缓存输入 + 缓存明细')
const dayB = result.contributions.find((d) => d.date === '2026-01-06')
eq(dayB.tokens, 10, '追加帧落到次日')
eq(dayB.models['glm-5.3-flash'], { inputTokens: 7, outputTokens: 3, cacheReadTokens: 0, cacheCreationTokens: 0 }, '模型名只取 model 不带 provider 前缀')

eq(result.modelStats.length, 2, '两个模型')
eq(result.modelStats[0].name, 'deepseek-flash', '模型按 tokens 降序')
eq(result.modelStats[0].tokens, 1070, '模型 tokens = 未缓存输入 + 输出 + 缓存读 + 缓存写')
eq(result.modelStats[0].inputTokens, 1050, '模型输入含缓存')
eq(dayA.inputTokens + dayA.outputTokens, dayA.tokens, '单日 输入 + 输出 = 总量')
eq(result.summary.inputTokens + result.summary.outputTokens, result.summary.totalTokens, 'summary 输入 + 输出 = 总量')
ok(!/tool\/result/.test(JSON.stringify(result)), '非 assistant/message 事件（tool/result）被忽略')

// ==================== 3. 世代选择 / 老布局 / 明文 ====================
console.log('3. 世代选择、项目目录老布局、明文日志')
rmSessions()
writeLog(path.join('proj-a', 'session-aaa'), 'session.v4.jsonl.zstd', [FRAME_A, FRAME_B])
writeLog(path.join('proj-a', 'session-aaa'), 'session.v3.jsonl.zstd', [FRAME_B])
result = dshUsage.readDshUsage(true)
eq(result.summary.messageCount, 2, '同目录多世代只取版本最高的 v4（v3 不重复计数）')
eq(dshUsage.listSessionLogs().map((l) => l.version), [4], 'listSessionLogs 只返回选中世代')

rmSessions()
writeLog('proj-legacy', 'session.v4.jsonl.zstd', [FRAME_A])
result = dshUsage.readDshUsage(true)
eq(result.summary.messageCount, 1, '老布局（日志直接放项目目录下）可统计')

rmSessions()
writeLog(path.join('proj-plain', 'session-plain'), 'session.v4.jsonl', [Buffer.from(PLAIN_LINES, 'utf8')])
result = dshUsage.readDshUsage(true)
eq(result.summary.messageCount, 1, '明文 .jsonl 日志可统计')
eq(result.summary.totalTokens, 10, '明文日志 tokens')
eq(result.contributions.find((d) => d.date === '2026-01-07').models, { 'deepseek-v4-pro': { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 } }, '无 provider 时模型名不带前缀')

// ==================== 4. 断尾帧 / 损坏数据 ====================
console.log('4. 断尾帧与损坏数据')
rmSessions()
writeLog(path.join('proj-torn', 'session-torn'), 'session.v4.jsonl.zstd', [FRAME_A, FRAME_B_TORN])
result = dshUsage.readDshUsage(true)
eq(result.summary.messageCount, 1, '断尾帧被跳过，前面的完整帧照常统计')
eq(result.summary.totalTokens, 1070, '断尾帧不计入用量')

rmSessions()
writeLog(path.join('proj-junk', 'session-junk'), 'session.v4.jsonl.zstd', [Buffer.from('not a zstd frame at all', 'utf8')])
result = dshUsage.readDshUsage(true)
eq(result.summary.messageCount, 0, '非法帧头不报错、统计为空')
ok(!savedDocs.has(HISTORY_DOC), '全零结果不落库（避免误清已有历史）')
const scan = dshUsage.scanZstdFrames(Buffer.from('0123456789', 'utf8'))
eq(scan.frames, [], 'scanZstdFrames 对垃圾数据返回空帧表')

// ==================== 5. 缓存 ====================
console.log('5. 缓存')
rmSessions()
writeLog(path.join('proj-a', 'session-aaa'), 'session.v4.jsonl.zstd', [FRAME_A])
const first = dshUsage.readDshUsage()
const second = dshUsage.readDshUsage()
ok(first === second, '签名未变时命中缓存（返回同一对象，未重新解析）')
ok(savedDocs.has('dsh_usage_cache_test-native'), '缓存写入 dsh_usage_cache_<nativeId>')
const forced = dshUsage.readDshUsage(true)
ok(forced !== first, 'force 刷新跳过缓存')

writeLog(path.join('proj-a', 'session-aaa'), 'session.v4.jsonl.zstd', [FRAME_A, FRAME_B])
const afterAppend = dshUsage.readDshUsage()
ok(afterAppend !== first, '追加帧后签名变化，缓存失效')
eq(afterAppend.summary.messageCount, 2, '追加帧后统计到新用量')

// ==================== 6. 单文件读取失败不影响整体 ====================
console.log('6. 坏路径容错')
fs.rmSync(path.join(sessionsRoot, 'proj-a'), { recursive: true, force: true })
writeLog(path.join('proj-plain', 'session-plain'), 'session.v4.jsonl', [Buffer.from(PLAIN_LINES, 'utf8')])
result = dshUsage.readDshUsage(true)
eq(result.summary.messageCount, 1, '删除部分项目后仍能统计剩余会话')

// ==================== 7. 历史落库 / 合并 / 回放 ====================
console.log('7. 历史落库与合并')
rmSessions()
writeLog(path.join('proj-a', 'session-aaa'), 'session.v4.jsonl.zstd', [FRAME_A])
dshUsage.readDshUsage(true)
const histDoc = savedDocs.get(HISTORY_DOC)
ok(!!histDoc, '每日聚合落库到 agent_usage_dsh_<nativeId>')
eq(Object.keys(histDoc.days), ['2026-01-05'], '只落库有量的日期')
eq(histDoc.days['2026-01-05'].tokens, 1070, '落库当天 tokens')
eq(histDoc.days['2026-01-05'].inputTokens, 1050, '落库当天输入（含缓存）')
eq(
  histDoc.days['2026-01-05'].models['deepseek-flash'],
  { inputTokens: 100, outputTokens: 20, cacheReadTokens: 900, cacheCreationTokens: 50 },
  '落库保留模型缓存明细（供「通用」统计页重算）',
)

// 「通用」统计页（readAllAgentUsage）把 DSH 一起合并
const commonUsage = require('../public/preload/services/usage').readAllAgentUsage()
eq(commonUsage.summary.totalTokens, 1070, '通用统计页纳入 DSH 落库数据')
eq(commonUsage.agents.map((a) => a.agent), ['dsh'], '通用统计页 agent 元信息包含 dsh')
eq(commonUsage.modelStats[0].inputTokens, 1050, '通用统计页模型输入含缓存（与 DSH 页口径一致）')

// 按 agent 分组（热力图 tooltip 数据）：day.agentModels 保留各 agent 归属，与合并后的 day.models 并存
const groupedDay = commonUsage.contributions.find((d) => d.date === '2026-01-05')
eq(Object.keys(groupedDay.agentModels), ['dsh'], '每日贡献带 agent 归属')
eq(groupedDay.agentModels.dsh.tokens, 1070, 'agent 分组保留该 agent 当天 tokens')
eq(groupedDay.agentModels.dsh.models['deepseek-flash'].cacheReadTokens, 900, 'agent 分组保留模型缓存明细')

// 再塞一个假 claude 落库文档：多 agent 各自一个分组，模型不串组
savedDocs.set('agent_usage_claude_test-native', {
  _id: 'agent_usage_claude_test-native',
  agent: 'claude',
  updatedAt: Date.now(),
  days: {
    '2026-01-05': {
      tokens: 500,
      inputTokens: 450,
      outputTokens: 50,
      models: { 'qwen3.8-max': { inputTokens: 400, outputTokens: 50, cacheReadTokens: 50, cacheCreationTokens: 0 } },
    },
  },
})
const groupedUsage = require('../public/preload/services/usage').readAllAgentUsage()
const bothDay = groupedUsage.contributions.find((d) => d.date === '2026-01-05')
eq(Object.keys(bothDay.agentModels).sort(), ['claude', 'dsh'], '多 agent 各自一个分组')
eq(Object.keys(bothDay.agentModels.claude.models), ['qwen3.8-max'], 'claude 分组只含自己的模型')
eq(Object.keys(bothDay.agentModels.dsh.models), ['deepseek-flash'], 'dsh 分组只含自己的模型')
eq(Object.keys(bothDay.models).sort(), ['deepseek-flash', 'qwen3.8-max'], '合并后的 day.models 仍是并集（模型分布卡片用）')
eq(bothDay.tokens, 1570, '当天总量 = 各 agent 之和')

// 会话日志被清理：回放落库历史，统计不归零
rmLogs()
result = dshUsage.readDshUsage(true)
eq(result.summary.totalTokens, 1070, '日志被清理后回放历史档，统计不归零')
eq(result.summary.messageCount, 0, '回放历史时无实时消息数')
eq(result.modelStats[0].name, 'deepseek-flash', '回放历史时模型分布仍可显示')

// 同一天旧会话被清理、另一个新会话仍在：历史会话保留，新会话增量照常累加
rmLogs()
writeLog(path.join('proj-small', 'session-small'), 'session.v4.jsonl', [Buffer.from(SMALL_SAME_DAY, 'utf8')])
result = dshUsage.readDshUsage(true)
eq(result.summary.totalTokens, 1072, '同一天：被清理会话的历史保留 + 新会话增量累加')
eq(result.modelStats.length, 2, '模型分布合并当天两个会话')
eq(result.modelStats[0].name, 'deepseek-flash', '历史模型名保留（不退化成本次解析的模型）')
eq(result.contributions.find((d) => d.date === '2026-01-05').models['deepseek-flash'].cacheReadTokens, 900, '历史缓存明细保留')
ok(!!result.contributions.find((d) => d.date === '2026-01-05').models['retired-model'], '新会话的模型不被历史整天覆盖')

// 落库写回的是合并后的结果：历史档不会被缩水结果清掉，也不会吞掉新会话
eq(savedDocs.get(HISTORY_DOC).days['2026-01-05'].tokens, 1072, '落库写回合并结果，历史不缩水且增量保留')

// ==================== 8. 旧落库带 provider 前缀 → 读历史时剥前缀（同名合并） ====================
console.log('8. 旧前缀历史迁移')
rmLogs()
savedDocs.set(HISTORY_DOC, {
  _id: HISTORY_DOC,
  days: {
    '2026-02-01': {
      tokens: 2000, inputTokens: 1900, outputTokens: 100,
      models: {
        'deepseek-official/deepseek-flash': { inputTokens: 100, outputTokens: 60, cacheReadTokens: 800, cacheCreationTokens: 0 },
        'newapi/deepseek-flash': { inputTokens: 30, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0 },
      },
    },
  },
  updatedAt: Date.now(),
})
result = dshUsage.readDshUsage(true)
const migratedDay = result.contributions.find((d) => d.date === '2026-02-01')
eq(migratedDay.tokens, 2000, '旧前缀历史回放 tokens')
eq(Object.keys(migratedDay.models), ['deepseek-flash'], '历史 models 键剥前缀合并为 deepseek-flash')
eq(migratedDay.models['deepseek-flash'].inputTokens, 130, '同名模型用量合并（input=130）')
eq(migratedDay.models['deepseek-flash'].outputTokens, 100, '同名模型用量合并（output=100）')
eq(result.modelStats[0].name, 'deepseek-flash', '回放时模型分布无前缀')

// ==================== 9. 分叉会话：跳过继承前缀 ====================
console.log('9. 分叉会话继承前缀不重复计入')
rmSessions()
{
  const t0 = Date.parse('2026-01-08T10:00:00Z')
  const inherited = assistantMessage(2, t0 + 1000, usageOf(900, 100), 'parent-model')
  writeLog(path.join('proj-fork', 'session-parent'), 'session.v4.jsonl', [plainLog([
    sessionHeader('session-parent', t0),
    inherited,
  ])])
  writeLog(path.join('proj-fork', 'session-child'), 'session.v4.jsonl', [plainLog([
    sessionHeader('session-child', t0 + 2000, { isSeeded: true, origin: 'side', parentSession: 'session-parent' }),
    inherited,
    { type: 'session/end-seed', seq: 3, time: t0 + 2000, data: { inherited: true } },
    assistantMessage(4, t0 + 3000, usageOf(180, 20), 'child-model', 2, 1),
  ])])
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 1200, '子会话继承的父会话 1000 不重复计数，只计自身新增 200')
  eq(result.summary.messageCount, 2, '父会话消息 1 + 子会话新增消息 1，继承前缀不重复')
  eq(result.summary.sessionCount, 2, '父、子会话各计一个')
  eq(result.modelStats.map((m) => [m.name, m.tokens]), [['parent-model', 1000], ['child-model', 200]], '继承前缀的模型归属也不重复计入')
}

// ==================== 10. 失败/重试尝试与槽位替换 ====================
console.log('10. assistant/attempt 用量与替换语义')
{
  const t = Date.parse('2026-01-09T10:00:00Z')
  const route = { type: 'request/context', seq: 1, time: t, data: { provider: 'deepseek-official', model: 'route-model' } }

  // 已结束的失败尝试单独计费，随后最终消息另计
  rmSessions()
  writeLog('proj-retry/session-retry', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-retry', t),
    route,
    {
      type: 'assistant/attempt', seq: 2, time: t + 1000,
      data: {
        turn: 1, step: 1,
        stream: [
          { type: 'chunk', time: t + 900, chunk: { type: 'usage', usage: usageOf(500, 0) } },
          { type: 'chunk', time: t + 1000, chunk: { type: 'finish' } },
        ],
      },
    },
    assistantMessage(3, t + 2000, usageOf(600, 50), 'final-model'),
  ])])
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 1150, '失败尝试 500 + 最终消息 650 都计入')
  eq(result.summary.messageCount, 1, 'attempt 不算消息数')
  eq(result.modelStats.map((m) => [m.name, m.tokens]), [['final-model', 650], ['route-model', 500]], 'attempt 的模型取最近的 request/context')

  // 未结束的 attempt 被同 turn/step 的最终消息替换，不能叠加
  rmSessions()
  writeLog('proj-replace/session-replace', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-replace', t),
    route,
    {
      type: 'assistant/attempt', seq: 2, time: t + 1000,
      data: { turn: 1, step: 1, stream: [{ type: 'chunk', time: t + 900, chunk: { type: 'usage', usage: usageOf(700, 0) } }] },
    },
    assistantMessage(3, t + 2000, usageOf(800, 50)),
  ])])
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 850, '同 turn/step 的后续样本替换前一份，不重复累计')
  eq(result.modelStats.map((m) => [m.name, m.tokens]), [['deepseek-flash', 850]], '替换后按最终消息的模型归属')

  // retry-started 关闭槽位：之前未 finish 的 attempt 也作为独立计费样本保留
  rmSessions()
  writeLog('proj-retry-close/session-retry-close', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-retry-close', t),
    route,
    {
      type: 'assistant/attempt', seq: 2, time: t + 1000,
      data: { turn: 1, step: 1, stream: [{ type: 'chunk', time: t + 900, chunk: { type: 'usage', usage: usageOf(300, 0) } }] },
    },
    { type: 'llm/retry-started', seq: 3, time: t + 1100, data: { turn: 1, step: 1 } },
    {
      type: 'assistant/attempt', seq: 4, time: t + 2000,
      data: {
        turn: 1, step: 1,
        stream: [
          { type: 'chunk', time: t + 1900, chunk: { type: 'usage', usage: usageOf(400, 0) } },
          { type: 'chunk', time: t + 2000, chunk: { type: 'finish' } },
        ],
      },
    },
    assistantMessage(5, t + 3000, usageOf(500, 0), 'final-model'),
  ])])
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 1200, 'retry-started 前 300 + 重试 400 + 最终 500 都独立计入')
}

// ==================== 11. 压缩摘要用量 ====================
console.log('11. compaction/summary 计费请求')
rmSessions()
{
  const t = Date.parse('2026-01-10T10:00:00Z')
  writeLog('proj-compact/session-compact', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-compact', t),
    {
      type: 'compaction/summary', seq: 2, time: t + 1000,
      data: { provider: 'deepseek-official', model: 'summary-model', usage: usageOf(300, 100) },
    },
  ])])
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 400, '压缩摘要用量计入总量')
  eq(result.summary.messageCount, 0, '摘要不冒充对话消息')
  eq(result.modelStats.map((m) => [m.name, m.tokens]), [['summary-model', 400]], '摘要按自身 provider/model 归属')
}

// ==================== 12. 真实带 / 的模型名不被历史回放裁剪 ====================
console.log('12. 模型名带斜杠的历史回放')
rmSessions()
{
  const t = Date.parse('2026-01-11T10:00:00Z')
  writeLog('proj-slash/session-slash', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-slash', t),
    assistantMessage(2, t + 1000, usageOf(100, 20), 'meta-llama/Llama-4'),
  ])])
  result = dshUsage.readDshUsage(true)
  eq(result.modelStats.map((m) => [m.name, m.tokens]), [['meta-llama/Llama-4', 120]], '实时解析保留完整模型名')
  const slashDoc = savedDocs.get(HISTORY_DOC)
  eq(slashDoc.modelKeyVersion, 2, '新历史档带模型键版本标记')
  ok(!!slashDoc.sessionDays['session-slash'], '新历史档按会话保存明细')
  rmLogs()
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 120, '日志清理后回放历史')
  eq(result.modelStats.map((m) => [m.name, m.tokens]), [['meta-llama/Llama-4', 120]], '历史回放不把真实模型名当旧 provider 前缀')
}

// ==================== 13. 旧历史迁移后同一天继续累加新会话 ====================
console.log('13. 旧历史迁移后新增会话增量')
rmLogs()
const LEGACY_T = Date.parse('2026-02-01T11:00:00Z')
savedDocs.set(HISTORY_DOC, {
  _id: HISTORY_DOC,
  days: {
    '2026-02-01': {
      tokens: 2000, inputTokens: 1900, outputTokens: 100,
      models: { 'deepseek-official/deepseek-flash': { inputTokens: 100, outputTokens: 60, cacheReadTokens: 800, cacheCreationTokens: 0 } },
    },
  },
  // 旧档保存时间早于下面新会话的事件时间：新会话不应被当成旧档已计入的用量扣掉
  updatedAt: LEGACY_T,
})
result = dshUsage.readDshUsage(true)
eq(result.summary.totalTokens, 2000, '旧历史回放（无日志时只读回放）')
{
  const t = Date.parse('2026-02-01T12:00:00Z')
  writeLog('proj-after-legacy/session-after-legacy', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-after-legacy', t),
    assistantMessage(2, t + 1000, usageOf(10, 5), 'new-model'),
  ])])
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 2015, '迁移后同一天新增会话的 15 不丢')
  ok(!!result.contributions.find((d) => d.date === '2026-02-01')?.models['new-model'], '新增会话模型并入当天模型分布')
}

// ==================== 14. 快速历史路径不能在没有日志时迁移旧档 ====================
console.log('14. 快速历史路径只读，不与全量重算叠加')
rmSessions()
{
  const t = Date.parse('2026-02-02T12:00:00Z')
  savedDocs.set(HISTORY_DOC, {
    _id: HISTORY_DOC,
    days: {
      '2026-02-02': {
        tokens: 1000, inputTokens: 900, outputTokens: 100,
        models: { 'deepseek-flash': { inputTokens: 100, outputTokens: 100, cacheReadTokens: 800, cacheCreationTokens: 0 } },
      },
    },
    updatedAt: t - 60000,
  })
  const quick = dshUsage.readDshUsageFromHistory()
  eq(quick.summary.totalTokens, 1000, '快速历史路径回放旧档')
  ok(!savedDocs.get(HISTORY_DOC).sessionDays, '快速历史路径不把旧档迁移成 sessionDays')
  writeLog('proj-quick/session-quick', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-quick', t),
    assistantMessage(2, t + 1000, usageOf(80, 20), 'deepseek-flash'),
  ])])
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 1100, '快速路径之后全量重算：历史 1000 + 新会话 100，不翻倍')
  ok(!!savedDocs.get(HISTORY_DOC).sessionDays['session-quick'], '全量重算后历史档按会话保存')
}

// ==================== 15. 旧版 fork 重复计数的旧档迁移后不再保留多计 ====================
console.log('15. 旧版 fork 重复计数的历史迁移')
rmSessions()
{
  const t = Date.parse('2026-02-03T10:00:00Z')
  const m1 = assistantMessage(2, t + 1000, usageOf(80, 20), 'deepseek-flash', 1, 1) // 100
  const m2 = assistantMessage(3, t + 2000, usageOf(160, 40), 'deepseek-flash', 1, 2) // 200
  const own = assistantMessage(4, t + 3000, usageOf(40, 10), 'deepseek-flash', 2, 1) // 50
  // parent 300；child 继承 300 + 自己 50 = 350；grandchild 继承 parent+child = 350
  // 旧版把三份都算上 = 1000；新版按继承切点去重后 = 350
  writeLog('proj-fork-old/session-parent', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-parent', t), m1, m2,
  ])])
  writeLog('proj-fork-old/session-child', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-child', t + 500, { isSeeded: true }),
    m1, m2,
    { type: 'session/end-seed', seq: 5, time: t + 2500, data: { inherited: true } },
    own,
  ])])
  writeLog('proj-fork-old/session-grandchild', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-grandchild', t + 600, { isSeeded: true }),
    m1, m2, own,
    { type: 'session/end-seed', seq: 5, time: t + 3500, data: { inherited: true } },
  ])])
  savedDocs.set(HISTORY_DOC, {
    _id: HISTORY_DOC,
    days: {
      '2026-02-03': {
        tokens: 1000, inputTokens: 900, outputTokens: 100,
        models: { 'deepseek-flash': { inputTokens: 280, outputTokens: 70, cacheReadTokens: 650, cacheCreationTokens: 0 } },
      },
    },
    updatedAt: t + 10000,
  })
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 350, '旧档里 fork 重复的 650 被扣掉，只保留真实 350')
  eq(result.summary.messageCount, 3, '三条真实 assistant/message')
  eq(result.summary.sessionCount, 2, '整份继承的 grandchild 不虚增会话数')
  ok(!savedDocs.get(HISTORY_DOC).sessionDays['__legacy__'], '没有把旧版多计当成 __legacy__ 历史')
}

// ==================== 16. 已按 e6e3239 错误迁移的 sessionDays 再修正 ====================
console.log('16. 修复 e6e3239 留下的膨胀 __legacy__')
rmSessions()
{
  const t = Date.parse('2026-02-04T10:00:00Z')
  const m1 = assistantMessage(2, t + 1000, usageOf(80, 20), 'deepseek-flash', 1, 1) // 100
  const m2 = assistantMessage(3, t + 2000, usageOf(160, 40), 'deepseek-flash', 1, 2) // 200
  const own = assistantMessage(4, t +3000, usageOf(40, 10), 'deepseek-flash', 2, 1) // 50
  writeLog('proj-repair/session-parent', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-parent', t), m1, m2,
  ])])
  writeLog('proj-repair/session-child', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-child', t + 500, { isSeeded: true }),
    m1, m2,
    { type: 'session/end-seed', seq: 5, time: t + 2500, data: { inherited: true } },
    own,
  ])])
  // 先按当前逻辑生成正确的 sessionDays（350），再篡改成 e6e3239 迁移后的样子：
  // 旧版口径当日 650 - 新口径 350 = 300，且没有 historyVersion
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 350, '修复前正确值为 350')
  const flawed = JSON.parse(JSON.stringify(savedDocs.get(HISTORY_DOC)))
  flawed.sessionDays.__legacy__ = {
    '2026-02-04': {
      tokens: 300, inputTokens: 240, outputTokens: 60,
      models: { 'deepseek-flash': { inputTokens: 240, outputTokens: 60, cacheReadTokens: 0, cacheCreationTokens: 0 } },
    },
  }
  flawed.days['2026-02-04'].tokens = 650
  flawed.days['2026-02-04'].outputTokens = 130
  flawed.days['2026-02-04'].inputTokens = 520
  flawed.days['2026-02-04'].models['deepseek-flash'] = { inputTokens: 520, outputTokens: 130, cacheReadTokens: 0, cacheCreationTokens: 0 }
  flawed.updatedAt = t + 5000
  delete flawed.historyVersion
  delete flawed.legacyUpdatedAt
  savedDocs.set(HISTORY_DOC, flawed)
  result = dshUsage.readDshUsage(true)
  eq(result.summary.totalTokens, 350, '膨胀的 __legacy__ 300 被修正掉，总量回到 350')
  ok(!savedDocs.get(HISTORY_DOC).sessionDays['__legacy__'], '修复后删除空的 __legacy__')
}

// ==================== 17. 旧缓存版本失效 ====================
console.log('17. 旧缓存版本失效')
rmSessions()
{
  const t = Date.parse('2026-02-05T10:00:00Z')
  writeLog('proj-cache/session-cache', 'session.v4.jsonl', [plainLog([
    sessionHeader('session-cache', t),
    assistantMessage(2, t + 1000, usageOf(30, 20), 'deepseek-flash'),
  ])])
  dshUsage.readDshUsage(true)
  const cacheId = 'dsh_usage_cache_test-native'
  const cached = savedDocs.get(cacheId)
  ok(!!cached && cached.version === 2, '新缓存带版本号')
  savedDocs.set(cacheId, { ...cached, version: undefined, stats: { ...cached.stats, summary: { totalTokens: 999999 } } })
  result = dshUsage.readDshUsage()
  eq(result.summary.totalTokens, 50, '无版本号的旧缓存被忽略并重新统计')
}

console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
fs.rmSync(tmp, { recursive: true, force: true })
process.exit(failed ? 1 : 0)
