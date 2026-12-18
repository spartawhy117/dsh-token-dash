# CodexBar 后端设计方案速览

> 参考仓：`reference/third-party/codexbar`（`steipete/CodexBar` @ `1a9a8cb`，0.87.1 / build 181，2026-12-14）· MIT · 仅只读参考，不含我方实施计划。以下路径均相对 `reference/third-party/codexbar/`。

## 1. 定位

图标约定：✅ 支持 · ◐ 部分/仅特定形态 · ❌ 不支持 · 🔑 API key · 🍪 Cookie/浏览器会话 · 🖥 CLI/本机登录态 · 🔓 OAuth · 🧩 适配器/插件 · 📦 注册表 · 🗂 缓存 · 🧮 解析 · 🛰 请求 · 🚦 限流退避 · 🧯 降级 · ⚠️ 未公开接口或不稳定

| 维度 | 事实 | 证据 |
| --- | --- | --- |
| 一句话 | 「Every AI coding limit, in your menu bar」：菜单栏看多供应商的窗口配额、余额、花费与状态 | `README.md:1,15,21-26` |
| 平台 | 官方 macOS 14+ 原生 App + WidgetKit；Linux Qt 6 桌面壳复用同一 Swift CLI；CLI 有 macOS/Linux（含 musl）；Windows 仅社区方案 ❌ 官方 | `README.md:6-7,17,54-66,309-311`；`Integrations/Linux/README.md:1-6` |
| 许可证 | MIT（© 2026 Peter Steinberger） | `LICENSE`；`README.md:346` |
| Provider 数 | **119**：`UsageProvider` 119 case、`ProviderManifest` 119 descriptor、`ProviderImplementationManifest` 119 实现，三处一致 | `Sources/CodexBarCore/Providers/Providers.swift:21-141`；`Sources/CodexBarCore/Providers/ProviderManifest.swift:7-127`；`docs/providers.md:11` |
| 数据面 | 只读抓取：配额窗口 / credits / 花费与 token 历史 / 供应商状态；不存密码（复用现有会话）、不代发推理 | `README.md:26,239-242` |

## 2. 后端结构图

```mermaid
flowchart TD
    E["🖥 入口：macOS App · Linux Qt 壳<br/>codexbar CLI · codexbar serve · WidgetKit"] --> C["ProviderFetchContext<br/>runtime · sourceMode · env · settings · tokenAccount · timeout"]
    C --> R["📦 CodexBarCore · ProviderDescriptorRegistry<br/>← ProviderManifest（生成，119）"]
    R --> P["🛰 ProviderFetchPlan(sourceModes)<br/>按 sourceMode + 设置/环境拼策略列表"]
    P --> S1["Swift 原生策略<br/>cli · web cookie · oauth · apiToken · localProbe · webDashboard"]
    P --> S2["🧩 内嵌 JS 插件策略<br/>ScriptFetchStrategy → QuickJS（JSC 回滚）"]
    S1 --> A["attempts[] = skipped / failed / succeeded<br/>取首个成功结果"]
    S2 --> A
    A --> F["🧮 ProviderFetchResult<br/>UsageSnapshot · credits · dashboard · sourceLabel · strategyID · diagnostic"]
    F --> U["🗂 UsageStore<br/>菜单 / 图标 / Widget / CLI JSON · history/*.json · Keychain 缓存"]
    K["配置面<br/>config.json · plugin-approvals.json<br/>plugin-storage · 浏览器 Cookie 缓存"] -.-> P
```

| 模块 | 职责 | 路径 |
| --- | --- | --- |
| `CodexBarCore` | 抓取+解析：descriptor、策略、probe、parser、host API、JS 插件运行时 | `Sources/CodexBarCore/` |
| `CodexBar` | 状态+UI：`UsageStore`、`SettingsStore`、菜单、图标、Widget 快照、plan 利用率历史 | `Sources/CodexBar/` |
| `CodexBarCLI` | 同一 descriptor/策略管道的命令行入口（`usage/cost/cards/dashboard/serve/plugins/config`） | `Sources/CodexBarCLI/` |
| 辅助目标 | WidgetKit 扩展、Claude CLI watchdog、Claude Web probe、自适应刷新回放 | `Sources/CodexBarWidget` 等（`docs/architecture.md:10-16`） |

## 3. 注册与扩展：119 家怎么进注册表

| 层 | 形态 | 关键点 / 证据 |
| --- | --- | --- |
| 1 | 编译期枚举 | `UsageProvider` 119 case，枚举序为 manifest 生成/启动顺序；最终展示顺序由配置 `providers[]` 决定；持久化/Widget/CLI 都以它为键 | `Providers.swift:21-141`；`docs/configuration.md:306-307` |
| 2 | Descriptor | 每 provider 一个：标签/图标/URL、能力（credits、tokenCost、status、login）、`fetchPlan`、CLI 名+别名、设置段、凭据适配器 | `ProviderDescriptor.swift:353-422` |
| 3 | 生成式 manifest | `ProviderManifest` 与 `ProviderImplementationManifest` 由 `Scripts/regenerate-provider-manifests.sh` 生成，禁止手改 | `ProviderManifest.swift:1`；`docs/provider.md:294-316` |
| 4 | 注册表 | `ProviderDescriptorRegistry`：`NSLock` + 有序数组 + id 索引，支持替换；启动装入 119 descriptors | `ProviderDescriptor.swift:424-492` |
| 5 | App 实现 | `ProviderCatalog` 按 id 索引 119 个 `ProviderImplementation`（只管设置/登录/菜单钩子）；`PluginAPIKeyProviderImplementation(spec:)` 等共享壳 | `Sources/CodexBar/Providers/Shared/ProviderCatalog.swift`；`ProviderImplementationManifest.swift` |
| 6 | 声明式 spec | 80 个 descriptor 文件用 `PluginProviderSpec` 生成元数据+凭据+默认策略；默认 `sourceModes [.auto,.api]` | `Sources/CodexBarCore/Plugins/PluginProviderSpec.swift:100-143` |
| 7 | 内嵌 JS 插件 | 52 个 `.ts` 文件（含契约声明 `codexbar-plugin.d.ts`）→ `Scripts/regenerate-plugin-js.sh` 生成 `.js`；22 个 descriptor 直接挂 `ScriptFetchStrategy` | `Sources/CodexBarCore/Resources/Plugins/`；`ScriptFetchStrategy.swift:11-161` |
| 8 | 本地用户插件 | 不进 manifest：`~/.config/codexbar/providers/*.js\|ts` → 独立 `UserProviderPluginRegistry` | `UserProviderPlugins.swift:263-381` |
| 9 | Widget 例外 | AppIntents 需静态表，Widget 的 provider case 与显示名仍手写并受测试守护 | `docs/provider.md:307-312` |

- 新增 provider 固定动作：Core 目录 descriptor/strategies → App 实现 → `UsageProvider` case → 跑 manifest 生成 → 图标 SVG → Widget case → 测试 → 文档（`docs/provider.md:294-316`）。
- ⚠️ 文档与源码有漂移：`docs/providers.md:139-141` 的 Command Code/Venice 行重复且 Command Code 只写 `web`；以 `CommandCodeProviderDescriptor.swift:62-96`（`auto/api/web`）为准。
- 数量快照：显式写 `sourceModes` 的 descriptor 文件 59 个（web 33 / api 34 / cli 16 / oauth 6），其余用默认值；`local` 作为 `ProviderFetchKind.localProbe`（`ProviderFetchPlan.swift:314-321`）。

## 4. 链路：凭据 → 请求 → 解析 → 缓存 → 降级

| 阶段 | 机制 | 证据 |
| --- | --- | --- |
| 凭据 | 🔑 config `providers[].apiKey`/env/tokenAccounts；🍪 `cookieSource(auto\|manual\|off)` + `cookieHeader` + 浏览器导入；🖥 CLI 登录文件只读；🔓 OAuth/设备流；Keychain 存 cookie 缓存与 OAuth（service `com.steipete.codexbar.cache`） | `docs/configuration.md:15,155-187`；`KeychainCacheStore.swift:44` |
| 凭据解析 | `ProviderCredentialAdapter` 统一：config→env 投影、token 解析、多账号注入、缺失凭据提示；provider 自己声明 env 别名与作用域 | `docs/provider.md:76-83`；`DeepSeekProviderDescriptor.swift:5-31` |
| 请求 | 🛰 策略收 `ProviderFetchContext`；HTTP 经 `ProviderHTTPClient`（代理、同源重定向/凭据策略）；🖥 PTY/subprocess；少量 WebView scrape；host API 白名单 | `docs/provider.md:181-199`；`ProviderFetchPlan.swift:21-102` |
| 解析 | 🧮 策略把响应归一成 `UsageSnapshot`；未知/缺失保持 absent，绝不造 0；解析失败进分类错误 | `UsageFetcher.swift:170-216`；`docs/provider.md:274-280` |
| 缓存 | 🗂 Keychain cookie 缓存；`~/Library/Application Support/com.steipete.codexbar/history/<provider>.json` 计划利用率；dashboard 缓存；TS 转译缓存 `~/Library/Caches/CodexBar/plugins`；插件 `ctx.cache`（内存，TTL≤24h）/`ctx.storage` | `PlanUtilizationHistoryStore.swift:338-344`；`UserProviderPlugins.swift:266-274`；`docs/plugins.md:358-365,626-630` |
| 刷新 | Manual / 1m / 2m / 5m / 15m / 30m / Adaptive；Adaptive 为 2–30 min 纯函数（低电量/热状态、最近菜单交互、最近编码活动）；同一时刻只跑一批 | `docs/refresh-loop.md:11-50,93-100` |
| 降级 | 策略默认 `shouldFallback=false`（失败即给精确错误）；`auto` 在策略级决定是否前进；瞬时网络失败保留上次快照与原时间戳；认证失效清空；取消不重试 | `ProviderFetchPlan.swift:341-343,395-462`；`docs/refresh-loop.md:25-34` |

管道选择逻辑：

```mermaid
flowchart TD
    S["resolveStrategies(context)<br/>按 sourceMode + 设置/环境拼列表"] --> N{"还有下一个策略 ?"}
    N -->|"否"| X["上抛最后一次可用错误<br/>或 NoAvailableFetchStrategy"]
    N -->|"是"| A{"isAvailable(context) ?"}
    A -->|"否"| K["记录 skipped"] --> N
    A -->|"是"| F["fetchWithOneClassifiedRetry(s)"]
    F -->|"成功"| OK["记录 succeeded<br/>返回结果"]
    F -->|"抛错"| E{"任务被取消 ?"}
    E -->|"是"| CE["立即失败<br/>不 fallback、不重试"]
    E -->|"否"| FB{"shouldFallback(e) ?"}
    FB -->|"否"| UP["直接上抛错误"]
    FB -->|"是"| K2["记录 failed"] --> N
```

- CLI 一次最多并发 3 个 provider，文本/JSON 保持选择顺序，单个失败不影响其他（`docs/cli.md:131-134`）。
- 多账号：`selectedTokenAccountID` 进入上下文，账号级结果/错误独立；浏览器 profile 与 API key 绑定指纹，防止跨账号复用。

## 5. 窗口与额度归一化

| 形态 | 模型与规则 | 图标 |
| --- | --- | --- |
| 窗口 | `RateWindow{usedPercent, title, windowMinutes, resetsAt, resetDescription, quotaLimit, quotaUnit, nextRegenPercent, isSyntheticPlaceholder}`；`primary/secondary/tertiary` + `extraRateWindows[]`（命名、`usageKnown=false` 只给重置时间） | 🧮 `UsageFetcher.swift:3-26,125-167` |
| 语义 | 5h=300、7d=10080、月用 30d 哨兵再按日历推断；百分比默认 clamp 0–100，插件可显式 `preserve-overage`；未知窗口显示不可用而非 0% | `ProviderDescriptor.swift:219-224,263`；`docs/plugins.md:717-722` |
| 余额 | `ProviderCostSnapshot{used, limit, currency, period, balance}`；`balanceOnly` provider 不画百分比表、菜单指标仅 Automatic；DeepSeek 显式 `balanceOnly: true` | `UsageFetcher.swift:170-216`；`ProviderDescriptor.swift:402`；`DeepSeekProviderDescriptor.swift:81` |
| 成本历史 | `costUsage` 本地日志扫描（Codex/Claude/OpenCode Go 等）；recorded/estimated/unpriced 分开；`dataConfidence: exact\|estimated\|percentOnly\|unknown` | `ProviderIdentitySnapshot.swift:49-54` |
| 来源 | 结果带 `sourceLabel`/`strategyKind`（api/web/oauth/cli/local…），CLI/JSON 透出，回答「数据从哪来」 | `docs/providers.md:15-16`；`ProviderFetchPlan.swift:104-138` |
| 身份 | 邮箱/组织/计划/loginMethod 严格按 provider 隔离，禁止跨 provider 借用 | `docs/provider.md:24,274-275` |

## 6. 供应商支持矩阵（8 组 → 11 个注册 id）

| 名称（provider id） | 凭据 | 能读到（窗口 / 余额 / 用量） | 关键接口 / 源码位置 | 状态 |
| --- | --- | --- | --- | --- |
| DeepSeek（`deepseek`） | 🔑 config/env/tokenAccounts；◐🍪 platform `userToken`（Chromium localStorage，仅明细） | 余额（paid/granted 拆分）；🍪 可加 30d 成本与 token 明细；无 5h/周窗口 | `GET api.deepseek.com/user/balance`；`platform.deepseek.com/api/v0/usage/by_api_key/*`；`DeepSeekProviderDescriptor.swift:134-162` | ✅ 余额；◐ 明细需 🍪；⚠️ 私有接口 |
| GLM / z.ai（`zai`） | 🔑 config/env（`Z_AI_API_KEY`）；CN 另认 `BIGMODEL/ZHIPU/...` 与密钥文件；Team 用 tokenAccounts + Organization/Project | Coding Plan 5h/周 + MCP；小时/日模型 token；◐ CN 预付余额（国际 z.ai 余额未验证） | `GET /api/monitor/usage/quota/limit`；`zai.js`；`ZaiProviderDescriptor.swift:116-118` | ✅ 仅 🔑（❌ 无 cookie）；◐ 余额 |
| Kimi Code（`kimi`） | 🔑 Kimi Code API key → 🖥 `~/.kimi-code/credentials/kimi-code.json` → 🍪/手动 `kimi-auth` 或 `access_token` | 5h 限流 + 周配额（按会员）；月 Total 池（API 或 web）；赠金余额 | `GET api.kimi.com/coding/v1/usages`；web `BillingService/GetUsages`；`KimiProviderDescriptor.swift:160-171` | ✅ 三形态；⚠️ 月池常需 🍪 |
| Moonshot / Kimi Open Platform（`moonshot`） | 🔑 API key（可选 region: moonshot.ai / moonshot.cn） | 余额（USD/CNY；voucher/cash，负现金显示欠费）；无窗口 | `GET /v1/users/me/balance`；`moonshot.ts`；`docs/moonshot.md:28-48` | ✅ 仅 🔑 |
| OpenRouter（`openrouter`） | 🔑 API key + 可选 Management key（Activity） | key 限额/剩余、credits 余额；管理 key（或主 key 被识别为管理 key）→ 30 天 Activity（token/请求/模型） | `/api/v1/key`、`/api/v1/credits`、`/api/v1/activity`；`openrouter.js`；`OpenRouterProviderDescriptor.swift:13-36` | ✅ 仅 🔑；⚠️ Activity 需管理 key |
| Alibaba Coding Plan（`alibaba`） | 🍪 console（自动/手动）为基线；🔑 API key 为次选 | 5h/周/月配额、plan 名 | console RPC `queryCodingPlanInstanceInfoV2`；`AlibabaCodingPlanProviderDescriptor.swift:73-100` | ✅ 双形态；⚠️ CN API key 可能 `ConsoleNeedLogin` |
| Alibaba Token Plan（`alibabatokenplan`） | 🖥 Bailian `bl` CLI（Team 需只读 AK/SK）或 🍪；可手动 cookie | Team credit 池；Personal/Solo 5h/7d/月；到期时间 | `bl token-plan list-seats --output json`、`bl console call .../usage`；`docs/alibaba-token-plan.md:69-86` | ✅ 双形态；⚠️ 实时鉴权未进自动测试 |
| Qwen Cloud（`qwencloud`） | 🍪 only（国际 `home.qwencloud.com`） | Team credit 池 + Individual 5h/周/月；计划层级与额度 | `personal/api/v2/usage|subscription|quota-config`；Team 走 `GetSeatSubscriptionSummary`；`docs/qwen-cloud.md:49-84` | ◐ 仅 🍪；Team 仅单订阅组 |
| OpenCode Go（`opencodego`） | 🔑 API key / 🍪 cookie / 🖥 OpenCode CLI 登录（OAuth，SQLite v2 或 legacy auth.json，只读） | 5h/周/月；Zen 余额；本地 SQLite 成本（估算，`~` 标注） | `GET opencode.ai/zen/go/v1/usage`；Console `go/status`、`billing/status`；`opencode.db`；`OpenCodeGoProviderDescriptor.swift:140-159` | ✅ 三形态；◐ 无凭据时仅本地估算 |
| Command Code（`commandcode`） | 🔑 `user_...` key 或 🍪 better-auth session（自动/手动/saved accounts） | 5h+周 rolling；月 USD credits 用量/额度/剩余/周期重置 | `/alpha/billing/*`（key）、`/internal/billing/*`（cookie）；`CommandCodeProviderDescriptor.swift:62-96` | ✅ 双形态；◐ Widget 尚未开放；⚠️ 不读 `cmd login` 的 auth.json |
| Ollama（`ollama`） | 🔑 API key（内嵌 `ollama-api.ts`）；🍪 settings 页（原生抓取） | 月 included allowance/已用/剩余、purchased credit；旧 session/weekly；◐ 新页面无百分比只有金额 | `GET ollama.com/api/balance`；`ollama.com/settings`；`OllamaProviderDescriptor.swift:104-141` | ✅ 🔑 + 🍪；⚠️ HTML 解析易变 |

- 全量 119 家策略顺序见 `docs/providers.md:76-167`；`docs/providers.md:11` 明示「Some companies expose multiple surfaces」（如 `opencode` vs `opencodego`、`alibaba`/`alibabatokenplan`/`qwencloud`）。
- 凭据种类覆盖面：🍪 浏览器/手动（大量 To C 控制台）、🔑 API key、🖥 CLI 登录态（Codex/Claude/Kimi/Kiro/OpenCode/Command Code 邻近）、🔓 OAuth（Claude/Codex/Gemini/Vertex/Copilot/设备流）、本地文件/XML/SQLite（JetBrains/Windsurf/Pi/OpenCode Go）。

## 7. 八组关键限制

- **DeepSeek**：API key 只能读余额；窗口级用量与明细必须平台会话（Chromium localStorage 的 `userToken`），且被标记为私有接口 ⚠️；明细与余额并发、最多等 5s，失败只降级明细；余额不可得与 0 余额分开处理（`docs/deepseek.md:110-121`）。
- **GLM / z.ai**：仅 API token，❌ 无浏览器 cookie；Global 与 BigModel CN 的 key 不可混用，Team 必须 `organizationId`+`workspaceID`（缺失时 API 成功但空限额）；5h 重置时间超过 5h+1min 的会被丢弃而不是猜时区（`docs/zai.md:12-27,83-100,148-156`）。
- **Kimi**：四形态并存，优先级 API key → CLI 凭据 → web；CLI 凭据只读、绝不刷新/回写（否则会打断 CLI 轮换）；API key 读不到会员月池，月 Total 常需 web；区域（`kimi.com`/`kimi.ai`）决定凭据与主机，不可混（`docs/kimi.md:85-105,194-208,307-313`）。
- **Moonshot**：仅余额，无窗口、无 OAuth/cookie；region 切换不会把旧 key 发到另一主机；金额不做汇率换算（`docs/moonshot.md:28-48`）。
- **OpenRouter**：只有 key；余额 = `total_credits - total_usage`，与 key 限额（消费上限）强分开显示；Activity 需要 Management key；每项可选请求 4s 预算，失败不掩盖可用数据（`docs/openrouter.md:58-73,99-108`）。
- **Qwen / Alibaba**：三个 id 拆开——Coding Plan 以 console cookie 为基线，CN 上 API key 仍可能返回 `ConsoleNeedLogin`；Token Plan 先 🖥 `bl` CLI 再 cookie，Team 需只读 AK/SK；Qwen Cloud 只有 cookie、❌ API key/成本/状态轮询，Team 只支持单订阅组（`docs/alibaba-coding-plan.md:43-46`；`docs/alibaba-token-plan.md:95-100`；`docs/qwen-cloud.md:77-84`）。
- **OpenCode Go**：本地 SQLite 历史可独立给出 5h/周/月估算（$12/$30/$60 固定分母，`dataConfidence: estimated`），不能当账户配额；CLI 登录凭据只读且需 OpenCode 侧续期；有手动 cookie/selected account/workspace 时不再借用 CLI 登录（`docs/opencodego.md:24-53`；`docs/opencode.md:123-140`）。
- **Command Code**：API key 路径即 `cmd` CLI 用的 `/alpha/billing/*`，但 CodexBar 不读 `cmd login` 的 `auth.json`；月额度来自 `monthlyCreditsGranted`，订阅查询失败时保留内存里的 plan 且不落盘；自动浏览器导入仅 macOS，Linux 只能手动 cookie（`docs/command-code.md:29-55,76-88`）。
- **Ollama**：新 settings 页只有钱包数字（余额/已用/补货目标），不再有百分比，此时只出 details 不造配额条；`401/403` 明确作废 API key；重定向到 `/signin`/WorkOS 视为会话过期；旧的 session/weekly 响应仍兼容（`docs/ollama.md:11-24,45-60`）。

## 8. 错误分类、限流与降级语义

| 层 | 语义 | 证据 |
| --- | --- | --- |
| 策略分类错误 | `authenticationExpired / missingCredential / permissionDenied / rateLimited / providerUnavailable / parseFailure / networkFailure / apiFailure`；`retryAfterSeconds` 被 clamp ≤10s；有值时管道等一次再重试一次 | `ProviderFetchPlan.swift:282-312,494-513` |
| 诊断类别 | 对外只给安全描述：`auth / network / api / parse / configuration / unknown` 六类 + 固定文案，不含响应体/头 | `ProviderDiagnosticExport.swift:355-422` |
| HTTP 重试 | 默认非 2xx 报错；408/429/500/502/503/504 自动重试一次（`Retry-After` 或 1s，≤10s）；插件可对 GET 点名 `transientIdempotent`；POST/TLS/离线/取消失败不重试 | `docs/plugins.md:305-308,391-396` |
| 超时/上限 | 插件单请求 1–90s（默认 15s）；内嵌运行时 watchdog 20s；响应上限：用户插件 1 MiB、内嵌 5 MiB；超时/取消废弃 worker，下轮重建 | `docs/plugins.md:300-301`；`ProviderPluginRuntime.swift:19-20,240-269` |
| 抖动容忍 | 已有旧数据时首次失败先不报（`ConsecutiveFailureGate`），连续失败才上屏；瞬时传输错误保留旧快照+原时间；认证/账号切换则失效 | `UsageStoreSupport.swift:53-70`；`docs/refresh-loop.md:25-34` |
| 状态 | Statuspage `/api/v2/status.json` 或 Google Workspace incidents（Gemini）；只有链接的 provider 只展示不轮询；状态与配额刷新互不阻断 | `docs/status.md:11-25,32-34` |
| 取消 | 管道每步 `Task.checkCancellation`；取消不落 fallback、不重试；并发刷新合并，全局只跑一批 | `ProviderFetchPlan.swift:401-413,447-449` |

## 9. 插件脚本与会话/权限边界

| 边界 | 机制 | 证据 |
| --- | --- | --- |
| 载体 | 本地单文件 JS/TS，≤1 MiB；无目录/远程目录、无 import、不下载资源；`defineProvider` 只能调用一次；id 不得与内置/其他插件冲突 | `docs/plugins.md:11-17,186-236`；`UserProviderPlugins.swift:343-381` |
| 运行时 | QuickJS 默认（堆 64 MiB、栈 2 MiB、20s 中断），macOS 可回退 JavaScriptCore；无 Node/browser 全局、无 `fetch`/定时器/`require`/`process`/fs | `docs/plugins.md:269-273,425-433`；`ProviderPluginRuntime.swift:302-326` |
| 网络 | manifest 声明 1–16 个 origin（HTTPS；loopback/私网 HTTP 需 typed 审批）；宿主注入认证头，脚本不能覆盖；重定向拒绝；响应 ≤1 MiB；无 cookie/凭据/URL 缓存的临时会话 | `docs/plugins.md:213-251,391-396`；`ProviderPluginManifest.swift:56-71` |
| Cookie 会话 | 声明 `browser-cookies` + 域名；🍪 值由宿主保留 opaque 引用，脚本只见 `id/source/origin`；`headerEcho`、ranked/selected-profile 等策略只给内嵌插件；浏览器 cookie 插件仅 App 可用、CLI fail-closed | `docs/plugins.md:235,253-263,663-664,724-783` |
| 审批 | 安装→校验 manifest→审批页列 origin/auth/capability/secret 名；实例 ID/域名/auth 头/cookie 域变更即旧审批失效；记录在 `~/Library/Application Support/CodexBar/plugin-approvals.json` | `docs/plugins.md:646-656`；`UserProviderPlugins.swift:84-153` |
| 存储 | 明文 `plugin-storage/<id>.json`（原子写 0600、跨进程锁、≤64 键/64 KiB）；秘密只进 secure settings；`persist` 只允许 descriptor 授权字段（Fireworks 专例） | `docs/plugins.md:360-365,409-416,589-613` |
| 能力面 | `ctx.http.*`（GET/POST/form/可选并发）、`ctx.browser.sessions`、`ctx.html`、`ctx.jwt.decode`、`ctx.date/format`、`ctx.cache/storage`、`ctx.fail.*`；`ctx` 只在 `fetchUsage` 存在 | `docs/plugins.md:267-389` |
| 排除面 | 用户插件不参与 Widget、状态源、token accounts、OAuth、浏览器自动化、本地成本扫描；只能渲染通用快照与 details | `docs/plugins.md:688-692` |
| 设计目标 | 「一个文件夹 = descriptor+策略，一个实现 = 只放 UI 钩子」；架构门禁测试对散落的 provider 字面量做词法扫描，防漂移 | `docs/provider.md:11-17,98-122,201-209` |

## 10. 对 DSH 后端抓取的参考要点（仅设计启发）

1. **描述符 + 有序策略 + attempts[]**：来源可解释（`sourceLabel` 透出到 CLI/JSON），失败时每步有 skipped/failed；新增供应商只交一份 descriptor，不在核心加分支。
2. **显式错误分类与「未知≠0」**：8 类策略错误 + 6 类安全诊断；缺失窗口/余额保持 absent 并带 `usageKnown`/`dataConfidence`；认证失效清空，瞬时失败保留旧值+原时间。
3. **把安全边界放在宿主**：固定注入 header、拒绝重定向、请求超时与响应上限、watchdog、secret 脱敏；脚本拿不到 cookie 与密钥值，只拿 opaque 会话。
4. **凭据/账号作用域隔离**：provider 级凭据与账号级 token（含浏览器 profile 指纹绑定）；导入前先验归属，失败不借用别的账号数据。
5. **缓存分层且区分估算**：插件内存缓存 TTL≤24h、磁盘 plan-history JSON、Keychain 会话缓存；本地估算显式标 `~` 与 confidence，不冒充账户配额。
6. **扩展用「声明 + 审批」而非自由脚本**：本地单文件、声明 origin/auth/cookie 域/能力，审批绑定内容变化即失效；1 MiB/20s/64 MiB 等上限由宿主强制。
7. **托管中转/聚合另设门槛**：要求可识别运营主体、可验证的转售授权与公开运营记录，避免把信任边界推给用户（`docs/provider.md:282-292`）。

## 11. 证据清单

- `README.md:1-26,54-66,93-215,239-253,309-311,346`
- `LICENSE`、`version.env`；`Integrations/Linux/README.md:1-6`
- `docs/architecture.md:10-31`、`docs/provider.md:26-122,168-209,274-316`、`docs/providers.md:11-22,76-167`
- `docs/plugins.md:11-17,186-273,305-389,391-416,646-692,717-783`、`docs/plugin-conversion-matrix.md:20-62`
- `docs/refresh-loop.md:11-50,93-100`、`docs/configuration.md:15-26,155-187`、`docs/status.md:11-34`、`docs/cli.md:131-134`
- `Sources/CodexBarCore/Providers/Providers.swift:21-141`、`ProviderManifest.swift:7-127`、`ProviderDescriptor.swift:353-492`、`ProviderFetchPlan.swift:282-333,395-462`
- `Sources/CodexBarCore/UsageFetcher.swift:3-26,125-216`、`ProviderIdentitySnapshot.swift:49-54`、`ProviderDiagnosticExport.swift:355-422`
- `Sources/CodexBar/Providers/Shared/ProviderCatalog.swift`、`ProviderImplementationManifest.swift`、`Sources/CodexBar/UsageStore/UsageStoreSupport.swift:53-70`
- `Sources/CodexBar/PlanUtilizationHistoryStore.swift:338-344`、`Sources/CodexBarCore/KeychainCacheStore.swift:44`
- `Sources/CodexBarCore/Plugins/PluginProviderSpec.swift:100-143`、`ScriptFetchStrategy.swift:11-161`、`ProviderPluginManifest.swift:56-102`、`ProviderPluginRuntime.swift:19-20,240-326`、`UserProviderPlugins.swift:84-153,263-381`
- 8 家 provider 文档：`docs/deepseek.md`、`docs/zai.md`、`docs/kimi.md`、`docs/moonshot.md`、`docs/openrouter.md`、`docs/alibaba-coding-plan.md`、`docs/alibaba-token-plan.md`、`docs/qwen-cloud.md`、`docs/opencode.md`、`docs/opencodego.md`、`docs/command-code.md`、`docs/ollama.md`
- 8 家 descriptor：`Sources/CodexBarCore/Providers/{DeepSeek,Zai,Kimi,Moonshot,OpenRouter,Alibaba,QwenCloud,OpenCodeGo,CommandCode,Ollama}/*ProviderDescriptor.swift`
