---
title: Data and privacy
---

# Data and privacy

Capypara is a local tool. Configs, credentials and usage stay on your machine and are never uploaded to a Capypara server.

## Data directory

Local-only data lives in `~/.capypara/` (`%USERPROFILE%\.capypara` on Windows):

| Path | Contents |
|---|---|
| `db/` | All desktop documents; uTools local-only data (usage, subscription credentials, preferences, gateway config, etc.), one file per document |
| `crypto.key` | This machine's encryption key |
| `logs/` | Runtime logs; check here first when something breaks |
| `client.json` | Desktop client preferences |

The directory is readable only by you. The uTools and desktop builds share the local-only data in `~/.capypara/`. Portable configuration in the uTools build (provider and model inventory, shared MCP master list, Claude config sets, group order, custom field names) is stored directly in the uTools database and synced by your uTools account; the desktop build does not take part in uTools sync.

Uninstalling does not remove it. Delete it by hand for a clean slate, and back up `db/` first.

## How API keys are stored

- Provider keys, Claude Code config keys and subscription credentials are encrypted before landing in the local store.
- The encryption key is generated per machine, stored with 0600 permissions, and excluded from cross-device sync.
- Plaintext keys leave the disk in exactly two situations: written into an agent's own config (some CLIs require plaintext), or in an exported config string.

::: warning Export strings are plaintext
The string produced by Export contains plaintext API keys so it can carry configs between machines. Do not share it, upload it, or paste it into any online service. Delete it once imported.
:::

**Keys written into agent configs** are managed by each CLI from then on. Several apps require plaintext in the file — Codex, Kimi, MiniMax, Hermes, Qoder, ZCode, Grok and Cline. Capypara sets those files to owner-only permissions, but that copy does not get Capypara's encryption.

## What subscription quota reads

A session is read or a pasted credential is used only after you enable the feature and add a subscription. The two builds obtain sessions differently.

### Desktop: local browser cookies

Cookie-based subscriptions scan local browser cookie databases for that site's session cookie, then decrypt it (Open Design and StepFun are auto-scanned today):

- **Chromium-based**: Chrome, Edge, Brave, Chromium, Vivaldi, Arc, ego lite, Quark, QQ Browser and others. Chromium browsers outside the built-in list are discovered automatically.
- **Firefox**: read from the profile's cookie store.
- **Safari**: reads the macOS cookie file.

On macOS, decryption needs the Safe Storage key from the system Keychain and prompts on first use. Deny it and the read stops.

Only the hosts and cookie names the service declares are queried; only the matching cookies are decrypted. No other site's cookies are read. Alibaba Cloud Bailian Token Plan is not auto-scanned: its console cookie carries several names and personal plans read quota from a different host, so you paste the complete Cookie header in the edit dialog yourself.

### Desktop: browser localStorage and Cline

Some services keep their session in browser localStorage rather than a cookie: DeepSeek's platform session (`userToken` on `platform.deepseek.com`) and Wylon's console session (`neo-dashboard-auth-session` on `dashboard.wylon.cn`). Reading them parses Chromium's LevelDB files and, as with cookies, only looks up the origin and key each service declares — no other keys are read.

The desktop build can also read the saved session of the local Cline client.

### uTools: plugin login window

The uTools build never reads system browsers, never touches the system keychain, and does not scan other browser or Electron app directories. It uses uTools' own uBrowser to open a login window for the plugin:

- Clicking "Sign in via window" opens the service's sign-in page in that window; you sign in there.
- Back in the plugin, "Read session" reads only the cookie names or localStorage keys declared for that site and stores the session encrypted on this machine.
- uBrowser sessions are isolated per plugin and persist, so you only need to sign in once.
- Without an open login window it does not silently fall back to system browsers.
- Alibaba (needs the full console cookie) and Cline (local client session) remain manual in the uTools build; API-key services keep using a pasted key.

### API keys

OpenCode Go, Command Code, OpenKodo and other API-key services use only the key you paste. Their browser sessions and their CLI config files are never read.

### Where requests go

Credentials are sent only to each service's official domain:

| Service | Domain |
|---|---|
| Open Design | `open-design.ai`, `amr-api.open-design.ai` |
| OpenCode Go | `opencode.ai` |
| Command Code | `api.commandcode.ai` |
| DeepSeek | `api.deepseek.com`, `platform.deepseek.com` |
| Cline | `api.cline.bot` |
| Kimi | `api.kimi.com`, `www.kimi.com` |
| Z.ai / GLM / GLM Team | `api.z.ai`, `open.bigmodel.cn` |
| MiniMax | `api.minimax.io`, `api.minimaxi.com` |
| Ollama Cloud | `ollama.com` |
| Volcengine | `open.volcengineapi.com` |
| StepFun | `platform.stepfun.com` |
| Alibaba Cloud Bailian Token Plan | `bailian.console.aliyun.com`, `bailian-cs.console.aliyun.com`, `modelstudio.console.alibabacloud.com`, `bailian-singapore-cs.alibabacloud.com` |
| Wylon | `dashboard.wylon.cn` |
| OpenKodo | `api.openkodo.ai` |
| Third-party API | The balance endpoint you enter |

Opening a login window also visits the service's sign-in page in uBrowser (same domains as above). Credentials are never sent to Capypara servers or to any model provider. Auto-linked providers record only the provider name and read the current key from Shared config on every refresh; the credential is not copied.

## Turning it off

- **Disable the feature**: Settings → General → Subscription usage. No more session reads and no more quota calls.
- **Turn off auto-refresh**: Settings → Sync & Data → Network access. Opening the subscription page, returning to its tab or expanding the tray panel no longer requests quota APIs automatically; manual refresh still works.
- **Delete one subscription**: Shared config → Subscription; deletion clears the stored credential.
- **Remove everything**: delete the matching files under `~/.capypara/db/`, or the whole data directory (which also drops all configs and usage).

## Cross-device sync

Portable configuration in the uTools build is stored directly in the uTools database and synced across devices by your uTools account; the plugin no longer reads or writes the sync database on a timer. The synced copy is a desensitized mirror whose sensitive values are encrypted with the host `sync_key`:

- Provider API keys.
- MCP `env` and `headers`.
- Provider and model request headers.
- Keys and extra fields inside Claude configs.

When pulling from the cloud, an empty remote value never overwrites a local credential.

Only portable config syncs: the provider and model inventory, the shared MCP master list, Claude config sets, group order and custom field names. Usage, gateway config, subscriptions, skill categories, appearance, language and agent visibility stay local.

The desktop build does not participate in uTools sync.

## Network activity

Capypara's network use falls into three groups:

1. **Model catalog**: checks `models.dev` (`/catalog.json`, `/labs`, `/logos/*.svg`) at most once every 24 hours by default. Requests carry only a fixed User-Agent; no account, key, or local data is sent. Turn off auto-updates under Settings → Sync & Data → Network access; manual fetch remains available.
2. **Subscription quota**: only after you enable subscription usage and add a subscription, contacts the official domains in the table above and sends only that service's session cookie or API key. Auto-refresh can be turned off in the same place.
3. **Actions you take**:

| Action | Target |
|---|---|
| Check for desktop updates | GitHub Releases |
| Install a skill from SkillHub or ModelScope | That site's download endpoint |
| Install from skills.sh | The official CLI, which downloads itself |
| Test a provider or fetch its model list | The base URL you entered |
| Discover MCP tools | The MCP server you configured |
| Open a login window | The service's sign-in page |

Outbound requests validate the target address and reject cloud metadata, link-local and reserved ranges. A model service on your machine or LAN passes normally.

## Read next

- [Usage and subscriptions](./usage)
- [Shared config](./common-config)
- [Install](./install)
