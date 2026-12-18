# ClaudeBar 后端设计方案速览

> 参考仓库：`reference/third-party/claudebar`（tddworks/ClaudeBar，commit `0c19407`，v0.5.40，2026-12-16）· 只读核实源码、README 与 `docs/`；中文速览，不复制源码。

## 1 · 定位

- macOS 15+ 菜单栏应用（Swift 6.2）；显示 Claude、Codex、Gemini 等 **32 个内置供应商**的剩余配额 / 余额 / 重置倒计时，并支持自定义 JSON 供应商与 `~/.claudebar/extensions/` 脚本扩展（`README.md:13-66`、`AGENTS.md`）。
- 后端不是每家一套 Swift：**一个 `Provider` 生命周期 + 一个 `DataSource` 引擎**，供应商是 `Modules/Providers/Resources/Providers/<id>.json` 里的数据（`docs/architecture/AGENTS` 入口、`docs/architecture/MODULAR_DESIGN.md`）。
- 目标模型是「一个产品（供应商）有多个账号登录，每个账号独立配额、独立刷新」；配额健康与抓取健康分开存储（`docs/architecture/CANONICAL_MODEL.md:465-545`）。

## 2 · 后端结构图

```mermaid
flowchart TD
    D["🗂 供应商定义：32 内置 + 自定义 + 🧩 扩展<br/>Providers/Resources/Providers/&lt;id&gt;.json · ~/.claudebar/..."] --> DC["ProviderCatalog.detect()<br/>→ [ProviderDefinition]"]
    DC --> L["Modules/Providers · Provider 生命周期<br/>开关 · 账号 · 数据源选择 · 降级"]
    L -->|"refresh(account)"| DS["Modules/DataSources · DataSource<br/>CredentialLookup → Fetch → Mapping"]
    DS --> K["🔑 Keychain"]
    DS --> B["🍪 浏览器 cookie / storage"]
    DS --> C["🖥 CLI / PTY / command"]
    DS --> H["🛰 HTTP · JSON-RPC · SQLite · localServer"]
    K --> Q["Modules/Quotas<br/>UsageSnapshot / UsageQuota / UsageError（纯模型）"]
    B --> Q
    C --> Q
    H --> Q
    Q --> M["Modules/Monitoring · QuotaMonitor<br/>唯一状态源：刷新循环 · 状态 · 标签页"]
    M --> A["Sources/App（SwiftUI 只读领域）<br/>+ Modules Storage / Activity / Alerting / LocalAPI"]
```

模块边界（`docs/architecture/MODULAR_DESIGN.md`、`AGENTS.md` 架构表）：`Modules/Quotas` 不依赖别人；`DataSources` 只做凭据 / 抓取 / 解析；`Providers` 是生命周期与账号；`AWSClients` 仅经端口接 AWS；`Storage` 管 `settings.json` 与 Keychain；`Sources/Modules/` 是 Mac App 自己的模块；无 ViewModel 层。

## 3 · 凭据 / 请求 / 解析 / 缓存 / 降级链路

### 3.1 凭据查找（CredentialLookup，按 `firstOf` 顺序先命中先用）

| 方式 | 说明 | 代表 |
|---|---|---|
| `environment` / `jsonFile` / `keychain` / `setting` | 进程环境变量、文件 JSON、系统钥匙串、ClaudeBar 自己的 secret 设置 | 多数 API 供应商 |
| `browserCookies` / `browserStorage` | 浏览器 cookie 库、localStorage；需 mac 全盘访问或钥匙串授权 | Alibaba、Kimi、Mistral / Devin |
| `sqlite` | 只读打开别的应用数据库取 token（禁止写查询） | OpenCode、Cursor |
| `refined` / `firstOf` / `refreshing` | host match、cookie 拆分、多来源顺序、OAuth2 或 CLI 刷新 | Claude、Codex、Grok、Z.ai |

- 凭据定义见 `Modules/DataSources/Sources/CredentialLookup.swift:13-40`；秘密字段永不进 `settings.json` / 日志 / 错误文案（`docs/settings.md:81-95`、`CANONICAL_MODEL.md:509`）。
- 落地存储：`Sources/Modules/Storage/Sources/Internal/ProviderVault.swift:9-50`，Keychain service `com.tddworks.claudebar.credentials`（`KeychainCredentialRepository.swift:18`），键为 `provider.<id>.<name>`；旧 UserDefaults 键经 `SecureCredentialMigration` 验证写入后再删源（`SecureCredentialMigration.swift:10-60`）。
- 多账号：`settings` 里 `scope: account` 即 *Add Account* 表单；新增账号只用自己保存的密钥，不读默认账号的环境变量 / 浏览器 / 本机库（`ProviderVault`、`ProviderDefinition.swift:283-291`、`docs/features/providers/multi-account/README.md`）。

### 3.2 请求（Fetch 枚举，每个 case 一个 worker）

`Modules/DataSources/Sources/Fetch.swift:7-33`：`http`、`httpSteps`、`jsonRpc`、`cli`（PTY 终端）、`command`（管道）、`file`、`localServer`、`cloudWatch`、`directory`、`sqlite`、`script`。

- **HTTP 步骤**：`keep` 从响应存值给下一步，`pattern` 从文本提取，`optional` 失败不终止，`unless` 跳过，`attempts` 1–3 次重试（`docs/architecture/ENGINE_DESIGN.md:149-188`；Command Code、Alibaba、Gemini 使用）。
- **命令 / 终端**：`command` 读管道输出与退出码；`cli` 驱动 TUI 并捕获屏幕（Kimi、Claude、Codex）；`session` 用稳定 UUID 复用会话，避免每次新建（`ENGINE_DESIGN.md:190-245`）。
- **失败词表**：worker 回报 `http.<status>` / `cli.missing|nonzero|failed` 等事实，定义里 `errors` 决定给用户看什么（`DataSourceDefinition.swift:184-242`、`ENGINE_DESIGN.md:247-273`）。

### 3.3 解析（Mapping，闭集）

| case | 用途 | 位置 |
|---|---|---|
| `json` / `text` | 路径 / 文本规则（JSONPath 子集、正则） | `Modules/DataSources/Sources/Mapping.swift:6-16` |
| `script` | QuickJS 沙箱脚本 5s / 256MB、无 I/O；`humanDate()`、精确十进制辅助 | `ENGINE_DESIGN.md:19`、`ScriptMapper.swift` |
| `usage` | 扩展输出格式 `quotas[]` / `costUsage` | `Mapping.swift:13-26` |

- **窗口由供应商声明**：`windowSeconds`、`resetsAt`；长度或重置未知就不显示窗口（`CANONICAL_MODEL.md:512-513`）。
- **`left` 只有两种**：百分比份额或 money；余额没有上限时**绝不编造 100%**（`CANONICAL_MODEL.md:510`、`DeepSeek` 的 `deepseek-balance.js`、`OpenRouter` 的 `openrouter-credits.js`）。
- **本地用量扫描**：`usageHistory` 从 JSONL 文件（Claude / Codex / Mistral / omp）或 SQLite（OpenCode 1→2 双表回退）读 assistant 记录，按 id 去重、30 分钟 session gap；Z.ai 另有供应商侧 `accountUsage` 日/模型序列（`opencode-go.json:40-67`、`UsageLog.swift:123-138`、`docs/features/usage-history/account-usage/README.md`）。

### 3.4 缓存、限流与降级

```mermaid
flowchart TD
    S["fetchUsage()"] --> C{"🗂 cache.ttl 内命中<br/>last snapshot ?"}
    C -->|"是"| R["直接返回，不发请求"]
    C -->|"否"| RL{"🚦 记住的 Retry-After 未到 ?"}
    RL -->|"是"| LT["直接 rateLimited<br/>不降级"]
    RL -->|"否"| K["🔑 查凭据"]
    K --> F{"401/403 且可刷新 ?"}
    F -->|"是"| RF["刷新一次并重试<br/>OAuth2 / CLI"] --> Q
    F -->|"否"| Q["🛰 抓取 → 🧮 解析"]
    Q -->|"成功"| OK["记入记忆"]
    Q -->|"失败"| E["标出 lookup / fetch / mapping"]
    E --> FB["🧯 按 reason.tag 走 fallbackOn<br/>再走 fallback（受 setting · sameLogin 限制）"]
```

- 缓存是内存 `UsageMemory`（`DataSource.swift:92-107, 411-439`）；`cache.ttl` 同时是后台刷新下限。429 的 `Retry-After` 缺失时默认 5 分钟（`Internal/Fetch/Fetchers.swift:60, 100-110`）。
- 降级规则在 `Provider.swift:366-413`：**429 绝不换数据源**；按 `fallbackOn` 的失败标签转交；`fallback` 最多试一次；最终报告「第一个真实失败」，不把转交 / 降级失败盖在原始错误上。
- 失败保留上次快照并把错误单独记录（`Provider.swift:297-301, 410-412`、`Account.swift:68-73, 168-172`）；配额健康 ≠ 抓取的错误状态。
- 后台节奏：请求间隔下限 60s，受各数据源 `backgroundRefreshFloor`（如 Claude 15 分钟）抬高，电池 ×2，屏幕睡眠暂停；可选自适应（配额上升翻倍加速、平坦减半）（`QuotaMonitor.swift:465-487, 532-587`、`AdaptiveCadence.swift`）。
- 单账号同一时刻只允许一个刷新，重叠调用共享同一个 Task（`Provider.swift:319-320`）。

## 4 · 供应商支持矩阵（8 家重点）

图例：✅ 支持 · ◐ 部分 / 仅特定形态 · ❌ 不支持 · 🔑 API key · 🍪 cookie / 浏览器会话 · 🖥 CLI / 本机登录态 · 🔓 OAuth · 🧩 适配器或扩展 · 📦 注册表 · 🗂 缓存 · 🧮 解析 · 🛰 请求 · 🚦 限流退避 · 🧯 降级 · ⚠️ 未公开 / 不稳定接口

| 供应商 | 凭据方式 | 能读到（窗口 / 余额 / 用量） | 关键接口或源码位置 | 状态 |
|---|---|---|---|---|
| **DeepSeek** | 🔑 环境变量 `DEEPSEEK_API_KEY` → 保存的 key | 💰 余额（充值 + 赠送），无窗口 | `GET https://api.deepseek.com/user/balance`；`deepseek.json`、`deepseek-balance.js` | ✅ |
| **GLM · Z.ai** | 🔑 保存 key → Claude Code `settings.json`（host 匹配）→ `ZAI_API_KEY`（可登录 shell）；平台 Z.ai / 智谱 | ⏳ 5h / 周 / 月（有则显示）/ MCP，另有账号级按日、按模型用量 | `GET /api/monitor/usage/quota/limit`；`GET /api/monitor/usage/model-usage`；`zai.json`、`zai-usage.js`、`zai-account-usage.js` | ✅ |
| **Kimi · Moonshot** | 🖥 默认 CLI 交互 `/usage`；或 🍪 浏览器 `kimi-auth` cookie / `KIMI_AUTH_TOKEN`；可选 region | ⏳ 5h + 计划额度（旧套餐周，新套餐月）；API 另有请求次数、套餐名 | CLI PTY 抓屏；`POST /apiv2/kimi.gateway.billing.v1.BillingService/GetUsages`；`kimi.json`、`kimi-cli.js`、`kimi-api.js` | ✅ |
| **OpenRouter** | 🔑 环境变量 `OPENROUTER_API_KEY` → 保存 key；**必须 Management key** | 💰 credits − usage（USD），无窗口 | `GET https://openrouter.ai/api/v1/credits`；`openrouter.json`、`openrouter-credits.js` | ✅（⚠ 普通 key 403） |
| **Qwen · Alibaba** | 🔑 Model Studio API key；或 🍪 控制台 cookie（手填优先，其次浏览器）；地区 intl / cn | ⏳ Coding Plan 5h / 周 / 月，套餐名；无通用 Qwen 用量 | console action `queryCodingPlanInstanceInfoV2`；`alibaba.json`（api→cookie hand-off）、`alibaba-quota.js` | ◐⚠️（仅 Coding Plan；未真实账号验证） |
| **OpenCode Go** | 🔑 `OPENCODE_API_KEY` → OpenCode DB `credential` → `auth.json` → 保存 key；无 key 时 🧩 本机 SQLite 估算 | ⏳ 5h / 周 / 月；本机额度估算；今日 tokens / 花费 | `GET https://opencode.ai/zen/go/v1/usage`；本机 `opencode.db`；`opencode-go.json`、`opencode-api.js`、`opencode-local.js` | ✅ |
| **Command Code** | 🔑 `COMMAND_CODE_API_KEY` / `COMMANDCODE_API_KEY` → `~/.commandcode/auth.json` → 保存 key | ⏳ 5h / 周 + 💰 credits 余额；可选订阅周期与用量 | `/alpha/whoami` → `/alpha/billing/credits` → `/subscriptions` → `/usage/summary`；`commandcode.json`、`commandcode-credits.js` | ✅ |
| **Ollama** | — | ❌ 无直连供应商；omp 文档称其“no standalone quota usage API” | 仅作为 omp 的上游 id、价格表模型名与 `localEndpoint` 判定出现；无 `docs/providers/ollama/` | ❌ |

补充：其余内置 24 家同样是 JSON 定义，走同一引擎；形态覆盖 🔓 OAuth（Claude、Codex、Grok）、🍪 浏览器存储（Devin）、`sqlite` + Electron safeStorage（Cursor）、`keychain`（Copilot / Antigravity）、`cli`（omp、Amp、Meta Muse）与 `localServer`（Antigravity）；`bedrock` 走 CloudWatch 端口，`mistral` 用 `together` 并行合并多数据源（`Modules/Providers/Resources/Providers/*.json`、`README.md` 供应商表）。

## 5 · 8 家的关键限制与错误语义

| 供应商 | 关键限制 / 错误语义 |
|---|---|
| DeepSeek | 默认关闭；多账号（账号级 apiKey）；401/403 → key 被拒；`is_available=false` 显式失败且保留旧快照；只显示一个币种（有钱的优先，否则按币种代码）；环境变量必须在 App 自身环境中 |
| Z.ai | 默认开启；多账号（key + 平台）；文件里的 key 只在 host 为 `api.z.ai` / `open.bigmodel.cn` 时采用；仅读 `ANTHROPIC_AUTH_TOKEN`；按 `type` + `unit` 映射窗口（unit 3=5h，6=周，其余不猜） |
| Kimi | CLI 与 API **二选一、不互相降级**；默认 CLI；API 无 cookie 时静默跳过而非报错；需 Full Disk Access；新套餐无周额度；已适配 3 种 `/usage` 布局；多账号需独立文件夹 |
| OpenRouter | 默认关闭；只读 `/credits`（无模型 / 活动 / 分模型花费）；403 文案解释 Management key；环境变量优先级高于保存 key；支持多账号但仅用各自 key |
| Alibaba | 默认关闭；API key 数据源在缺 key / 认证失败时转交 cookie 数据源；cookie 流先抓控制台页取 `sec_token` 再 POST；401/403 → sessionExpired；**维护者无真实账号，仅一份失败反馈**（`docs/providers/alibaba/design.md:16-24`）；⚠️ |
| OpenCode Go | 默认开启；只要找到 key 就只用 API，401 不降级到本地；403 → subscriptionRequired；本地估算只统计本机 opencode-go，固定上限 $12/5h、$30/周、$60/月；本机库 1/2 两代表结构均读 |
| Command Code | 默认开启；401/403 → `cmd login` 提示；无 token 刷新（长生命周期 key）；`subscriptions` / `summary` 为可选步骤，404/5xx 不阻断窗口展示；支持包在 `data` 下的响应 |
| Ollama | 无独立供应商定义或文档；只能经 omp（上游账户）或自定义供应商 / 扩展间接出现；omp 中该账户显示 “No usage reported”（`docs/providers/omp/README.md:26`、`design.md:104`） |

## 6 · 错误 / 降级语义要点

- 🧮 **分层报错**：`DataSourceError(step, reason)`，step ∈ lookup / fetch / mapping；错误只给步骤与定义文案，**不带响应体或密钥**（`DataSourceError.swift:4-23`、`CANONICAL_MODEL.md:544`）。
- 🚦 **429 固定语义**：永远是限流，定义不能用 `errors.http.429` 改写；记忆到期前不发请求，也不触发 fallback（`DataSourceDefinition.swift:204-230`、`Provider.swift:380-384`）。
- 🧯 **降级顺序**：`fallbackOn[tag]` → `fallback.to`（可 `enabledBySetting` 开关）→ 结束；`sameLogin` 且已登出则不重试；`together`（Mistral）则并行取并集，全部失败才算失败（`Provider.swift:366-448`）。
- 🔁 **OAuth 刷新**：到期前刷新、401/403 再刷新重试一次；若发现磁盘上凭据已由别的程序轮换则改读新 token；刷新失败非致命时继续用旧 token（`DataSource.swift:229-293`）。
- 🖥 **后台克制**：`verifyBeforeBackground` 的数据源在用户手动刷新成功前不后台运行（防止 CLI 自动弹浏览器登录）；显示睡眠时不刷（`Provider.swift:311-336`、`QuotaMonitor.swift:550-564`）。
- ✅ **成功 / 失败并存**：配额健康来自最后一次成功快照，抓取错误单独标记；失败不清空旧数字（`Account.swift:114-120`、`CANONICAL_MODEL.md:505`）。

## 7 · 对 DSH 后端抓取的参考要点（设计启发）

- 📦 **供应商即数据**：凭据顺序、请求、解析、错误文案、设置表单放在同一份定义里；新增一家通常是改数据，协议 / 格式才是新代码。
- 🔑 **“查找链 + 账号隔离”一条规则**：`firstOf` 决定来源优先级；新增账号只允许引用自己的设置，绝不继承默认账号的环境变量、浏览器 cookie、本机库。
- 🧮 **额度语义先建模**：窗口长度与重置时间必须由供应商给出；余额与份额是两种 `left`，缺数据时明确 unknown / 失败，不补 100%，也不把余额当百分比。
- 🚦 **限流、失败、降级分开处理**：429 记住 `Retry-After` 后不发请求且不换源；按原因标签转交；保留上次成功值并把错误放在旁边。
- ⏱️ **缓存 TTL 兼作后台刷新下限**，再叠加账号级自适应与电量策略；本地 SQLite / JSONL 用量扫描用只读、去重、双表回退。

## 8 · 证据清单

| 主题 | 关键路径 |
|---|---|
| 供应商表 / 产品定位 | `README.md:13-66`；`AGENTS.md` 架构表 |
| 架构与模块 | `docs/architecture/ARCHITECTURE.md`；`TARGET_ARCHITECTURE.md:25-63, 383-415`；`MODULAR_DESIGN.md` |
| 领域法则 / 窗口与金额 | `docs/architecture/CANONICAL_MODEL.md:465-545` |
| 引擎规则（HTTP steps / CLI / 错误 / 脚本） | `docs/architecture/ENGINE_DESIGN.md:19, 149-273` |
| 统一抓取与缓存 / 刷新 | `Modules/DataSources/Sources/DataSource.swift:58-107, 229-293, 411-439` |
| 生命周期与降级 | `Modules/Providers/Sources/Provider.swift:286-448`；`Session` / `Account.swift` |
| 凭据 /  vault / Keychain | `Modules/DataSources/Sources/CredentialLookup.swift:13-40`；`Sources/Modules/Storage/Sources/Internal/ProviderVault.swift:9-60`；`.../SecureCredentialMigration.swift:10-60`；`docs/settings.md:81-95` |
| 抓取 / 429 / 调度 | `Modules/DataSources/Sources/Internal/Fetch/Fetchers.swift:60-110`；`Modules/Monitoring/Sources/QuotaMonitor.swift:465-587` |
| 多账号 | `docs/features/providers/multi-account/README.md`；`ProviderDefinition.swift:283-291` |
| 本地用量扫描 | `Modules/DataSources/Sources/UsageLog.swift:123-138`；`opencode-go.json:40-67`；`usage-history/account-usage/README.md` |
| 8 家定义 | `Modules/Providers/Resources/Providers/{deepseek,zai,kimi,openrouter,alibaba,opencode-go,commandcode,omp}.json` 及同名 `.js` |
| 8 家文档 | `docs/providers/{deepseek,zai,kimi,openrouter,alibaba,opencode-go,commandcode}/README.md` 与 `design.md`；`docs/providers/omp/README.md:26` |
| 扩展 / 自定义 | `docs/features/providers/extensions/README.md`；`docs/features/providers/custom/README.md`；`Modules/Providers/Sources/Extensions.swift` |

> 核实备注：8 家中仅 **Ollama 无直连支持**；**Alibaba** 为 Coding Plan 形态且维护者标注“未用真实账号验证”；**Qwen Cloud** 只在 omp 供应商的上游映射中出现（`alibaba-token-plan`），ClaudeBar 本身没有独立 Qwen Cloud 供应商。
