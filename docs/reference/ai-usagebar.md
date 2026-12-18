# ai-usagebar 后端设计方案速览

> 参考：`reference/third-party/ai-usagebar`（akitaonrails/ai-usagebar，`Cargo.toml` v1.59.0，Rust 2024）  
> 只基于该仓库源码、README、docs 核实；下文 `src/...`、`docs/...` 均相对于该参考目录；行号对应本地检出。

**图例**：✅ 支持 · ◐ 部分支持/仅特定形态 · ❌ 不支持 · 🔑 API key · 🍪 Cookie/浏览器会话 · 🖥 CLI/本机登录态 · 🔓 OAuth · 🧩 适配器/扩展 · 📦 注册表 · 🗂 缓存 · 🧮 解析 · 🛰 请求 · 🚦 限流退避 · 🧯 降级 · ⚠️ 未公开接口/不稳定

## 1. 定位

- 🧩 **一个 Rust 库 + 三个薄二进制**：`ai-usagebar`（Waybar/CLI）、`ai-usagebar-tui`、`ai-usagebar-tray`；库按关注点组织，bin 只解析参数并转交渲染器（`Cargo.toml:40-54`；`src/lib.rs:1-10`）。
- 📦 **38 个内置供应商**（`src/vendor.rs:175-226,725-766`；`docs/vendor-endpoints.md:8-47`）+ 用户自定义 `[[custom]]`（`README.md:520-580`）。
- 🎯 单一后端、多前端复用：Waybar、TUI、`usage --json`、tray、GNOME/KDE/Omarchy、MCP、CLI；provider 抓取/凭据/命名/指标投影都在 Rust，前端只消费报告（`src/report.rs:1-15`；参考仓库 `CLAUDE.md` 的 “Frontend adapters stay thin”）。
- 🔒 凭据哲学：只用用户已有的 API key、官方 CLI/OAuth 文件或官方 CLI 导出的 token；**不抓浏览器会话、不让用户粘贴 cookie**（`docs/vendor-endpoints.md:67-81`）。

## 2. 后端结构图

```mermaid
flowchart TD
    W["Waybar widget<br/>ai-usagebar --vendor …"] --> V["per-vendor fetch_snapshot<br/>src/&lt;vendor&gt;/fetch.rs"]
    T["TUI · ai-usagebar-tui<br/>60s refresh"] --> V
    C["报表 / CLI<br/>ai-usagebar usage --json"] --> R["report::collect_json<br/>schema_version=1"]
    R --> V
    TR["Tray<br/>report::collect_json"] --> V
    G["GNOME / KDE / Omarchy<br/>spawn usage --json"] --> C
    M["MCP<br/>stdio server"] --> R
    V --> H["🛰 reqwest<br/>30s 外层 · 10s per-vendor · 2MB body cap"]
    V --> CR["凭据解析<br/>env → inline → keychain / CLI 文件"]
    H --> P["🧮 types.rs 严格解析"]
    CR --> P
    P --> CA["🗂 Cache<br/>60s TTL · 7d MAX_STALE · flock · 原子写"]
    CA --> O["Outcome&lt;T&gt;<br/>snapshot · stale · last_error · cache_age"]
    O --> S["VendorSnapshot 判别联合<br/>src/usage.rs:492-535"]
    S --> RD["renderer<br/>占位符 · ⏸ · severity · reset/pacing · 错误 tooltip"]
```

## 3. 凭据 / 请求 / 解析 / 缓存 / 降级链路

1. 🔑 **API-key 优先级**：`api_key_env` 指向的**非空**环境变量 → 同 section inline `api_key` → macOS `[keychain]` 表（默认账户 key 为 `<section>`，命名账户为 `<section>.<label>`）；非 macOS 不读 Keychain（`src/config.rs:3718-3753,3779-3797`；`src/keychain.rs:16-17`；`README.md:618-625`）。命名账户只解析自己的 key，不会回落默认 key（`docs/api-key-accounts.md:56-58`）；inline key 会触发 config 权限收紧到 0600（`src/config.rs:3450-3471`）。
2. 🖥 **本机登录态是另一条只读轨道**：OpenCode Go → `auth.json`/`opencode.db`；Command Code → `.commandcode/auth.json` 再 `.pi/agent/auth.json`；Kimi → `~/.kimi-code/credentials/kimi-code.json`；Model Studio → `~/.bailian/config.json`；Copilot → `gh auth token`（`src/opencode_go/creds.rs:34-193`；`src/commandcode/creds.rs:17-117`；`src/kimi/mod.rs:30-82`；`src/modelstudio/creds.rs:48-75`；`README.md:303-341`）。
3. 🛰 **请求**：每 vendor 独立模块和 `Endpoints`；通常 `Authorization: Bearer …`，**Z.AI 用裸 `Authorization: <KEY>`（无 `Bearer`）**；超时 10s（Kimi refresh 15s）；响应体硬上限 2MB；重定向仅同源，避免 key header 跨源泄漏；子进程环境会剔除所有已知厂商密钥（`src/zai/fetch.rs:1-3,135-149`；`src/vendor.rs:15-23,120-173,25-118`）。
4. 🧮 **解析**：各 vendor 的 `types.rs`/`fetch.rs`；金额要求 finite，非法/空值报 Schema 而不是 0；**缺失 ≠ 0**（Kimi 新账户 `has_weekly=false`、Ollama 缺窗口、Model Studio 缺窗口）。细节：Ollama `usage` 为 0..1 分数；Model Studio 为 0..1 比率且越界即 drift；OpenCode Go `percent` 限 0..100；Command Code 窗口按名读、`windowLimits` 顶层/ledger 旁都接受；Z.AI token 桶按 unit 分类（`src/usage.rs:33-45`；`src/ollama/types.rs:46-87`；`src/modelstudio/types.rs:154-161,335-341`；`src/opencode_go/types.rs:68-86`；`src/commandcode/types.rs:160-191`；`src/zai/types.rs:119-135`）。
5. 🗂 **缓存**：每 vendor/每命名账户一个目录，文件 `usage.json`、`.stale`、`.last_error`、`.retry_after`、`.fetch.lock`；默认 TTL 60s、最长 stale 7 天（`src/cache.rs:1-34`）；原子写 + 每 vendor `flock`（`src/cache.rs:318-375,536-575`）；payload 绑定 `target`（key+endpoint 指纹），换 key 后旧缓存不再被当作当前账户的新数据/降级源（`src/cache.rs:795-830`；`src/deepseek/fetch.rs:112-118`；`docs/api-key-accounts.md:60-78`）。key 检查用 TTL=0 的 wire-only 读，不接受其他生产者留下的缓存（`src/tui/app.rs:644-657`；`src/report.rs:549-558`）。
6. 🧯 **降级**：所有 vendor 统一返回 `Outcome<T>`；失败时 `outcome::fallback` 只做两件事：可用的旧 payload 标 `stale` 返回；否则返回**原始错误**，绝不编造一条“缓存不可用”消息（`src/outcome.rs:144-176`）。成功写缓存会删除 `.stale`、`.last_error` 并清除退避（`src/cache.rs:332-376`）。
7. 🚦 **限流退避**：任何 HTTP 429 会把 `.retry_after` 写成 now+5 分钟；退避中缓存判断先于联网：≤7 天 payload 直接作 stale 返回，否则返回 `rate limited; next attempt in <N>m`；坏掉的 `.retry_after` 不得永久锁死 vendor（`src/cache.rs:30-34,147-232,833-838`；`src/outcome.rs:125-142`）。
8. 🛰 **附带状态页**：5 家（Claude/Codex/Cursor/Copilot/Anthropic API）读公开 Statuspage；每页 5 分钟磁盘缓存、账号刷新共享请求、4 秒超时；失败 5 分钟内不重试且显示“无标记”而非“正常”（`docs/vendor-endpoints.md:137-207`）。

抓取与降级流程：

```mermaid
flowchart TD
    IN["fetch_snapshot(vendor, account)"] --> G{"🧯 退避中<br/>.retry_after 未到期 ?"}
    G -->|"是"| CG{"🗂 ≤7 天旧 payload 可用 ?"}
    CG -->|"是"| ST["返回 stale 旧值"] --> OUT
    CG -->|"否"| ER["返回 rate limited<br/>next attempt in Nm"] --> OUT
    G -->|"否"| CA{"🗂 60s TTL 内命中 ?"}
    CA -->|"是"| OUT
    CA -->|"否"| CR{"🔑 凭据可用 ?"}
    CR -->|"否"| CE["Credentials 错误<br/>可操作修复提示"] --> OUT
    CR -->|"是"| HT["🛰 请求<br/>同源重定向 · 10s · 2MB cap"]
    HT -->|"非 2xx"| E1["Http status<br/>401/403 固定 auth 文案<br/>429 写 5min 退避"]
    HT -->|"2xx"| PA["🧮 严格解析"]
    PA -->|"结构不符 / 业务失败"| E2["Schema drift<br/>不覆盖好缓存"]
    PA -->|"成功"| WR["🗂 写 usage.json<br/>清 .stale/.last_error/退避"] --> OUT
    E1 --> FB["outcome::fallback"]
    E2 --> FB
    FB -->|"有 ≤7d 旧值"| ST
    FB -->|"无旧值"| ERR["返回原始错误"] --> OUT
    OUT["Outcome&lt;T&gt;<br/>snapshot · stale · last_error · cache_age → report/render"]
```

## 4. 额度窗口 / 余额模型

- 窗口：`UsageWindow { utilization_pct, resets_at, window_duration }`，`utilization_pct` 为整数 0..100（`src/usage.rs:47-58`）。snapshot 按供应商存判别联合，不强行拉平（`src/usage.rs:1-13,489-535`）。
- 余额：`balance::denominator(api_limit, display_limit)`—API 自带限额优先，其次用户 `display_limit`，无效值视为不存在；`consumed_pct = clamp((limit − remaining)/limit × 100)`；没有分母就显示金额，不产假百分比（`src/balance.rs:94-154`）。`headline`（amount/percent）默认随余额/配额语义（`src/balance.rs:27-40`）。
- Pacing：ratio（`actual/elapsed`，±5 容差）与 point delta（`actual − elapsed`）两套；无 reset 时 neutral；阈值 50/75/90%；余额严重度按绝对额（USD 20/5/1，CNY 140/35/7）（`src/pacing.rs:113-209`；`src/pango.rs:38-81`）。
- 状态：`Outcome` 带 stale/last_error/cache_age；`usage --json` entry 含 `status`（ready/error）、`error`、`stale`、`fetched_at`；Waybar stale 追加 `⏸`（`src/outcome.rs:24-35`；`src/report.rs:1634-1641`；`src/widget/render.rs:82-84`）。

## 5. 关注的 8 家：支持矩阵

> 8 个家族映射到 9 个内置 vendor（Kimi 与 Moonshot 拆开，Qwen-Alibaba 由 Model Studio 承载）；另有 `[[custom]]` 不计入 38。

| 家族 | 凭据方式 | 能读到的数据 | 关键接口 / 源码位置 | 状态 |
|---|---|---|---|---|
| **DeepSeek** | 🔑 `DEEPSEEK_API_KEY` / `[deepseek] api_key`；支持 `[[deepseek.accounts]]` 多 key | 余额 `total_balance`、`granted_balance`、`topped_up_balance`；USD/CNY 选择；**无窗口/重置** | `GET api.deepseek.com/user/balance`；`src/deepseek/fetch.rs:11,69-118`；`src/deepseek/types.rs:1-18` | ✅ 🔑 |
| **GLM-Z.ai** | 🔑 `ZAI_API_KEY` / `[zai] api_key`；`plan_tier` 仅展示 | 5h token、weekly token、MCP 月度（`ZaiSnapshot`） | `GET api.z.ai/api/monitor/usage/quota/limit`（未公开）；`src/zai/fetch.rs:13,34-168`；`src/zai/types.rs:119-135` | ✅ 🔑 ⚠️ |
| **Kimi-Moonshot** | Kimi：🔑 `KIMI_API_KEY` 或 🔓 Kimi Code CLI 登录文件；Moonshot：🔑 `MOONSHOT_API_KEY` | Kimi：5h 滚动 + 周配额；新账户无周 bucket，只读月度合并池；Moonshot：平台余额（USD/CNY） | Kimi `GET api.kimi.com` / `.ai` `/coding/v1/usages`（社区确认）；`src/kimi/mod.rs:30-82`；`src/kimi/fetch.rs:19-60`。Moonshot `GET api.moonshot.ai` / `.cn` `/v1/users/me/balance`；`src/moonshot/fetch.rs:15-39,174` | ✅ 🔑/🔓 ⚠️（Kimi）；✅ 🔑（Moonshot） |
| **OpenRouter** | 🔑 `OPENROUTER_API_KEY`；可选管理 key（`management_api_key_env`）仅用于 `/activity` | 余额 `total_credits − total_usage`（可负）、`limit`/`limit_remaining`、free tier、日/周/月花销、最近模型 | `GET /api/v1/{credits,key}` + 可选 `/activity`；`src/openrouter/fetch.rs:12,56-102,212-247`；`src/openrouter/types.rs:16-41` | ✅ 🔑 |
| **Qwen-Alibaba** | 🖥 `bl auth login --console` 的 console token（`~/.bailian/config.json`，只读）；**无 Qwen/DashScope API key 路径** | 仅 **Model Studio Token Plan**：5h/周/月百分比 + reset；无余额/消费 | console 网关 `POST /cli/api.json?action=…&product=sfm_bailian&api=…`（未公开，按 `bl` CLI 重建）；`src/modelstudio/creds.rs:48-75`；`src/modelstudio/types.rs:65-107,224-237`；`docs/vendor-endpoints.md:42,108` | ◐ 🖥 ⚠️（仅 Token Plan；Qwen 产品本身 ❌） |
| **OpenCode Go** | 🔑 env / inline，否则 🖥 OpenCode CLI `auth.json` → `opencode.db`（只读）；刷新归 CLI | rolling 5h、weekly、monthly 的 `percent` + `resetsAt`；无余额 | `GET opencode.ai/zen/go/v1/usage`；`src/opencode_go/creds.rs:34-58,140-193`；`src/opencode_go/fetch.rs:12`；`src/opencode_go/types.rs:9-17` | ✅ 🔑/🖥 |
| **Command Code** | 🖥 `.commandcode/auth.json` → `.pi/agent/auth.json` 的 OAuth token，或 🔑 `COMMANDCODE_API_KEY` | 5h/周花费窗（$ used/cap）、由月度余额推导的月计划花费、月度/购买/免费 credits | `api.commandcode.ai/alpha/{whoami,billing/credits,billing/subscriptions}`（未公开）；`src/commandcode/creds.rs:17-117`；`src/commandcode/fetch.rs:23-27,112-140` | ✅ 🖥/🔑 ⚠️ |
| **Ollama** | 🔑 `OLLAMA_API_KEY`（ollama.com 生成，静态 Bearer）；**不读** `~/.ollama/id_ed25519`，**不查本机 daemon** | 月度 included balance/allowance + purchased credits，或 legacy 5h/weekly 百分比；无模型成本 | `GET ollama.com/api/balance`；`src/ollama/fetch.rs:13,129-150`；`docs/ollama-setup.md:1-157` | ✅ 🔑 ⚠️（仅 Cloud）；本机 ❌ |

**关键限制与失败语义（8 家）**

| 家族 | 关键限制 | 错误 / 降级语义 |
|---|---|---|
| DeepSeek | 余额供应商：无 5h/周窗、无 reset；默认 `enabled=false`；需 `display_limit` 才有表盘；币种切换不清同源 429 退避 | 401/403 保留上次余额并标 stale（固定 auth 文案）；Transport 不写 `.last_error`；429 → 5min 退避；`is_available=false` → critical（`src/deepseek/fetch.rs:92-109`；`src/deepseek/vendor.rs:51-56`） |
| GLM-Z.ai | `docs/vendor-endpoints.md` 自评“最脆弱”（第三方插件逆向）；`Authorization` 裸 key；桶类型无法命名即 drift | 200 + `success:false` 当 Schema，不覆盖好缓存；key 回显在错误/缓存中被 redact；共用 429 退避（`src/zai/fetch.rs:163-168`；`src/outcome.rs:178-229`） |
| Kimi | `/coding/v1/usages` 社区确认（⚠️）；新 `usages` map 无周窗、只取合并月池 `limit_month_total`；region 自动/`cn`/`global`，token 不跨区；OAuth 刷新会轮换 refresh token，必须按 CLI 的 proper-lockfile 协议写回 CLI 文件；access token 约 15min，提前 120s 刷新 | API key 401/403 统一 auth 失败；OAuth 过期/刷新失败 → 凭据错误并提示重登 `kimi`；drift 记 `SCHEMA_DRIFT_MESSAGE`，保留旧缓存；429 共享退避（`src/kimi/oauth.rs:10-34`；`src/kimi/lock.rs:1-16`；`src/kimi/fetch.rs:23-25,152-185`） |
| Moonshot | 只读平台余额；无窗口/reset；`region`（`global`→USD、`cn`→CNY）决定 host 和币种，两区 key 不可混 | Schema/无效 key → 保留旧余额标 stale；共用 429 退避（`src/moonshot/fetch.rs:15-39`；`src/config.rs:2390-2412`） |
| OpenRouter | 余额 = credits−usage 可为负；日/周/月是花销不是配额；无 `display_limit`；`/activity` 必须管理 key，普通 key 不发；同 workspace 多 key 共享账单 | 核心 credits/key 与管理 key 的 activity 分开缓存/target；替换/移除管理 key 只清最近模型，不影响核心退避；401/403 stale + redact（`src/openrouter/fetch.rs:51-102,224-245`；`docs/openrouter-accounts.md:56-70,96-117`） |
| Qwen-Alibaba | 仅 Model Studio Token Plan；未公开 console 网关（从 `bl` CLI 重建）；只读 `~/.bailian/config.json`；5h/周/月皆 0..1 比率，缺窗≠0；月窗无固定周期，不做 pacing；AK/SK 刷新不支持；**无 Qwen/DashScope 专用接口** | 控制台 token 失效 → `NotLogined` 类错误/固定提示 `bl auth login --console`；401/403 固定“authentication failed”并 stale；schema 越界即 drift；429 共享退避（`src/modelstudio/types.rs:237`；`src/modelstudio/fetch.rs:121-133,135-150`） |
| OpenCode Go | env/inline 优先于 CLI 存储；只读，不刷新、不复制；`opencode.db` 只认 active 行且 OAuth 需未过期（毫秒）；5h rolling/7d weekly 为源码常量，monthly 无 duration 仅显示 reset；Linux 上以 OpenCode 2.0.32 实测 | 缺凭据 → 提示 `opencode auth login` 或设环境变量；401/403 固定 auth 文案；schema 固定文案；429 共享；过期 session 由 CLI 续（`src/opencode_go/creds.rs:111-118,199-205`；`src/opencode_go/fetch.rs:61-88,116-126`；`src/opencode_go/vendor.rs:23-39`） |
| Command Code | `/alpha/*` 未公开（路径自带 alpha 标识，可能迁移）；5h/周按名读取；月计划花费依赖硬编码 plan→allowance 表（未知 plan 不给分母）；credits 项必需，whoami/subscription 失败仅丢各自细节；只读不刷新 token；默认 disabled，可由本地登录自动启用 | token 过期 vs 未登录：分别提示重登 `commandcode`；401/403 固定 auth；schema 固定；429 共享；缓存 target 绑定 endpoint+token 指纹（`src/commandcode/fetch.rs:73-109,112-140`；`src/commandcode/types.rs:110-134`；`src/commandcode/creds.rs:119-143`） |
| Ollama | **仅 Ollama Cloud**；`ollama.com/api/balance` 静态 Bearer key，不读 `~/.ollama/id_ed25519`、不查本机 daemon；两种形状互斥（月度 included balance/allowance 或 legacy 5h/weekly）；`usage` 是 0..1 分数；plan 名只能配置；429 为 10 req/min 共享额度；`/api/usage` 历史形状被拒绝；**仓库文档对 documented/undocumented 自相矛盾（`docs/vendor-endpoints.md:40` vs `:105`）** | 401 → key 无效/registry key，404 localhost → 无该路由，429 → 退避+stale（`docs/ollama-setup.md:130-141`）；旧 `usage` 缓存不采用；成功写缓存会清 stale/退避 |

## 6. 其余 29 家：分组矩阵

### 🔑 API key / 管理 key（16）

| 名称 | 凭据方式 | 能读到的数据 | 关键接口 / 源码 | 状态 |
|---|---|---|---|---|
| Anthropic API | 🔑 组织 Admin key（`ANTHROPIC_ADMIN_KEY`） | 月至今消费 $，可选消费上限 | `api.anthropic.com/v1/organizations/cost_report`；`docs/vendor-endpoints.md:33`；`src/anthropic_api/` | ✅ 🔑 |
| DeepInfra | 🔑 | 预付余额、当月消费、可选月上限 | `api.deepinfra.com/payment/{checklist,usage}`；`docs:17`；`src/deepinfra/` | ✅ 🔑 |
| Kilo | 🔑 | 剩余余额（$） | `api.kilo.ai/api/profile/balance`（未公开）；`docs:20` | ✅ 🔑 ⚠️ |
| Novita | 🔑 | 剩余余额 | `api.novita.ai/openapi/v1/billing/balance/detail`；`docs:27` | ✅ 🔑 |
| Synthetic | 🔑 | 周额度百分比 + regen | `/v2/quotas`；`docs:28,97` | ✅ 🔑 |
| Grok (xAI) | 🔑 管理 key（推理 key 不行） | 团队预付余额 | `management-api.x.ai/v1/billing/teams/{team}/prepaid/balance`；`docs:30` | ✅ 🔑 |
| MiniMax | 🔑 Token Plan 订阅 key | rolling + weekly，按 model bucket | `/v1/token_plan/remains`（官方路由，无公开 schema）；`docs:19,101` | ✅ 🔑 ⚠️ |
| OrcaRouter | 🔑 | 额度卡 spend/limit/remaining、key expiry | `api.orcarouter.ai/v1/dashboard/billing/{usage,subscription}`；`docs:41` | ✅ 🔑 |
| Lyceum | 🔑 | USD 余额 + 已用 | `api.lyceum.technology/api/v2/external/billing/credits`；`docs:26` | ✅ 🔑 |
| Experiential Labs | 🔑 | 钱包 USD + 每日 Free core token pool/paid allowance | `api.experientiallabs.ai/api/v1/credits`；`docs:24` | ✅ 🔑 |
| MartLLM | 🔑 | 预付 USD available/total/held；无窗口 | `api.martllm.com/v1/balance`；`docs:21` | ✅ 🔑 |
| Venice | 🔑 | USD/DIEM/bundled credits + key access | `api.venice.ai/api/v1/api_keys/rate_limits`；`docs:22` | ✅ 🔑 |
| OpenKodo | 🔑 | 5h/7d/month 计划份额 + 每模型估算 | `api.openkodo.ai/api/plugin/usage`；`docs:23` | ✅ 🔑 |
| Fireworks | 🔑 + `account_id` | 当月 UTC rated USD cost；无余额/窗口 | `api.fireworks.ai/v1/accounts/{id}/billing/summary`；`docs:25` | ✅ 🔑 |
| DeepRelay | 🔑（需 `billing:read`） | 月度输入/输出加权 token allowance、7d sliding cap、USD 上限、web searches、PAYG wallet | `api.deeprelay.ai/v1/billing/{subscription,balance}`；`docs:46,98` | ✅ 🔑 |
| Mistral | 🔑（需 `see_org_inference_usage`） | 月度 API/Vibe 预算百分比、plan、reset、PAYG flag | `api.mistral.ai/v1/billing/{budget,subscription}`（未公开；来自 mistral-vibe CLI）；`docs:47,107` | ✅ 🔑 ⚠️ |

### 🖥 / 🔓 Bot/CLI 本机登录态或 OAuth（13）

| 名称 | 凭据方式 | 能读到的数据 | 关键接口 / 源码 | 状态 |
|---|---|---|---|---|
| Claude | 🔓 `~/.claude/.credentials.json` 或 macOS Keychain（也支持 Claude Desktop 账号路径） | 5h/7d、模型级周窗、extra usage $、credits、banked resets | `api.anthropic.com/api/oauth/usage`（未公开）；`docs:10,92` | ✅ 🔓 ⚠️ |
| Codex | 🔓 `~/.codex/auth.json` | 5h 和/或 weekly、Code-review weekly、named limits、credits、banked resets | `chatgpt.com/backend-api/wham/usage` 等（未公开）；`docs:11,94,118-135` | ✅ 🔓 ⚠️ |
| GitHub Copilot | 🖥 `gh auth token`（OAuth）；`GITHUB_COPILOT_TOKEN` 可覆盖；不解析 gh/编辑器/浏览器凭据 | Premium/Chat/Completions quota %、plan/reset | `api.github.com/copilot_internal/user`（private）；`docs:13,95` | ✅ 🖥 ⚠️ |
| SuperGrok | 🖥 `grok` CLI 登录（`auth.json` 的 key 或 ACP extension） | weekly/monthly included %、产品切片、on-demand、预付余额、resets + banked | `cli-chat-proxy.grok.com/v1/billing?format=credits` 等；`docs:31` | ✅ 🖥 ⚠️ |
| Grok Bot | 🖥 桌面 App 自身会话（Linux/macOS；Windows fail-closed） | weekly included pool %、plan、on-demand eligibility | `api2.cursor.sh/...GetSandUsageStatus`（未公开）；`docs:32,103` | ✅ 🖥 ⚠️ |
| Google Antigravity | 🖥 本机产品 loopback RPC / `agy usage --json`；可选 🔓 saved Google OAuth（Cloud Code fallback，默认关） | Gemini/第三方池 5h/weekly；plan | 本机 RPC / `agy` / `cloudcode-pa.googleapis.com`；`docs:34,49-64` | ✅ 🖥/🔓 ⚠️ |
| Cursor | 🖥 IDE `state.vscdb` 或 `cursor-agent` `auth.json` | 两个 included pool %、on-demand、credit grants、plan/reset | `cursor.com/api/usage-summary` + Connect-RPC；WAF 403 可能是 TLS 指纹；`docs:35,100` | ✅ 🖥 ⚠️ |
| Kiro CLI | 🖥 `data.sqlite3`（只读），刷新 token 存自己的 cache `oauth.json` | 单 credit pool used/limit/% + reset | `GetUsageLimits`（CodeWhisperer，未公开）；`docs:36,102` | ✅ 🖥 ⚠️ |
| Nous Research | 🔓 device flow（自己的 `credentials.json`） | rolling windows 或 subscription credits、renewal | `portal.nousresearch.com/api/oauth/account`；`README.md:327`；`docs:37` | ✅ 🔓 |
| Devin CLI | 🖥 官方 CLI `credentials.toml`（只读；key 只在内存） | daily/weekly 剩余 %（转已用）、overage | `server.codeium.com/...GetUserStatus`（未公开）；`docs:43,110` | ✅ 🖥 ⚠️ |
| Cline | 🖥 `cline` CLI `providers.json`（只读 OAuth，不刷新）+ 可选 `CLINE_API_KEY` | ClinePass 5h/weekly/monthly 固定窗口百分比 + reset | `/api/v1/users/me/plan` + usage-limits；`docs:12,93` | ✅ 🖥 ⚠️ |
| Muse Code | 🔓 Muse CLI OAuth 文件 | session/weekly 已用百分比 + reset + plan | `POST api.meta.ai/muse-code/key`（未公开）；`docs:45`；`docs/muse-code.md` | ✅ 🔓 ⚠️ |
| Droid (Factory) | 🖥 Linux `droid` CLI `auth.v2.keyring`（Secret Service AES 密钥；只读） | 5h/weekly/monthly usedPercent + Droid Core + extra balance | `api.factory.ai/api/billing/limits`（未公开）；`docs:44,109` | ✅ 🖥 ⚠️（Linux） |

> `docs:NNN` 指 `docs/vendor-endpoints.md` 的行；其余路径见文末证据清单。Qwen 关键词在源码中仅作为测试夹具模型名出现（`tests/fixtures`、`src/ollama/types.rs:298`），没有 Qwen/DashScope provider；Ollama 本机与云端是不同的东西。

## 7. 错误分类与降级语义（共用层）

| 类别 / 入口 | 触发 | 语义与行为 | 证据 |
|---|---|---|---|
| `Transport` | DNS/TLS/超时/连接失败 | transient；不写 `.last_error`；widget 无缓存时显示 `Loading…` | `src/error.rs:57-61,130-138` |
| `Http { status }` | 非 2xx | 记录 `.last_error`；401/403 写固定 `AUTH_FAILURE_MESSAGE` 且不展示上游 body；429 额外武装 5min 退避 | `src/error.rs:10-17,63-67,140-150`；`src/cache.rs:457-485` |
| `Schema` | 2xx 但结构/类型不符，或 2xx 内业务失败 | 视作 drift 记录，保留好缓存，不用坏响应覆盖 | `src/error.rs:69-73`；`src/zai/fetch.rs:163-168` |
| `Credentials` / `Permission` | 缺 key、过期、CLI 未登录 / 凭据有效但无权限 | `Credentials` 给可操作修复提示；`Permission` 单独文案，不等同 401/403 | `src/error.rs:43-55`；`src/kimi/mod.rs:63-81` |
| `WithPlan` | 已知 plan 但抓取失败 | 保留内层错误 + plan 标签 | `src/error.rs:87-96` |
| `outcome::fallback` | 刷新失败 | 有 ≤7d 旧 payload → stale 返回；否则返回**原始错误**；缓存解析失败也不能替代原始错误 | `src/outcome.rs:144-176` |
| widget fallback | 任何顶层错误 | 始终 exit 0，输出 `⚠` JSON；错误文本经 Pango 转义和长度上限 | `src/widget/run.rs:52-64,1637-1658`；`src/waybar.rs:68-92` |
| stale 写读 | 401/403 等失败 | 密钥型 vendor 保留上次好数据并标 stale；**Antigravity 例外**（未登录本地应用不算读数，401/403 直接 Err） | 参考仓库 `CLAUDE.md` “Auth failures and the cache (#589)”；`src/deepseek/fetch.rs:99-108` |
| 报表错误 | 单 entry 抓取失败 | `status=error` 是数据、不是文档失败；整个 `usage` 仅无法产生文档时退出非零 | `README.md:773-777`；`src/report.rs:1634-1641` |
| 文档入口 | config/凭据/legacy 变化 | target 变化→强制新读；旧 429 未到期时宁可等待，也不把旧身份读数给新 key | `docs/api-key-accounts.md:60-78`；`src/cache.rs:246-292` |

## 8. 同一后端的复用方式

| 前端 | 入口 | 如何复用 | 证据 |
|---|---|---|---|
| Waybar widget | `ai-usagebar --vendor …` | 每 vendor 直接 `fetch_snapshot` + `vendor::render`，输出 `{text,tooltip,class}`；一次一个 vendor；stale 标 `⏸` | `src/widget/run.rs:144-198`；`src/waybar.rs:33-92` |
| TUI | `ai-usagebar-tui` | `tui::app::refresh_one` 跑同一套 fetch；60s 重读；overview/tab；pending 通知钩子 | `src/tui/app.rs:644-735,1420` |
| 报表/CLI | `ai-usagebar usage --json` | `report::collect_json` 汇总所有 enabled vendor 与命名账户，输出 `schema_version=1` 的 entries；可 `--provider/--account` 过滤 | `src/report.rs:529-605,1506-1544`；`README.md:773-781` |
| Tray | `ai-usagebar-tray` | worker 线程直接调 `report::collect_json`（非 spawn），`wrap_report` 给多端消费；默认 5min 轮询而缓存 TTL 仍 60s | `src/tray/host.rs:443-514,547`；`src/tray/payload.rs:11-14`；`src/tray/mod.rs:1-6` |
| GNOME / KDE / Omarchy | 扩展 | GNOME/KDE/Omarchy 读 `usage --json`（顶部栏可另用 `--vendor --format`）；前端只做展示 | `gnome-extension/extension.js:6,53-59`；`kde-plasmoid/package/contents/code/plasmoid-logic.mjs:1-6`；`omarchy/README.md:156,296` |
| MCP | `ai-usagebar mcp` | stdio-only 只读；`get_usage`/`list_providers` 委托同一 report 收集器，不另写 provider 逻辑 | `src/mcp.rs:1-5,105-146` |
| 自定义扩展 | `[[custom]]` | 配置化 URL + 静态 token + RFC 6901 JSON Pointer 映射；缓存 `<cache>/custom/<id>`；只支持 GET、静态 token，不进 widget `--vendor`/catalog | `README.md:520-580`；`src/custom/mod.rs:1-6` |

## 9. 对 DSH 后端抓取的参考要点（设计启发）

- 🧯 **把“读数来源”和“历史错误”做成一等字段**：`Outcome<T> { snapshot, stale, last_error, cache_age }` 与唯一 `fallback` 入口，把 stale/降级从每个 adapter 的 if/else 收进一层；前端永远知道这是新读数还是旧读数（`src/outcome.rs:24-176`）。
- 🔑 **凭据优先级 + 身份绑定缓存**：env > inline > keychain（仅 macOS）；命名账户严格隔离；CLI 存储只读、不回写（Kimi 是唯一例外，且必须遵循 CLI 锁协议）；缓存 target 与 key/endpoint 绑定，换 key 不继承旧读数或退避计时（`src/config.rs:3718-3797`；`src/cache.rs:795-830`；`src/kimi/oauth.rs:10-17`）。
- 🧮 **防御式解析**：严格数值/范围校验，2xx 内业务失败也进 Schema，缺失≠0，按语义/名字（不是位置）识别窗口，比例和百分比单位不能混（`src/usage.rs:33-45`；`src/zai/fetch.rs:163-168`；`src/commandcode/types.rs:160-191`；`src/opencode_go/types.rs:68-86`）。
- 🚦 **429 退避落盘 + 先于联网**：5min 退避持久化并绑定到（key, endpoint）源；≤7 天旧数据继续展示，否则返回带下次重试时间的错误；成功写缓存清退避（`src/cache.rs:147-232`；`src/deepseek/fetch.rs:112-118`）。
- 📄 **单一报告契约 + 薄适配器**：`usage --json`（带 schema_version）成为 TUI/tray/MCP/扩展共用的稳定协议；`[[custom]]` 用 JSON Pointer 声明式映射，而不是为每家写前端胶水（`src/report.rs:50-53,1506-1520`；`src/mcp.rs:1-5`；`README.md:520-580`）。

## 10. 证据清单

- `Cargo.toml` — v1.59.0；lib + 3 bins；依赖与特性。
- `README.md` — 功能概览 :15-50；provider 表 :300-341；凭据顺序 :618-625；默认启用 :719；custom :520-580；错误/stale :41-47,773-777。
- `docs/vendor-endpoints.md` — 38 家 endpoint/数据矩阵 :8-47；未接入 :83-85；稳定性/漂移 :88-110；状态页 :137-207；“不抓浏览器会话” :67-81。
- `docs/api-key-accounts.md` — 命名账户语义与隔离 :30-78；`docs/openrouter-accounts.md:56-70,96-117`；`docs/ollama-setup.md:1-157`。
- `src/vendor.rs` — `VendorId`/`AuthKind`/`api_key_env` :175-707；HTTP 安全基座 :15-173。
- `src/config.rs` — key 解析 :3138-3192,3718-3797；`[keychain]` :3779-3797；账户表 :3614-3657；默认启用各 vendor :1681-1858,1880-2023,2399-2413。
- `src/keychain.rs` — macOS `security(1)` 只读与 account 固定 :1-138。
- `src/usage.rs` — `UsageWindow` :47-58；`KimiSnapshot` :422-449；`OllamaSnapshot` :1180-1230；`VendorSnapshot` :489-535。
- `src/balance.rs` — denominator/consumed_pct/headline :94-154；`src/pacing.rs:113-209`；`src/pango.rs:38-81`。
- `src/outcome.rs` — Outcome/fallback :24-176；key 回显 redaction :178-229。
- `src/error.rs` — 错误枚举 :19-97；固定 auth 文案 :10-17；transient/user_message :130-150。
- `src/cache.rs` — 布局/TTL/退避 :1-34,147-232；写/降级 :294-485；指纹 :795-838。
- `src/report.rs` — collect_json/collect_filtered :529-605；schema :50-53,1506-1544；entry 字段 :1634-1641。
- `src/tui/app.rs:644-735,1420`；`src/widget/run.rs:52-64,144-198,1637-1658`；`src/waybar.rs:33-92`。
- `src/tray/mod.rs:1-6`；`src/tray/payload.rs:11-14,303`；`src/tray/host.rs:443-514,547`；`src/mcp.rs:1-5,105-146`。
- `src/custom/mod.rs:1-6`；`gnome-extension/extension.js:6,53-59`；`kde-plasmoid/package/contents/code/plasmoid-logic.mjs:1-6`；`omarchy/README.md:156,296`。
- 8 家实现：`src/deepseek/`（`fetch.rs:11,69-118`）、`src/zai/`（`fetch.rs:13,34-168`、`types.rs:119-135`）、`src/kimi/`（`mod.rs:30-82`、`fetch.rs:19-60`、`oauth.rs:10-34`、`lock.rs:1-16`）、`src/moonshot/`（`fetch.rs:15-39,174`）。
- 8 家实现（续）：`src/openrouter/`（`fetch.rs:12,56-102,212-247`、`types.rs:16-41`）、`src/opencode_go/`（`creds.rs:34-193`、`fetch.rs:12,61-126`、`vendor.rs:23-39`）、`src/commandcode/`（`creds.rs:17-143`、`fetch.rs:23-27,73-140`、`types.rs:110-134`）、`src/ollama/`（`fetch.rs:13,129-150`、`types.rs:46-87`）、`src/modelstudio/`（`creds.rs:48-75`、`fetch.rs:121-150`、`types.rs:65-107,224-237`）。
- `config.example.toml` — `[modelstudio]` :745-758；`[minimax]` 等默认值注释 :675-688；`docs/configuration.md:363-380` 的 OpenCode Go / Model Studio 说明。
- 参考仓库根 `CLAUDE.md` — 不变量：widget 永远 exit 0 / 原子缓存 / 单一 outcome / 401-403 stale 规则；“What lives where”。
