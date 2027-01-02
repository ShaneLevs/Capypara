// 网关透传流式 usage 旁路扫描：node tests/smoke-autoroute-scan-usage-test.cjs
// 覆盖「上游 OpenAI Responses / Chat 返回的 input/prompt 总数已含缓存」与
// 「响应里同时出现 Anthropic 风格 cache_read_input_tokens」的混合情况，
// 以及 Anthropic Messages 的 input_tokens 不含缓存的原始口径。
const { scanUsageFromText, normalizeUsage } = require('../public/preload/services/autoroute-convert/canonical')

let passed = 0
let failed = 0
const ok = (cond, name) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.error(`  ✗ ${name}`) }
}
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), `${name}（got=${JSON.stringify(a)} want=${JSON.stringify(b)}）`)

console.log('1. OpenAI Responses：input_tokens 已含缓存 + 混合 cache_read_input_tokens')
{
  const text = 'data: {"type":"response.completed","response":{"usage":{"input_tokens":116040,"output_tokens":1768,"cache_read_input_tokens":99328,"input_tokens_details":{"cached_tokens":99328}}}}'
  const u = scanUsageFromText(text, 'openai-responses')
  eq(u.inputTokens, 16712, '未缓存输入 = 116040 - 99328，不把 cacheRead 再加一次')
  eq(u.cacheReadTokens, 99328, '缓存读单列')
  eq(u.outputTokens, 1768, '输出')
  eq(u.inputTokens + u.cacheReadTokens, 116040, '含缓存输入 = 上游 input_tokens')
}

console.log('2. OpenAI Chat / DeepSeek：prompt_tokens 已含 prompt_cache_hit_tokens')
{
  const text = 'data: {"choices":[],"usage":{"prompt_tokens":130,"completion_tokens":20,"prompt_cache_hit_tokens":30}}'
  const u = scanUsageFromText(text, 'openai-completions')
  eq(u.inputTokens, 100, '未缓存输入 100')
  eq(u.cacheReadTokens, 30, '缓存读 30')
  eq(u.outputTokens, 20, '输出 20')
}

console.log('3. Anthropic Messages：input_tokens 不含缓存，不能扣减')
{
  const text = 'data: {"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":30,"cache_creation_input_tokens":10}}}'
  const u = scanUsageFromText(text, 'anthropic-messages')
  eq(u.inputTokens, 100, '未缓存输入保持 100')
  eq(u.cacheReadTokens, 30, '缓存读 30')
  eq(u.cacheWriteTokens, 10, '缓存写 10')
}

console.log('4. 不传 protocol 时保留旧的字段启发式（兼容既有调用）')
{
  const text = 'data: {"type":"response.completed","response":{"usage":{"input_tokens":130,"output_tokens":20,"input_tokens_details":{"cached_tokens":30}}}}'
  const u = scanUsageFromText(text)
  eq(u.inputTokens, 100, '仅 details.cached_tokens 时扣减缓存')
  eq(u.cacheReadTokens, 30, '缓存读 30')
}

console.log('5. 跨协议转换的 normalizeUsage 同样按目标协议判定缓存口径')
{
  const u = normalizeUsage({
    input_tokens: 116040,
    output_tokens: 1768,
    cache_read_input_tokens: 99328,
    input_tokens_details: { cached_tokens: 99328 },
  }, 'openai-responses')
  eq(u.inputTokens, 16712, 'Responses 混合字段：未缓存输入 = 总数 - 缓存读')
  eq(u.cacheReadTokens, 99328, '缓存读单列')
  const ant = normalizeUsage({
    input_tokens: 100,
    cache_read_input_tokens: 30,
    cache_creation_input_tokens: 10,
  }, 'anthropic-messages')
  eq(ant.inputTokens, 100, 'Anthropic：input_tokens 不含缓存，不扣减')
  eq(ant.cacheReadTokens, 30, 'Anthropic 缓存读 30')
  eq(ant.cacheWriteTokens, 10, 'Anthropic 缓存写 10')
}

console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
process.exit(failed ? 1 : 0)
