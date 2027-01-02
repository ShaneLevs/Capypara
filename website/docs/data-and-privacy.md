---
title: 数据与隐私
---

# 数据与隐私

Capypara 是一个本地工具。配置、凭据和统计都留在你的机器上，不会上传到 Capypara 服务器。

## 数据目录

本地专属数据在 `~/.capypara/`（Windows 为 `%USERPROFILE%\.capypara`）：

| 路径 | 内容 |
|---|---|
| `db/` | 桌面版全部文档；uTools 版的本地专属数据（统计、订阅凭证、偏好、网关配置等），一文档一文件 |
| `crypto.key` | 本机加密密钥 |
| `logs/` | 运行日志，排查问题先看这里 |
| `client.json` | 桌面版客户端偏好 |

目录权限为仅本人可访问。uTools 版与桌面版共用 `~/.capypara/` 里的本地专属数据。uTools 版的可移植配置（供应商与模型主数据、通用 MCP 主档、Claude 配置方案、分组顺序、自定义字段名）直接保存在 uTools 数据库，由 uTools 账号同步；桌面版不参与 uTools 同步。

卸载应用不会自动删除这个目录。彻底清除时手动删掉；删除前先备份 `db/`。

## API Key 怎么保存

- 通用配置里的供应商 Key、Claude Code 配置的 Key、订阅凭证，都加密后写入本地库。
- 加密密钥在本机单独生成，文件权限 0600（仅本人可读写），不进入跨设备同步。
- 明文 Key 只在两种时候离开磁盘：写进 agent 自己的配置文件（部分 CLI 要求明文），或导出配置字符串。

::: warning 导出字符串是明文
「导出」生成的字符串包含明文 API Key，用于在设备之间搬运配置。不要分享、不要上传、不要贴进任何在线服务。导入完成后删除这段文本。
:::

**下发到 agent 后的 Key** 由各 CLI 自己管理。部分应用（Codex、Kimi、MiniMax、Hermes、Qoder、ZCode、Grok、Cline）要求配置文件里是明文。Capypara 写入时会把文件权限设为仅本人可读，但这份副本不受 Capypara 的加密保护。

## 订阅用量会读什么

只有你启用订阅用量并添加订阅后，才会读取登录态或使用你粘贴的凭据。两类发行版读取登录态的方式不同。

### 桌面版：本机浏览器 Cookie

Cookie 型订阅会扫描本机浏览器的 Cookie 数据库，找到该订阅站点的会话 Cookie 后解密（目前自动扫描的是 Open Design 与 StepFun）：

- **Chromium 系**：Chrome、Edge、Brave、Chromium、Vivaldi、Arc、ego lite、Quark、QQ 浏览器等。不在内置清单里的 Chromium 系浏览器会被自动发现。
- **Firefox**：读取 profile 里的 Cookie 库。
- **Safari**：读取 macOS 的 Cookie 文件。

macOS 上解密需要系统钥匙串里的 Safe Storage 密钥，第一次会弹出授权框。不点允许，读取就会中止。

只按订阅站点声明的主机名和 Cookie 名称查询，只解密命中的 Cookie，不读取其他网站的任何 Cookie。Alibaba Cloud 百炼 Token Plan 的控制台 Cookie 包含多个名称、且个人版来自另一台额度主机，所以不自动扫描，由你在编辑弹窗里手动粘贴完整 Cookie 头。

### 桌面版：浏览器 localStorage 与 Cline

有些站点的登录态不在 Cookie 里，而在浏览器 localStorage 中：DeepSeek 的平台登录态（`platform.deepseek.com` 的 `userToken`）和 Wylon 的控制台登录态（`dashboard.wylon.cn` 的 `neo-dashboard-auth-session`）。读取需要解析 Chromium 的 LevelDB 文件，同样只按站点声明的 origin 和键名查找，不读取其他键。

桌面版还可直接读取本机 Cline 客户端的登录态。

### uTools 版：插件登录窗口

uTools 版不会读取系统浏览器，不会访问系统钥匙串，也不扫描其它浏览器或 Electron 应用目录。它使用 uTools 提供的 uBrowser 打开插件自己的登录窗口：

- 点击「通过窗口登录」后，插件打开对应服务的登录页，你在窗口里完成登录。
- 回到插件点「读取登录态」，插件只按该站点声明的 Cookie 名称或 localStorage 键读取会话，并加密保存在本机。
- 登录窗口的会话按插件隔离并持久化，登录一次后后续读取仍可用。
- 未打开登录窗口时不会自动回退到系统浏览器。
- Alibaba（需整条控制台 Cookie）和 Cline（本机客户端登录态）在 uTools 版仍为手动填写；API Key 型服务继续手动粘贴。

### API Key

OpenCode Go、Command Code、OpenKodo 与其它 API Key 型服务只使用你粘贴的 API Key，不读浏览器，也不读这些 CLI 自己的配置文件。

### 会发往哪里

凭证只发送到对应服务的官方域名：

| 服务 | 域名 |
|---|---|
| Open Design | `open-design.ai`、`amr-api.open-design.ai` |
| OpenCode Go | `opencode.ai` |
| Command Code | `api.commandcode.ai` |
| DeepSeek | `api.deepseek.com`、`platform.deepseek.com` |
| Cline | `api.cline.bot` |
| Kimi | `api.kimi.com`、`www.kimi.com` |
| Z.ai / GLM / GLM Team | `api.z.ai`、`open.bigmodel.cn` |
| MiniMax | `api.minimax.io`、`api.minimaxi.com` |
| Ollama Cloud | `ollama.com` |
| Volcengine（火山方舟） | `open.volcengineapi.com` |
| StepFun | `platform.stepfun.com` |
| Alibaba Cloud 百炼 Token Plan | `bailian.console.aliyun.com`、`bailian-cs.console.aliyun.com`、`modelstudio.console.alibabacloud.com`、`bailian-singapore-cs.alibabacloud.com` |
| Wylon | `dashboard.wylon.cn` |
| OpenKodo | `api.openkodo.ai` |
| 第三方 API | 你填写的余额端点 |

打开登录窗口时，uBrowser 也会访问对应服务的登录页（同上表域名）。凭证不会发送到 Capypara 的服务器，也不会提供给任何模型供应商。通用配置的自动关联只记录供应商名称，每次刷新实时读取那里的 Key，不复制凭证。

## 怎么关闭

- **关闭功能**：设置 → 外观与通用 → 订阅用量。关闭后不再读取登录态，也不再调用用量接口。
- **关闭自动刷新**：设置 → 同步与数据 → 网络访问。关闭后进入订阅页、切回页签或展开托盘面板不再自动请求订阅接口；仍可手动刷新。
- **删除单条订阅**：通用配置 → 订阅，删除时已保存的凭证一并清除。
- **删掉全部**：删除 `~/.capypara/db/` 里对应文件，或直接删除整个数据目录（会丢失所有配置和统计）。

## 跨设备同步

uTools 版的可移植配置直接保存在 uTools 数据库，由 uTools 账号的数据同步在设备间同步；插件不再自行定时读写同步库。同步出去的是脱敏镜像，敏感值由宿主 `sync_key` 加密：

- 供应商的 API Key。
- MCP 的 `env` 与 `headers`。
- 供应商与模型的请求头。
- Claude 配置里的 Key 和额外字段。

从云端拉回时，如果对方的值是空的，不会覆盖本机已有的凭证。

同步的范围只有「可移植」的配置：供应商与模型清单、通用 MCP 主档、Claude 配置方案、分组顺序、自定义字段名。统计、网关配置、订阅、Skill 分类、外观、语言、Agent 显隐都只留本机。

桌面版不参与 uTools 同步。

## 网络请求

Capypara 的联网分三类：

1. **模型目录**：默认每天最多检查一次 `models.dev`（`/catalog.json`、`/labs`、`/logos/*.svg`）。请求只带固定 User-Agent，不发送账号、密钥或本机数据。可在「设置 → 同步与数据 → 网络访问」关闭自动更新，仍可手动拉取。
2. **订阅用量**：仅在你启用订阅用量并添加订阅后，访问上表对应服务的官方域名，只发送该服务的会话 Cookie 或 API Key。自动刷新可在同一处关闭。
3. **主动操作**：

| 场景 | 目标 |
|---|---|
| 检查桌面版更新 | GitHub Release |
| 从 SkillHub / 魔搭安装 Skill | 对应站点的下载接口 |
| 从 skills.sh 安装 | 官方 CLI，由它自己下载 |
| 测试供应商连接、拉取模型列表 | 你填写的 Base URL |
| MCP 工具发现 | 你配置的 MCP 服务器 |
| 打开登录窗口 | 对应服务的登录页 |

出站请求会校验目标地址，拒绝指向云元数据、链路本地和保留地址的连接。你填写的模型服务如果在本机或内网，这类请求会正常放行。

## 相关阅读

- [使用统计与订阅](./usage)
- [通用配置](./common-config)
- [安装](./install)
