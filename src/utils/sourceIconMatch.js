// 网关「来源」图标匹配：只根据 UA 原文（或旧版统计里已折叠的来源标签）关键词决定挂哪个图标，
// 不参与任何展示文本改写 —— 日志与统计里的来源字符串始终是原始 UA。
// 匹配规则：不区分大小写的子串匹配，且关键词前后不能紧贴字母/数字
// （`pi/0.12.3`、`pi` 命中 Pi，`pinterest` 不会误命中；`deepseek-harness/0.0.1` 命中 `deepseek`）。
// 顺序即优先级：更具体的关键词放前面。
export const SOURCE_ICON_RULES = [
  ["commandcode", ["command-code", "commandcode", "command code"]],
  ["claude", ["claude"]],
  ["opencode", ["opencode"]],
  ["codex", ["codex"]],
  ["dsh", ["deepseek", "dsh"]],
  // omp 必须排在 pi 前面：`oh-my-pi` 里的 `pi` 会被 pi 规则先命中
  ["omp", ["omp", "oh-my-pi"]],
  ["pi", ["pi"]],
  ["kimi", ["kimi"]],
  ["minimax", ["minimax"]],
  ["qoder", ["qoder"]],
  ["zcode", ["zcode"]],
  ["hermes", ["hermes"]],
  ["grok", ["grok"]],
  ["cline", ["cline"]],
  ["mozilla", ["mozilla"]],
];

const isAlnum = (ch) => !!ch && /[a-z0-9]/i.test(ch);

const hasKeyword = (text, keyword) => {
  const k = keyword.toLowerCase();
  let from = 0;
  for (;;) {
    const idx = text.indexOf(k, from);
    if (idx < 0) return false;
    const before = idx > 0 ? text[idx - 1] : "";
    const after = idx + k.length < text.length ? text[idx + k.length] : "";
    if (!isAlnum(before) && !isAlnum(after)) return true;
    from = idx + 1;
  }
};

// 返回命中的图标 id（Agent id 或 `mozilla`）；认不出返回空串
export const matchSourceIcon = (text) => {
  const lower = String(text == null ? "" : text).trim().toLowerCase();
  if (!lower) return "";
  for (const [id, keywords] of SOURCE_ICON_RULES) {
    if (keywords.some((k) => hasKeyword(lower, k))) return id;
  }
  return "";
};
