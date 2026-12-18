# dsh-token-usage-lao 后端设计方案速览

> 参考仓：`reference/third-party/dsh-token-usage-lao`（`@laoyuehanni/dsh-token-usage` v0.5.3，MIT，2026-12-16）  
> 仅只读核实其源码 / README / docs；路径相对该参考目录。图标约定：✅ 支持 · ◐ 部分 / 仅特定形态 · ❌ 不支持 · 🔑 API key · 🍪 Cookie/浏览器会话 · 🖥 CLI/本机登录态 · 🔓 OAuth · 🧩 适配器/插件 · 📦 注册表 · 🗂 缓存 · 🧮 解析 · 🛰 请求 · 🚦 限流退避 · 🧯 降级 · ⚠️ 未公开接口/不稳定

## 1. 定位

| 维度 | 事实 | 证据 |
|---|---|---|
| 一句话 | DSH 本地 Token 用量分析 + DeepSeek 峰谷计价 + 模型性能 + 上下文健康 + 多供应商配额监控 | `README.md` |
| 形态 | DSH host 插件 + Web client；统计 / 上下文健康 / 配额是三个可独立开关的组件 | `package.json` exports：`. /`、`./quota`、`./context-health`；`src/quota/plugin.ts` |
| 数据面 | 🟢 本地会话日志落盘 + 被动观测；🟢 配额/余额只读抓取；🟢 历史回填 | `src/index.ts`、`src/usage-log.ts`、`src/quota/` |
| 上游 | 配额适配器结构参考了 cc-switch 的 `PROVIDER_USAGE_RESEARCH` 五路分发 | `docs/decisions/implemented/2026-08-25-quota-provider-adapter.md` |

## 2. 后端结构图

```mermaid
flowchart TD
    EV["DSH host 事件<br/>ctx.on('session/event') · llm/stream"] --> OB["RequestObserver + recordFromEvent<br/>assistant/message · request/header · turn/end · compaction"]
    OB --> UR["UsageRecord<br/>requestId 幂等"]
    UR --> LF["🗂 日文件 usage-YYYY-MM-DD.jsonl<br/>+ state.json + rollup.json"]
    LF --> RT["GET /token-usage/stats · /export · /pricing<br/>Web 设置页 / 看板"]
    QU["GET /token-usage/quota<br/>当前会话 provider"] --> QS["📦 QuotaService<br/>路由 key + baseURL"]
    QO["GET /token-usage/quotas<br/>全局已配置 provider 总览"] --> QS
    QS --> AM["🧩 resolveQuotaAdapter<br/>host 优先 · 路由 id 次之"]
    AM --> AQ["adapter.query()"]
    AQ --> QW["🧮 QuotaWindow<br/>five_hour / weekly / monthly / balance"]
    QW --> PF["payload<br/>ok / error / unsupported / no-provider / disabled"]
    CR["凭据链<br/>llm 目录 → settings → apiKeyEnv → credentials.resolve → 环境变量"] -.-> QS
    CA["🗂 成功 45s TTL · in-flight 合并<br/>错误不缓存 · 切 provider 换 key"] -.-> QS
```

## 3. 凭据 / 请求 / 解析 / 缓存 / 降级链路

| 阶段 | 机制 | 证据 |
|---|---|---|
| 凭据 | 🔑 优先使用路由配置的 `apiKeyEnv`；再按 `credentials.resolve` 解析；最后是 `llm-pi-ai/<route>` 记录存储 / 进程环境变量；实际 key 只在 node 侧，浏览器拿不到 | `src/quota/credentials.ts` |
| 目录补全 | 路由可无 `baseURL` 覆盖时，用 catalog 默认主机补全（zai-coding-cn / zai / kimi-coding / minimax / opencode-go） | `src/quota/credentials.ts` |
| 匹配 | 📦 `QUOTA_ADAPTERS` 有序表；**host 优先，路由 id 次之**。自定义路由可任何名字，host 命中即归实际家族；`moonshotai` 不冒充 `kimi-coding` | `src/quota/registry.ts`、`src/quota/types.ts` |
| 请求 | 🛰 `fetchJson(ctx, url, headers)`；默认单查询 deadline 10s、gateway 探测 5s；adapter 可声明 `queryTimeoutMs` 覆盖 | `src/quota/http.ts`、`src/quota/types.ts` |
| 身份/显示 | 路由名 → 展示名 `normalizeProviderName`；host 命中但非 catalog 路由时追加家族后缀，防止别名冒名 | `src/provider-label.ts` |
| 解析 | 🧮 每家一个 adapter 文件，输出 `QuotaWindow { tier, usedPercent?, remainingPercent?, resetAt?, remainingValue?, maxValue?, unit? }`；tier 词汇表 `five_hour` / `weekly` / `monthly` / `balance` | `src/quota/types.ts`、`src/wire.ts:2675-2698` |
| 缓存 | 🗂 按 provider 缓存成功结果（默认 45s），in-flight 合并；**错误不缓存**；切 provider 即按 key 换缓存 | `src/quota/quota-service.ts` |
| 降级 | 🧯 失败统一映射为 `QuotaFailure`（`status:'error'`，含 `QuotaError {kind, reason, httpStatus, providerCode, credentialEnv}`）；无凭据 / 未登录 / 不支持等为独立状态，不伪装成错误 | `src/quota/quota-service.ts`、`src/wire.ts:2720-2752,2797-2804` |
| 轮询 | 服务端在 payload 下发 `intervalSec`（默认 60s）；前端按此轮询 | `src/quota/plugin.ts` |

配额查询流程：

```mermaid
flowchart TD
    IN["snapshot(sessionId, providerHint, modelHint)"] --> P{"当前 provider 可确定 ?"}
    P -->|"否"| NP["status: no-provider"] --> O
    P -->|"是"| CR["resolveCredentials(provider)<br/>+ withCatalogBaseUrl"]
    CR --> M{"adapter 匹配<br/>host 优先 / 路由 id 次之 ?"}
    M -->|"未命中且 baseUrl 可探测"| MG{"Magpie hello 命中 ?"}
    MG -->|"是"| A
    MG -->|"否"| UN["status: unsupported"] --> O
    M -->|"命中"| A["adapter"]
    A --> K{"需要 API key 且缺失 ?"}
    K -->|"是"| NC["status: error · no-credential"] --> O
    K -->|"否"| CA{"同一 provider 在途 ?"}
    CA -->|"是"| JN["复用 in-flight promise"]
    CA -->|"否"| SS{"成功结果 45s TTL 内 ?"}
    SS -->|"是"| O
    SS -->|"否"| Q["adapter.query(fetchJson, deadline 10s)"]
    Q -->|"成功"| OK["缓存在内存 + 输出 QuotaSnapshot"] --> O
    Q -->|"失败"| ER["不缓存 → QuotaFailure<br/>kind + reason + httpStatus"] --> O
    O["payload（前端按 intervalSec 轮询）"]
```

## 4. 额度窗口 / 余额模型

- 窗口字段：`usedPercent` 与 `remainingPercent` 二选一或并存；`resetAt` 为 epoch ms；余额窗口用 `remainingValue` / `maxValue` / `unit`（usd / cny）。
- 没有分母时不造 100%：余额类 provider 只给 `remainingValue`，没有总计时不画进度条。
- 状态类型：`QuotaSnapshot(ok)` / `QuotaFailure(error)` / `unsupported` / `no-provider` / `disabled`；全局总览 `/token-usage/quotas` 会把无凭据、未登录、未支持项从 items 中省略。
- 适配器直接决定 tier；一个 provider 的多个滚动桶由 adapter 自行挑选（如 Kimi 多个 5h 桶取 reset 最晚者）。

## 5. 供应商支持矩阵（重点 8 家）

| 供应商 | 凭据 | 读到什么 | 关键接口 / 源码 | 状态 |
|---|---|---|---|---|
| **Zhipu GLM Coding** | 🔑 API key（**裸 Authorization，无 Bearer**） | 5h / 周 / 月窗口；credit 型取 `max(usage-remaining, currentValue)/usage`，否则 `percentage` 兜底 | `GET {open.bigmodel.cn\|api.z.ai}/api/monitor/usage/quota/limit`；`src/quota/adapters/zhipu.ts` | ✅⚠️ |
| **Kimi For Coding** | 🔑 API key | 5h + 周（旧版 `limits[]` / `usage`）；新版 `usages.limit_5h` + `limit_month_code` / `limit_month_total` | `GET https://api.kimi.com/coding/v1/usages`；`adapters/kimi.ts` | ✅⚠️ |
| **MiniMax Coding Plan** | 🔑 API key（CN / intl 两款） | 5h / 周（响应给剩余比例时反向为 used） | `adapters/minimax.ts` | ✅⚠️ |
| **OpenCode Go** | 🔑 API key | 5h(rolling) / 周 / 月；`percent` 即 used（0–100） | `GET https://opencode.ai/zen/go/v1/usage`；`adapters/opencode-go.ts` | ✅ |
| **Command Code** | 🔑 API key | 5h / 周（仅 `limited` 时画）；月额度可由期初 spend + 三份 credit 余额反推 | `/alpha/whoami`（取 orgId）→ `/alpha/billing/credits` → `/subscriptions` → `/usage/summary`；`adapters/command-code.ts` | ✅⚠️ |
| **DeepSeek 官方** | 🔑 API key；或 🔓 宿主 `deepseekAccount.getBalance()` 账号钱包路由 | 余额（充值 + 赠送），无窗口 | `adapters/deepseek-balance.ts`、`adapters/deepseek-account.ts` | ✅ |
| **OpenRouter** | 🔑 API key | credits − usage（USD），带 `maxValue` 可画进度 | `GET https://openrouter.ai/api/v1/credits`；`adapters/openrouter.ts` | ✅ |
| **Ollama Cloud** | 🔑 API key | 新套餐：included 月额度（含 purchased）；旧套餐：5h / 周剩余百分比 | `GET https://ollama.com/api/balance`；`adapters/ollama-cloud.ts` | ✅⚠️ |
| **Qwen / 其他** | — | 无适配器 → `unsupported`，按钮隐藏 | `registry.ts` | ❌ |

补充：另有 SiliconFlow（余额）、OpenKodo、Cline Pass、Magpie（网关聚合多账号，12s fan-out）；不在重点 8 家内。

## 6. 错误 / 降级语义要点

- 🚦 **缓存只存成功**：error 不缓存，重试 / 打开面板必须真实外呼；in-flight 调用共享同一请求。
- 🧯 **状态而非异常**：`unsupported` / `no-provider` / `disabled` / `no-credential` / `signed-out` 都是 wire 上的明确状态；失败保留 provider 仍可见，面板给 reason 码。
- 🧮 **不编造**：窗口没有可解析百分比即跳过；余额类 $0 有 allowance 才给分母；Ollama 无 `allowance_usd` 时不产“100%”假窗口。
- ⚠️ **未公开路由**：Zhipu / Kimi / MiniMax / Command Code / Ollama 均为社区探测到的未公开控制面接口，provider 变动时走 `parse` 失败而非误报。
- 🔒 错误信息只回 `kind/reason/httpStatus/providerCode/credentialEnv` 等元数据，不经浏览器拿 key。

## 7. 对 DSH 后端抓取的设计启发

1. **host 优先匹配**：路由 key 是用户可改的，baseURL host 与 catalog 默认 host 更稳定；匹配失败要显式 `unsupported`。
2. **adapter 只做匹配 + 解析**：请求、缓存、错误归一、身份和轮询全部由公共层统一，新增一家 = 一个文件 + registry 一行。
3. **只缓存成功且 error 立即可重试**；切 provider / key 后缓存 key 自然失效（按 route 存）。
4. **明确“没有数据”和“查询失败”是两种状态**：no-credential / signed-out / unsupported 不应渲染成红色错误。
5. **余额与份额分开建模**，无分母时只展示金额。

## 8. 证据清单

`src/quota/{types.ts,registry.ts,quota-service.ts,credentials.ts,http.ts,quota-route.ts,plugin.ts}`、`src/quota/adapters/*`、`src/wire.ts`、`src/provider-label.ts`、`docs/decisions/implemented/2026-08-25-quota-provider-adapter.md`、`README.md`、`package.json`。
