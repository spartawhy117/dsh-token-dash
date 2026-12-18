# dsh-ui-usage-billing 后端设计方案速览

> 参考仓：`reference/third-party/dsh-ui-usage-billing`（`@kenz1117/dsh-ui-usage-billing` v1.8.3-alpha.30，MIT，2026-12-18）  
> 仅只读核实其源码 / README / tests；路径相对该参考目录。图标约定：✅ 支持 · ◐ 部分 / 仅特定形态 · ❌ 不支持 · 🔑 API key · 🍪 Cookie/浏览器会话 · 🖥 CLI/本机登录态 · 🔓 OAuth · 🧩 适配器/插件 · 📦 注册表 · 🗂 缓存 · 🧮 解析 · 🛰 请求 · 🚦 限流退避 · 🧯 降级 · ⚠️ 未公开接口/不稳定

## 1. 定位

| 维度 | 事实 | 证据 |
|---|---|---|
| 一句话 | DSH 用量账单看板：从持久会话日志聚合真实用量/费用，按多厂商价目估算，再叠加余额、订阅额度、中转站额度、峰谷与对账 | `README.md`、`src/index.ts` |
| 形态 | host 单入口 + Web client；host 侧 `inject = ['webServer','sessionPersistence','credentials','settings']`，其他能力用 `ctx.get()` 特性探测 | `src/index.ts` |
| 数据面 | 🟢 读会话日志 → 独立账本；🟢 外部只读查询余额 / 订阅 / 中转 / 价目 / 汇率；🟢 本地持久化 | `src/aggregate.ts`、`src/balance.ts`、`src/subscriptions.ts`、`src/relay.ts` |
| 数据存储 | 账本、快照、对账基准、峰谷排期、任务队列都落在 `DSH_HOME` 下的独立 JSON，带文件锁 / 原子写 / .bak | `src/index.ts` |

## 2. 后端结构图

```mermaid
flowchart TD
    SP["sessionPersistence.list()<br/>持久化会话日志（每会话 header + 行）"] --> AG["📦 createUsageAggregator<br/>foldUsage：input / cacheRead / cacheWrite / output / reasoning"]
    AG --> GR["按模型 / 会话 / 站点 / 日期聚合<br/>isSubscriptionProviderId() → 订阅豁免 token 计价<br/>站点归组 site:origin / direct:route / unknown"]
    GR --> LG["🗂 账本 .dsh-usage-ledger.json<br/>跨删除保留"]
    GR --> SN["🗂 快照 .dsh-usage-stats.json<br/>30s 轮询 · 5min 节流"]
    GR --> US["GET /api/billing/usage-stats<br/>GET /api/billing/session-usage"]
    PR["GET /api/billing/pricing · /pricing/refresh · /pricing-models<br/>models.dev 价目 + 汇率"] --> GR
    BA["GET /api/billing/balance<br/>官方余额 / deepseekAccount / customBalances"] --> GR
    SU["GET /api/billing/subscriptions<br/>订阅配额适配器"] --> GR
    RQ["GET /api/billing/relay-quotas<br/>中转站 Sub2API / New API"] --> GR
    AU["/api/billing/peak-schedule · /usage-tool<br/>/notify-claim · /task-queue*"] --> GR
    G["🔒 全部回环路由先过 trustedHosts / guardLoopback"] -.-> US
    G -.-> BA
    G -.-> SU
    G -.-> RQ
    ST["🧯 查询失败保留旧缓存并带 stale"] -.-> US
```

## 3. 凭据 / 请求 / 解析 / 缓存 / 降级链路

| 阶段 | 机制 | 证据 |
|---|---|---|
| 凭据 | 🔑 从 `llm-pi-ai` 设置的 `providers.<route>.apiKeyEnv` 取得 ref，再经 `credentials.resolve` 取值；缺省再尝试 `<ROUTE>_API_KEY` 约定、路由记录存储等候选 | `src/index.ts`、`src/subscriptions.ts`、`src/relay.ts` |
| 服务发现 | 🧩 可选 `ctx.get('llm')` 读注册 provider；`deepseekAccount.getBalance()` 读登录钱包（无则退回 API key）；无服务时对应该能力降级，不阻塞启动 | `src/index.ts`、`src/balance.ts` |
| 路由扫描 | 🛰 从 `llm-pi-ai` 的 providers 取 `baseURL`；按 origin 归组，同站多 key 合并；官方端点从 profile 排除 | `src/aggregate.ts`、`src/relay.ts`、`src/relay-exclusion.ts` |
| 请求 | 🛰 统一 Bearer JSON；订阅/余额查询有 `responseBudgetMs`（余额 8s）与路由响应预算，超时回旧数据并带 `stale` | `src/index.ts`、`src/routes/*.ts` |
| 解析 | 🧮 每家一个 collect/parse 函数：`collectKimi/Zai/OpenCodeGo/MiniMax/OpenRouter/Anthropic/CommandCode/TencentTokenPlan`；余额 `queryBearerBalance` + per-provider parse | `src/subscriptions.ts`、`src/balance.ts` |
| 缓存 | 🗂 订阅 / 余额 / 中转各 5 分钟缓存（`SUBSCRIPTION_CACHE_MS`、`BALANCE_CACHE_MS`），in-flight 去重；失败保留上次缓存 | `src/index.ts`、`src/routes/subscriptions.ts`、`src/routes/relay-quotas.ts` |
| 限流 | 🚦 每平台 / 中转站独立熔断门：连续 3 次可重试失败后冷却 60s（`createCooldownGate`）；中转再按 baseURL 隔离 | `src/balance.ts`、`src/relay.ts` |
| 降级 | 🧯 订阅状态 `ok / not-configured / unauthorized / rate-limited / unavailable / invalid-response`；余额错误 `unreachable / unauthorized / invalid`；无数据不补 0 | `src/pricing-shared.ts`、`src/balance.ts`、`src/relay.ts` |
| 安全 | 🔒 `guardLoopback` + `trustedHosts`；错误不回传响应体；`relay` 只访问配置的 baseURL origin | `src/guard.ts`、`src/routes/*.ts` |

请求 / 刷新流程（余额与订阅共用同一模式）：

```mermaid
flowchart TD
    R["GET /api/billing/balance 或 /subscriptions"] --> G{"guardLoopback + trustedHosts 通过 ?"}
    G -->|"否"| X["403 / 拒绝"]
    G -->|"是"| W["writeHead(200)"]
    W --> CA{"距上次缓存 >= cacheMs（5min） ?"}
    CA -->|"否"| OLD["直接回缓存 doc"]
    CA -->|"是"| RF["refreshOnce()<br/>in-flight 去重，同一时刻只跑一次"]
    RF --> PB{"responseBudgetMs（余额 8s）内完成 ?"}
    PB -->|"是"| NEW["用最新 doc<br/>超时/抛错回旧 doc + stale:true"]
    PB -->|"否"| ST["Promise.race 超时<br/>回旧缓存 + stale:true"]
    NEW --> OUT["res.end(JSON.stringify(...))"]
    ST --> OUT
    OLD --> OUT
    Q["内部：凭据 ref → credentials.resolve<br/>→ queryBearerBalance / collect* / queryRelayQuota"] -.-> RF
    CD["🚦 每平台 / 中转站独立冷却门<br/>连续 3 次失败 → 60s"] -.-> Q
```

## 4. 额度窗口 / 余额模型

| 类型 | 字段 / 语义 | 备注 |
|---|---|---|
| 窗口 | `SubscriptionWindow { kind: session \| weekly \| monthly \| billing, usedPercent, remainingPercent, resetsAt? }` | 订阅通道统一成 used/remaining 双字段 |
| 余额 | `ProviderBalance { totalBalance?, toppedUpBalance?, grantedBalance?, currency?, error? }` | 可带来源 / 站点 / 对账元数据 |
| 中转 | `RelayQuota { route, origin, kind: sub2api \| new-api \| unknown, status, balance?, windows? }` | 同站多 key 合并成站点桶 |
| 订阅豁免 | `isSubscriptionProviderId`：*coding / *token-plan / 已知名单即为订阅，切 token 计价为 0 | 新模型无需逐个加名单 |
| 峰谷 | 峰谷排期持久化；按模型/来源判档，历史价按日期分段 | `src/peak-schedule*.ts` |
| 对账 | 官方余额变化 vs 本地账本差异 → `ok / drift / baseline / structure-reset / flat` | 只在同口径（deepseek）比较 |

## 5. 供应商支持矩阵（重点 8 家）

| 供应商 | 凭据 | 读到什么 | 关键接口 / 源码 | 状态 |
|---|---|---|---|---|
| **DeepSeek** | 🔑 `DEEPSEEK_API_KEY`；或 host `deepseekAccount` 登录钱包 | 余额（充值/赠送拆项）；API 用量走本地账本 | `api.deepseek.com/user/balance`；`src/balance.ts` | ✅ |
| **Zhipu GLM / Z.ai** | 🔑 路由 `zai-coding-cn` / `zai-coding` 对应 key；国内/国际是两个平台 | 余额（`open.bigmodel.cn/api/paas/v4/balance`）；Coding Plan 5h/周额度 | `api/monitor/usage/quota/limit`；`src/subscriptions.ts`、`src/balance.ts` | ✅ |
| **Kimi / Moonshot** | 🔑 `kimi-coding` 路由 key；余额接口走 `moonshot` | 5h 窗口 + 订阅额度；`api.moonshot.cn/v1/users/me/balance` 余额 | `/coding/v1/usages`；`src/subscriptions.ts`、`src/balance.ts` | ✅ |
| **OpenRouter** | 🔑 API key | credits − usage（USD），可画窗口 | `/api/v1/credits`；`src/subscriptions.ts` | ✅ |
| **Qwen / 阿里通义** | 🔑 仅按 `qwen-token-plan` / `qwen-token-plan-cn` 识别为订阅通道 | 仅订阅身份 + token 豁免，**无额度适配器**；按量 key（dashscope/qwen）不归一为订阅 | `src/aggregate.ts`、`src/subscriptions.ts`、`src/client/domain/subscription-vendors.ts` | ◐ |
| **OpenCode Go** | 🔑 `opencode-go` / `opencode` 路由 key；或本机 OpenCode 凭据 | 5h / 周 / 月 | `/zen/go/v1/usage`；`src/subscriptions.ts` | ✅ |
| **Command Code** | 🔑 `commandcode` 路由 key（`user_` 前缀） | 5h / 周 + 月度 credits | `/alpha/billing/credits`；`src/subscriptions.ts` | ✅ |
| **Ollama** | — | ❌ 无余额 / 窗口 / 订阅识别 | 源码搜索无 ollama | ❌ |
| **Claude / Anthropic** | 🔓 自动发现 `~/.claude/.credentials.json` 的 OAuth accessToken（或配置 key） | Claude 订阅用量 | `api.anthropic.com/api/oauth/usage`；`src/subscriptions.ts` | ◐ |
| **腾讯云 Token Plan** | 🔑 SecretId:SecretKey | Token Plan 额度（TeamId → 主额度包） | `src/tc3.ts`、`src/subscriptions.ts` | ✅ |
| **MiniMax** | 🔑 `minimax` / `minimax-cn` / `minimax-token-plan*` key | Coding Plan / Token Plan 额度 | `/v1/token_plan/remains`；`src/subscriptions.ts` | ✅ |
| **中转站** | 🔑 路由 baseURL + key 候选 | Sub2API / New API 余额或滚动窗口 | `/v1/usage` → `/api/status`；`src/relay.ts` | ✅⚠️ |

补充：官方余额还覆盖 阶跃星辰 / 硅基流动 / xAI / TokenDance；订阅识别还覆盖 小米 token-plan 变体 / Grok。

## 6. 错误 / 降级语义要点

- 🧯 路由层缓存优先：超预算或刷新失败 → 返回上一次结果并带 `stale:true`，不把错误盖在已渲染页面上。
- 🚦 连续失败门控 + 按平台/URL 独立冷却；429 后进入冷却而非每次重试。
- 🧮 没有就如实说明：中转未识别返回 `kind:'unknown'` / `unavailable`；订阅 `invalid-response` 不当 0；腾讯 Token Plan 只有剩余没总额时不产百分比窗口。
- 🔒 `usage_stats` 是可选工具，默认关闭；错误/响应不向客户端泄漏 key 或上游原文。
- ⚠️ 第三方/私有控制面（Kimi、Z.ai、OpenCode、Command Code、中转站、腾讯云）依赖未公开字段，需以响应漂移测试兜底。

## 7. 对 DSH 后端抓取的设计启发

1. **先扫描配置再从 host 读凭据**：路由 key → apiKeyEnv → credentials.resolve，避免插件自存 key；新增 route 只改扫描层。
2. **用 `ctx.get()` 特性探测替代硬注入**：`llm` / `deepseekAccount` 缺失时只降级对应能力，插件仍可启动。
3. **订阅通道与按量通道分开判定**：订阅豁免集合集中一处（regex + 已知名单），聚合、UI、任务队列共用。
4. **按 origin 归组的站点视图**：中转站同站多 key 合并，官方域用 origin 判定而不是路由名前缀。
5. **响应预算 + stale 回退 + 独立熔断**三层叠加，比单次请求超时更稳。
6. **错误词表固定**：订阅 6 态、余额错误 3 态、中转 5 态，前端只按状态渲染。

## 8. 证据清单

`src/index.ts`、`src/aggregate.ts`、`src/balance.ts`、`src/subscriptions.ts`、`src/relay.ts`、`src/relay-exclusion.ts`、`src/guard.ts`、`src/pricing-fetch.ts`、`src/routes/*.ts`、`src/pricing-shared.ts`、`src/tc3.ts`、`tests/relay.spec.ts`、`tests/subscription-vendors.spec.ts`、`README.md`。
