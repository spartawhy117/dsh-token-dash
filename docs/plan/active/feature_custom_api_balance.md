# 自定义 API 余额自动接入（DSH 自定义 Provider → Sub2API）

> 状态：待归档<br>
> 创建时间：2026-12-14<br>
> 更新时间：2026-12-15<br>
> 重开原因：桌面端当前第三方路由未显示余额，见 §九 Issue #1。保留 2.7.0 发布与原验收记录。<br>
> 关联逻辑根：dsh-token-dash（index.js / src/adapters.js / src/quota-sources.js / src/store.js / src/core.js）<br>
> 排查日志前缀：[TD:adapter]<br>
> 关联资料：[design.md](../../design.md)（§第三方接入与扩展边界）、[feature_third_party_provider_pricing.md](../archived/feature_third_party_provider_pricing.md)（BND-12 不读 baseURL）、[feature_ollama_subscription.md](../archived/feature_ollama_subscription.md)（余额快照形态）

## 〇、前置依赖 / 代码探查事实

### 已明确

- 当前安装为 DSH 0.3.0-rc.1，插件为 2.6.2；用户截图中的“自定义模型 API”表单写入 DSH 的 llm-pi-ai 设置命名空间，路由配置位于 providers.<Provider ID>。（来源：DSH 代码探查 dsh-client-ui-settings-models/src/client/CustomProviderCard.tsx、dsh-llm-pi-ai/src/config.ts）
- 该配置对象包含 displayName / api / baseURL / apiKeyEnv / models；API Key 不写入配置，而是写入宿主 credentials，配置只记录引用名 apiKeyEnv；当用户直接填 Key 时，页面按 <ROUTE>_API_KEY 派生引用并回写 apiKeyEnv。（来源：dsh-client-ui-settings-models/src/client/CustomProviderCard.tsx、store.ts）
- providers 在 pi-ai 适配器 Config 中声明为 Volatile，因此 settings 服务的 describe({ redactSecrets: true }) 会返回该字典；llm-pi-ai 描述符的 value.providers[route] 可读出 baseURL 与 apiKeyEnv。settings 是宿主服务名，SettingsDescriptor 含 ns / value / base / user / secrets。（来源：dsh-settings/src/index.ts、dsh-settings/src/schema.ts）
- ctx.llm.listProviders() 只返回 { id, name }；ctx.llm.listConfigurableProviders() 返回 settingsNs / settingsPath / declared / defaultBaseURL，但不含用户保存的 baseURL 与 apiKeyEnv。因此“零配置”必须额外读取 settings 描述符，不能只靠 LLM 目录。（来源：dsh-llm/src/types.ts、src/index.ts）
- 插件官方 9 家中已有余额/配额源的继续走原链路（Qwen 仍仅本地用量）；缺的只是“自定义 API”这一路。第三方 provider 链路只有“本地按模型名计价”：PROVIDER_SOURCES 固定 9 家官方源，readProviders() 只遍历该表；自定义 provider 不会触发任何余额请求，也不读 baseURL / Key。归档 plan 的 BND-12 明确写着“不读 baseURL / 域名指纹”。（来源：src/quota-sources.js、src/adapters.js、feature_third_party_provider_pricing.md）
- 现有余额快照由 ProviderSnapshot.balance 承载，buildSummary() 会把快照的 name / currency / balance 合并进 provider 卡；因此“把余额挂到现有卡上”不需要新增 VM 表。（来源：src/core.js、src/adapters.js）
- 自定义第三方 API 在 DSH 里是 API 路由；token-dash 对未知 provider 的 providerKind 兜底为 api。P1/P2/P3 都只消费 VM 里的 provider.balance：P3 API 卡始终显示，P1/P2 仅在自定义 provider 成为当前 provider 时显示；现有 showBalance 默认 true。因此 P1/P2/P3 布局不需要改；唯一需要改的是 balanceText 的余额币种来源一行（见 §2.4，已确认）。余额读到就显示，读不到保持 —；-1 不进入 VM，也不显示 -1。
- Sub2API 标准余额接口为 GET {base}/v1/usage，Bearer 鉴权；响应至少包含 mode（quota_limited / unrestricted）与 remaining / quota.remaining / balance 之一；unit 为 USD，isValid 表示 Key 是否可用。（来源：Sub2API 网关路由 gateway.go、gateway_handler.go 与公开用量文档）
- 现有凭据读取只走 ctx.credentials.resolve(name)；插件不读 .credentials.yaml、不读环境变量、不读 profile 文件。（来源：src/adapters.js、AGENTS.md §7）

### 待对齐

- ctx.get('settings') 在第三方 Host 插件中是否始终可取得，以及 settings.describe() 是否在 Models 页尚未打开时也包含 llm-pi-ai 条目；需在当前 desktop profile 实机验证。若服务不可用，本计划退化为“不自动接入”，不回落读 profile YAML。
- 自定义 provider 也可能通过独立 @deepseek-ai/dsh-llm-pi-ai/provider 行写入，此时配置在行自己的 settingsNs 而非 llm-pi-ai.providers；MVP 先只覆盖截图中的“自定义模型 API”路径，行配置作为 P2 兼容项。
- baseURL 可能以站点根、/v1 或带路径前缀的形式保存；URL 归一化需用真实配置核对。
- 当前是否有用户实际使用非 Sub2API 的自定义 provider（负缓存与静默策略需真机观察）。
- 余额币种显示：标准 Sub2API 固定 USD；但现有 balanceText 用 provider.currency 而不是 balance.currency。若自定义 provider 本地计价是 CNY，直接挂 USD 余额会显示成 ¥。已拍板：允许只改 balanceText 的币种来源一行（balance.currency ?? provider.currency），不改布局。

## 一、需求

| ID | 优先级 | 需求 / 边界 / 风险 | 成功信号 |
|---|---|---|---|
| REQ-01 | P0 | 用户已按截图配置自定义 API 时，插件自动复用其 Provider ID、baseURL 与 apiKeyEnv，不要求用户在 token-dash 再填 URL 或 Key | 不改任何 token-dash 设置，重启后卡片出现余额 |
| REQ-02 | P0 | 自动探测 GET {base}/v1/usage，只解析余额/额度：balance、quota.remaining、remaining | quota_limited / 订阅 / 钱包三种响应均能显示正确金额 |
| REQ-03 | P0 | 余额只经现有 VM 的 provider.balance 显示；P1/P2/P3 布局不改；允许 balanceText 的余额币种来源一行（已确认），不改四格合计与本地计价 | P3 API 卡余额位出现数值；P1/P2 在当前 provider 命中时出现；布局 diff 为空 |
| REQ-04 | P0 | 只处理非官方自定义 provider；官方 9 家继续走原固定源 | 官方卡余额与窗口无回归 |
| REQ-05 | P0 | 探测失败静默降级并按错误类型退避，不把非 Sub2API 站点刷成“查询失败” | 404/HTML/401 后不反复请求，卡片仍在、余额位 — |
| REQ-06 | P1 | 远端用量（usage / daily_usage / model_stats）不进入本地账本 | daily.json、预算、四格合计不变 |
| REQ-07 | P1 | 边界：remaining=-1、isValid=false、unit 非 USD 都按确定性失效处理，清空该源余额；现有渲染显示 —，禁止显示 -1；不新增 UI 文案分支 | 单测覆盖解析与快照，UI 不出现 -1 |
| BND-01 | 边界 | 不引入 provider 插件系统；仍为“源 + 解析器”收敛 | 不新增 per-provider 分支文件 |
| BND-02 | 边界 | 不接 /v1/usage/records，不拉远端请求明细，不做分页 | 代码中无 records 请求 |
| BND-03 | 边界 | 只经宿主 settings / llm / credentials 服务读取；不读 profile YAML、不读凭据文件 | 代码中无文件路径读取 |
| BND-04 | 边界 | MVP 不新增用户配置 UI；自动发现失败即跳过 | 设置区仍保持现有行数 |
| BND-05 | 边界 | 不换算币种；Sub2API 固定 USD，其他 unit 标不支持 | 非 USD 不显示为 CNY |
| BND-06 | 边界 | P1/P2/P3 布局不改；除 balanceText 余额币种一行外不改 client.js（已确认）；不调整 showBalance 默认值 | 布局无 diff；仅一处货币来源改动 |
| RSK-01 | 风险 | settings 服务不可用或描述符不含目标条目 | 降级为不接入，日志只记一次，无崩溃 |
| RSK-02 | 风险 | 非 Sub2API 站点也暴露 /v1/usage，误解析成余额 | 严格签名；不匹配即负缓存，不显示数值 |
| RSK-03 | 风险 | 自定义 baseURL 被用于 SSRF 或 Key 外发 | 只请求该 provider 自己的 baseURL；禁重定向、挡元数据地址、不记 Key |
| RSK-04 | 风险 | apiKeyEnv 缺失或派生名不一致，取不到 Key | 按页面同一规则派生 <ROUTE>_API_KEY；仍取不到则跳过 |
| RSK-05 | 风险 | 多个自定义 provider 共用 Key / URL，重复探测或缓存串味 | 缓存按 providerId + baseURL + ref 失效；并发上限 3 |
| RSK-06 | 风险 | settings 变化后仍用旧余额 | 每次刷新比对 baseURL/ref；变化即清该 source 缓存 |

## 二、设计方案

### 2.0 处理结论

| 项 | 结论 |
|---|---|
| 之前 | 官方 9 家中已有余额/配额源的继续走原链路（Qwen 仍仅本地用量）；自定义 API provider 没有余额链路，只按模型名本地计价。 |
| 这次 | 不改官方源；新增一条“自定义 API 余额”路径：读 DSH 已保存的 baseURL + apiKeyEnv，探测 Sub2API GET {base}/v1/usage，成功则挂到现有 API 卡。 |
| 币种 | 标准 Sub2API 固定 USD（unit / quota.unit / *_usd）；没有 RMB 选项；unit 为 CNY/RMB 视为非标准，判不支持，不做汇率换算。 |
| 为什么用探测 | DSH 的自定义 API 可能是任意 OpenAI 兼容站，URL 不能证明它是 Sub2API；只有响应里的 mode + 余额字段能证明，所以先请求一次并做严格签名。 |
| 探测失败 | 404 / HTML / 字段不符 / 401 都静默跳过并负缓存，不把非 Sub2API 站点刷成“查询失败”，也不要求用户额外配置。 |
| 不做什么 | 不改 P1/P2/P3 布局；除余额币种一行（已确认）外不改 client.js；不接 usage/records、不读 profile 文件、不替换官方余额源。 |

### 2.1 结构

**现状（自定义 provider 只有本地记账）**

~~~mermaid
sequenceDiagram
  participant DSH as DSH 宿主
  participant TD as token-dash Host
  participant SRC as 固定 9 家源
  participant UI as 看板

  DSH->>TD: session/event（provider=acme-gateway）
  TD->>TD: ingest → daily.json
  TD->>SRC: readProviders()
  SRC-->>TD: 官方余额/窗口（不含 acme-gateway）
  TD->>TD: buildSummary()
  TD-->>UI: acme-gateway 卡（仅本地 Tokens/费用）
~~~

~~~mermaid
flowchart TD
  A["provider 事件 / 已配置路由"] --> B{"是官方 9 家？"}
  B -->|是| C["固定源查询余额/窗口"]
  B -->|否| D["按模型名本地计价"]
  C --> E["provider 卡"]
  D --> E
  E --> F["无余额位（—）"]
~~~

**目标（零配置读取自定义 provider 的 Sub2API 余额）**

~~~mermaid
sequenceDiagram
  participant TD as token-dash Host
  participant SET as DSH settings
  participant LLM as DSH llm
  participant CR as DSH credentials
  participant S2 as 自定义 Provider / Sub2API

  TD->>LLM: listProviders()
  LLM-->>TD: 活跃路由（id/name）
  TD->>SET: describe({redactSecrets:true})
  SET-->>TD: llm-pi-ai.providers.<route>（baseURL/apiKeyEnv）
  TD->>CR: resolve(apiKeyEnv 或派生名)
  CR-->>TD: Key
  TD->>S2: GET {baseURL}/v1/usage（Bearer）
  S2-->>TD: {mode, remaining/quota/balance, unit}
  TD->>TD: parse → balance 快照 + 缓存
  TD-->>TD: buildSummary() 合并同 id
  Note over TD: 现有 provider 卡显示余额；不新增表
~~~

~~~mermaid
flowchart TD
  A["活跃自定义路由"] --> B{"官方/别名？"}
  B -->|是| X["跳过，走固定源"]
  B -->|否| C{"settings 可读？"}
  C -->|否| X2["跳过（日志一次）"]
  C -->|是| D{"profile 有 baseURL 且 Key 可取？"}
  D -->|否| X3["跳过（不显示错误）"]
  D -->|是| E["GET {base}/v1/usage"]
  E --> F{"200 + Sub2API 签名？"}
  F -->|否| G["负缓存 24h / 按错误退避"]
  F -->|是| H["解析余额"]
  H --> I{"amount 有效？"}
  I -->|否| G
  I -->|是| J["balance 快照"]
  J --> K["按 id 合并进 provider 卡"]
~~~

读法：目标链路只增加“发现 → 探测 → 解析 → 合并”一段；本地 ingest / buildSummary 的用量口径不变。P1/P2/P3 无新分支：P3 API 卡始终消费 provider.balance，P1/P2 只在自定义 provider 成为当前 provider 时显示；showBalance 默认 true。

| 入口 | 余额显示条件 | 本 feature |
|---|---|---|
| P1 Pill | 当前 provider + showBalance | 不改 |
| P2 浮层 | 当前 provider + showBalance | 不改 |
| P3 整页 API 卡 | 所有 api provider，始终显示 | 不改 |

> P1/P2 只显示“当前 provider”是既有选卡逻辑；自定义 provider 不是当前 provider 时不会强行插入 P1/P2。P3 不受 showBalance 影响，始终显示余额位。

### 2.2 关键签名 / 字段

| 层 | 名称 | 备注 |
|---|---|---|
| 发现 | discoverCustomRoutes(ctx) | 读 llm.listProviders() 与 settings.describe()，返回 { id, name, baseURL, credentialRef }；官方/别名过滤 |
| 探测 | readCustomBalances(ctx, cache) | 每个路由独立请求；返回 ProviderSnapshot[]；失败不抛出到整轮 |
| 解析 | parseSub2ApiBalance(body) | 纯函数；返回 { amount, currency:'USD', status } 或 null；remaining=-1 / isValid=false / 非 USD 返回 null（失效，不生成金额） |
| URL | usageUrl(baseURL) | 纯函数；见 §2.3 拼接规则 |
| 合并 | mergeCustomBalances(providers, balances) | 按 providerId 合并；只补 balance / status / name，不覆盖官方源 |
| 快照 | ProviderSnapshot | { id, name, kind:'api', mode:'api', currency: 本地计价币种（未知 id 默认 CNY，prefs 可覆盖）, balance:{ amount, currency:'USD', status, updatedAt } }；余额币种与 provider 币种分离 |
| 设置 | SettingsDescriptor.value.providers[route] | baseURL、apiKeyEnv、displayName；只读，不写 |
| 凭据 | ctx.credentials.resolve(ref) | ref 来自 apiKeyEnv，缺失时用 deriveKeyRef(route) |

### 2.3 数据约束

| 项 | 规则 |
|---|---|
| provider 白名单 | 只处理 isSupportedProvider(id) === false 的活跃路由；官方 9 家及别名跳过 |
| API 模式 | 未知 provider 默认 api；快照 kind:'api' / mode:'api'；prefs.billingModes 显式覆盖优先，不在本 feature 改 |
| baseURL | 只接受 http/https；去掉末尾 /；拒绝 user:pass@、query、fragment；保留路径前缀 |
| URL 拼接 | 路径以 /v1 结尾 → {base}/usage；否则 → {base}/v1/usage；/v1/ 先去尾斜杠 |
| 凭据引用 | 优先 apiKeyEnv；缺失时按 UI 同规则派生：ROUTE 大写、非字母数字转 _、追加 _API_KEY |
| 币种判断 | 读 body.unit，回退 body.quota.unit；标准 Sub2API 固定 USD；CNY/RMB 是非标准，判不支持，不换算；unit 缺失时仅强 Sub2API 签名可默认 USD |
| 余额优先级 | balance > quota.remaining > remaining；前三者都无 → 不兼容 |
| 确定性失效 | remaining === -1 / isValid === false / 非 USD / 形状不符 → 清空该源余额，现有渲染显示 —；禁止把 -1 写入 balance.amount，也不新增“不限”字段 |
| 瞬时失败 | 网络 / 5xx / 429 → 有旧值保留并标 stale；无旧值时显示 — |
| UI 占位 | — = 无数据/失效；-1 只作为接口哨兵，不进入 VM/UI；没有旧值时保持 —，不刷“查询失败” |
| 缓存 | 成功 60s；404/HTML/形状不符 24h；401/403 1h；网络/5xx 5min；429 用 Retry-After（不少于 10s） |
| 数量/并发 | 最多 5 个自定义 provider；并发探测 3；超时 6s；响应体上限 256KB |
| 安全 | 禁重定向；挡住 169.254.0.0/16 等元数据地址；Key 只进 Authorization 头；响应体不进日志 |

### 2.4 关键陷阱

| 项 | 约束 |
|---|---|
| settings 服务不可用 | 只记一次 adapter.balance.skip，不读 profile 文件，不退化成错误卡 |
| apiKeyEnv 为空 | 自定义表单只留空 Key 时本来就没有引用；派生名取不到即跳过，不误报“余额查询失败” |
| 行配置而非字典 | llm-pi-ai/<id> 的行配置不在 providers 字典；MVP 跳过，后续阶段再按 listConfigurableProviders().settingsNs/settingsPath 读取 |
| baseURL 已含 /v1 | 直接拼 /usage，禁止出现 /v1/v1/usage |
| 非 Sub2API 也有 /v1/usage | 必须同时满足 mode 与余额字段；否则负缓存，不显示数值 |
| 官方别名路由 | 自定义 id 若命中 normalizeProvider 的官方别名，直接跳过，避免覆盖官方余额 |
| 多路由共用 Key/URL | 缓存键含 providerId；请求可按 baseURL + ref 去重，避免同一轮重复 |
| 设置变更 | 每次刷新比对 baseURL / apiKeyEnv；变化即清该 provider 的缓存与负缓存；路由消失时删除 custom:<id>，避免幽灵卡 |
| 429 / 旧值 | 保留上次余额并标 rateLimited，不要闪成“查询失败” |
| 远端用量 | usage / daily_usage / model_stats 不进入本地 daily.json、预算或四格合计 |
| UI 布局不改 | P1/P2/P3 只消费 provider.balance；P3 API 卡始终显示，P1/P2 仅当前 provider；showBalance 默认 true 不动；仅 balanceText 币种来源一行已确认 |
| API 模式 | 自定义第三方 API 默认 api；不生成订阅窗口卡，不把 quota.remaining 当订阅套餐 |
| 余额币种显示 | balanceText 现在用 provider.currency；若本地计价 CNY、余额 USD，会显示 ¥。已拍板：改为 balance.currency ?? provider.currency（一行，布局不动）；不强制 provider.currency=USD，也不跳过 CNY provider |

### 2.5 观测

- 模块：adapter.balance；前缀 [TD:adapter]。
- adapter.balance.probe：provider / ok / mode / errorKind / httpStatus / cached；不记 Key、URL 查询串、响应体。
- adapter.balance.skip：provider / reason（no-settings / no-profile / no-baseurl / no-credential / official）；只在状态变化时记一次。
- adapter.balance.cache：provider / state（ok / unsupported / auth / network）/ until。
- 复用现有 provider.slow 的慢探测归因；自定义余额请求超时计入 slowest。

## 三、实现要点

### 3.0 开发改动总览（已实施）

Issue #1 随 `v2.7.1`（`798f319`）发布，npm latest 已核验。

2026-12-15 · Issue #1 已按宿主目录定位生效行，补充独立注册回归用例。最终安装 `build/dsh-token-dash-2.7.1-local.2.tgz`，已核对 26 个包内文件。

| ID | 类型 | 文件 | 开发改动说明 |
|---|---|---|---|
| CHG-01 | 新增 | src/custom-balance.js | usageUrl / parseSub2ApiBalance / isSub2ApiShape / deriveKeyRef 纯函数 |
| CHG-02 | 修改 | src/adapters.js | discoverCustomRoutes / readCustomBalances / 负缓存 / 合并；readProviders 增加第二阶段 |
| CHG-03 | 修改 | index.js | 传入自定义余额缓存；刷新/设置变化时失效；日志与 slow 归因 |
| CHG-04 | 测试 | test/unit/custom-balance.test.mjs、test/unit/adapters.test.mjs | URL/签名/三 mode/负缓存/官方跳过/无凭据/非 USD |
| CHG-05 | 测试 | scripts/e2e.mjs、tools/mock/fixtures.mjs | 自定义 provider 卡余额、404 静默、无新增设置行 |
| CHG-06 | 文档 | README.md / docs/design.md | 更新第三方接入边界、零配置说明、隐私与限制 |
| CHG-07 | 修改 | client.js | balanceText 余额金额改用 balance.currency ?? provider.currency（一行，已确认；不改布局） |

> 不改 prefs 结构，不新增设置项；client.js 仅 balanceText 币种来源一行已确认；MVP 的目标就是“用户在 DSH Models 页配好即可见”。

> 落地结果：CHG-01/02/03/04/07 已实施；CHG-05 完成 e2e API 鉴权与 DSH 0.3 工作区适配，未新增自定义 provider 专用 fixture；CHG-06 README / design 已补。L1 246 通过，L2 UI assertions passed。

### 3.1 改动清单（已实施）

#### CHG-01 · src/custom-balance.js（新增文件）

- usageUrl(baseURL)：归一化后按 §2.3 拼接。
- parseSub2ApiBalance(body)：只读 balance / quota.remaining / remaining / unit / isValid；返回余额或 null。
- isSub2ApiShape(body)：mode + 余额字段的严格签名；防误判。

~~~js
export function usageUrl(baseURL) {
  let url
  try { url = new URL(String(baseURL).trim()) } catch { return null }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return null
  const path = url.pathname.replace(/\/+$/, '')
  const base = url.origin + path
  return path.endsWith('/v1') ? base + '/usage' : base + '/v1/usage'
}
~~~

#### CHG-02 · src/adapters.js

- discoverCustomRoutes(ctx)：ctx.get('llm')?.listProviders() 取活跃路由；ctx.get('settings')?.describe({ redactSecrets: true }) 取 llm-pi-ai 的 providers；过滤官方与缺字段项。
- readCustomBalances(ctx, cache)：逐路由 resolve 凭据、fetch usageUrl、解析、负缓存；返回快照。
- 自定义缓存键 custom:<providerId>，带 baseURL+ref 签名；路由消失时删除对应键，避免幽灵卡。
- readProviders()：在固定源 Promise.allSettled 之后追加自定义余额结果；只补 balance / name / status，不覆盖官方快照。

~~~diff
-  const results = await Promise.allSettled(PROVIDER_SOURCES.map(async (source) => {
+  const results = await Promise.allSettled(PROVIDER_SOURCES.map(async (source) => {
...
   }))
+  const custom = await readCustomBalances(ctx, cache)
+  out.push(...custom)
   out.misses = misses
~~~

#### CHG-03 · index.js

- refreshProviderCache() 已调用 readProviders；自定义快照由该函数写入同一 providerCache（键 custom:<providerId>，until 按 §2.3）。
- prefs 保存/导入后清缓存；settings/document-updated 或每次刷新比对 baseURL/ref，变化则清对应项。
- 不依赖 logAdapterEvents 的固定 id 分支；新增 adapter.balance.* 日志。

~~~diff
- const data = await readProviders(scoped, prefs, providerCache)
+ const data = await readProviders(scoped, prefs, providerCache)
+ // readProviders 内部已追加自定义余额；缓存键 custom:<id>
~~~

#### CHG-04 · 测试

- 新增 test/unit/custom-balance.test.mjs：URL 归一化、三种 mode、余额优先级、remaining=-1 视为失效、isValid=false、非 USD、非 Sub2API 签名、非法 URL。
- 扩展 test/unit/adapters.test.mjs：无 settings / 无 llm / 无 baseURL / 无凭据 / 官方 id 跳过 / 确定性失效清空旧值 / 瞬时失败保留旧值 / 负缓存 / 429 旧值 / 设置变更失效。
- 扩展 test/unit/core.test.mjs：自定义快照 id/name/currency/kind/mode 进入 buildSummary 后仍为 API 卡。

#### CHG-05 · e2e / fixtures

- tools/mock/fixtures.mjs / scripts/e2e.mjs：注入一个自定义 provider 与余额 fixture，断言 P3 API 卡余额、P1/P2 当前 provider 余额、设置行数不变、无新增表。
- 404 / HTML / 401 fixture：断言不出现“查询失败”刷屏、请求次数受负缓存约束。

#### CHG-06 · 文档

- README.md：在“支持的订阅与 API Key”后补充“DSH 自定义 API 余额”说明与限制（仅 Sub2API /v1/usage、USD、失败静默）。
- docs/design.md：第三方接入边界增加“自动余额源”例外，写明只读 settings 描述符、不读配置文件。

#### CHG-07 · client.js（已确认）

- balanceText 的余额金额改为 fmtMoney(balance.amount, balance.currency ?? provider.currency)，避免 CNY provider 把 USD 余额显示成 ¥。
- 只改货币符号来源，不改 P1/P2/P3 布局、文案或 showBalance 默认值。

### 3.2 实施顺序（开工用）

| 步 | 内容 | 完成判据 |
|---|---|---|
| 1 | 新建 src/custom-balance.js 与纯函数单测 | URL / 三 mode / -1 失效 / isValid=false / 非 USD / 非法 URL 全绿 |
| 2 | src/adapters.js 增加 discoverCustomRoutes / readCustomBalances / 负缓存，并接入 readProviders | mock 单测覆盖 settings 缺失、官方跳过、无凭据、404/HTML、缓存 TTL |
| 3 | index.js 接线缓存、日志与 slow 归因 | 本地启动无异常；日志只有分类，无 Key/body；刷新不产生重复请求 |
| 4 | client.js 加 balanceText 币种一行，补 core/币种 fixture | CNY provider + USD 余额显示 $，不显示 ¥；布局无 diff |
| 5 | e2e fixture 与全量断言 | P3 API 卡显示余额；P1/P2 当前 provider 显示；官方无回归 |
| 6 | 文档与真机验证 | README/design 更新；真实 Sub2API Key 核对金额；settings 服务可用性确认 |

开工结论：文档已确认，按步 1 开始；CHG-04/05 测试随各步补，CHG-07 在步 4 执行。

### 3.3 交付与验证顺序（本轮约定）

| 阶段 | 动作 | 完成判据 |
|---|---|---|
| 文档确认 | 已完成（2026-12-14，A 方案：允许 balanceText 一行） | 本 doc 提交推送 |
| 代码 | 按 §3.2 步 1-6 实现与补测 | 代码完成，布局无 diff |
| L1 | npm test | 全绿 |
| L2 | npm run e2e | 全绿；P3 卡余额、P1/P2 当前 provider 余额、官方无回归 |
| 提交 | git status 仅本次相关文件；commit + push | 提交 SHA 可查，工作区无无关文件 |
| local 包 | 按 dsh-token-dash-release 本地打包流程：确认 base 与下一个 -local.N，更新 package/e2e fixture/CHANGELOG local 块，再跑 npm test + npm run e2e，npm run pack | build/dsh-token-dash-2.7.0-local.1.tgz 已出；desktop profile 已安装，临时 web profile 加载验证通过 |
| 安装验证 | 可选：dsh plugin --profile desktop add build/....tgz，重启后查看自定义 provider 卡 | 卡上显示读取到的余额；确定性失效显示 —；瞬时失败有旧值保留并标 stale |
| 正式发布 | 合并 local 块为 2.7.0，package 改 2.7.0，tag v2.7.0，双 workflow，核验 npm/Release | release 49150181273 / publish 49150181357 success；npm latest 2.7.0；Release body/assets 匹配 |
| 回写 | 更新本 doc §3.0/§5/§九 与 plan 状态 | 状态到“待归档”，记录测试、包路径与发布结果 |

> local 版本号由你确认；本 feature 是新增能力，建议 MINOR（当前正式版 2.6.2 → 2.7.0-local.1）。local 包不 tag、不发布；local 改动是否二次提交由你决定。

## 四、不改动 / 边界

- BND-01：不引入 provider 插件系统；新增逻辑收敛在 custom-balance.js + adapters.js。
- BND-02：不请求 /v1/usage/records，不拉远端用量明细，不分页。
- BND-03：不读 profile YAML、.credentials.yaml、环境变量；只经宿主 settings / llm / credentials。
- BND-04：MVP 不新增 token-dash 设置项或配置 UI。
- BND-05：不换算币种；非 USD 不显示为 CNY。
- BND-06：P1/P2/P3 布局不改；除 balanceText 余额币种一行（已确认）外不改 client.js；showBalance 默认值不动。
- 自定义 provider 默认 API 卡，不生成订阅窗口。
- 不改 daily.json 结构、预算、四格合计、模型明细与本地计价链。
- 官方 9 家的余额/窗口查询链路不变；自定义余额失败不得影响官方源。

## 五、验收要点

正式版 2.7.1 单测 247/247，E2E UI 通过。release `49345561089`、publish `49345561061` 成功，双语说明与归档附件已核验。

Issue #1 · 单测 246 通过、1 跳过、0 失败。E2E UI 通过，未启用自动真实采样。另行复核桌面端非缓存探测成功，余额已显示。

| 项 | 来源 | 验证方式 | 结果 |
|---|---|---|---|
| 自定义 provider 不改 token-dash 配置即可出现余额 | REQ-01 | desktop profile 实机：Models 页建自定义 provider → 重启 → 看板卡显示金额 | 已验证：临时 profile 全链路自动发现并显示余额 |
| 三种 Sub2API mode 解析正确 | REQ-02 | 单测 fixture：quota_limited / 订阅 / 钱包；金额与来源一致 | 单测通过 |
| 余额挂到现有卡，不新增区块/设置行 | REQ-03 / BND-04 | e2e DOM：无新表、P3 API 卡余额位有值；设置行数不变 | 已验证：临时 profile P3 卡显示 $31.82，布局无新表 |
| P1/P2/P3 布局零改动 | REQ-03 / BND-06 | 布局无 diff；P1/P2 当前 provider 命中时显示，P3 始终显示；币种行仅一处 | e2e UI passed；client.js 仅一行 |
| 官方 9 家无回归 | REQ-04 | 既有单测 + e2e 全量通过 | 246 单测通过；e2e UI passed |
| 404/HTML/401 静默并按 TTL 退避 | REQ-05 | 单测调用计数 + 日志时间戳 | 单测通过 |
| 远端 usage 不写入本地账本 | REQ-06 | 对比 fixture 前后 daily.json 与四格合计 | 单测通过；未改账本结构 |
| -1 / 失效 / 非 USD 边界 | REQ-07 | 单测断言不下发金额；UI 显示 —，不出现 -1；无“查询失败”刷屏 | 单测通过 |
| settings 不可用时降级 | RSK-01 | mock 无 settings 服务，插件正常启动、只记一次 skip | 单测通过；e2e 无 skip 日志 |
| 非 Sub2API 的 /v1/usage 不误判 | RSK-02 | 返回无关 JSON / HTML / 404 的 mock，不显示余额 | 单测通过 |
| 自定义 baseURL 安全校验 | RSK-03 | 非法 URL / 重定向 / 元数据地址 mock，拒绝请求 | 单测通过 |
| 设置变更后旧余额不残留 | RSK-06 | 修改 baseURL/ref 后缓存失效，重新探测 | 单测覆盖签名/缓存；真机待验 |
| USD 余额在 CNY 本地计价的 provider 卡显示 $ 而不是 ¥ | REQ-02 / BND-05 | 注入 provider.currency=CNY + balance.currency=USD 的 fixture；断言货币符号为 $ | 已验证：P3 行文本为真实余额 $31.82、本月已花 ¥0.00 |
| 正式发布 2.7.0 | REQ-01 / 全局质量门槛 | tag v2.7.0；双 workflow；npm latest；Release body/assets | 通过：release 49150181273 / publish 49150181357；npm latest 2.7.0；body 与 CHANGELOG 一致，asset 含 2.7.0.tgz |
| 真实 Sub2API Key 手测 | RSK-01 / REQ-02 | 用户提供可用站点，核对余额与站点后台 | 临时 profile 全链路通过：本机 CC Switch Codex 当前中转站 /v1/usage 返回 200 / unrestricted / USD；DSH 读取 settings/credentials 后 /summary 与 P3 卡显示真实余额约 $31.82、本月已花 ¥0.00 |

## 六、遗留处置

- settings 服务访问与 llm-pi-ai 描述符需在 desktop profile 实机确认；若不可用，本计划转“仅显式配置余额源”的备选方案，不读文件。
- P1/P2/P3 布局零改动需实机确认；若现有卡不显示，先查快照 kind/mode/currency 与 providerInfo 合并，不改布局；币种一行已确认执行。
- 行配置（llm-pi-ai/<id>）与非 pi-ai 适配器的自定义 provider 不在 MVP；等真实需求再按 settingsNs/settingsPath 扩展。
- 负缓存只在内存中，重启后会重新探测一次；可接受，不写入 prefs。
- 远端用量不接入；若未来要做“站点用量”视图，另立 feature，避免与本地口径混算。

## 七、日志速查

- LogCategory：adapter.balance
- 前缀：[TD:adapter]
- adapter.balance.probe：成功/失败/缓存命中；字段 provider / ok / mode / errorKind / httpStatus / cached
- adapter.balance.skip：provider / reason，只在状态变化时记一次
- adapter.balance.cache：provider / state / until
- 不记录：Key、Authorization、baseURL 查询串、响应体、凭据名以外的秘密

## 八、决策记录

| ID | 决策 | 理由 |
|---|---|---|
| D-01 | 自动复用 DSH 自定义 provider，不做 token-dash 二次配置 | 用户已在 Models 页填过 URL/Key；再填一遍是重复劳动 |
| D-02 | 通过宿主 settings 服务读取 llm-pi-ai.providers，不读 profile 文件 | 服务有结构、可脱敏；文件读取脆弱且越过宿主边界 |
| D-03 | 只解析余额，不接远端用量/记录 | 用量本地算；接远端会双算并引入分页/限流复杂度 |
| D-04 | 余额挂到现有 API 卡，不新建“中转账户”表；P1/P2/P3 布局不改 | 现有卡已有余额位；P3 始终显示，P1/P2 当前 provider 自动显示，布局零风险 |
| D-05 | 自动探测所有活跃自定义 provider，失败负缓存 | 零配置只能靠探测；负缓存避免对非 Sub2API 站点反复请求 |
| D-06 | 非 USD 不支持，不做汇率换算 | Sub2API 标准固定 USD；换算会引入误差与口径争议 |
| D-07 | MVP 不新增设置 UI；P1/P2/P3 布局不改；balanceText 币种一行已确认 | 目标是“用户配置自定义 API 后自动生效”；现有布局足够，货币符号需正确 |
| D-08 | 自定义 provider 默认 API 模式，快照 kind/mode=api | DSH 自定义第三方 API 是 API 路由；订阅窗口不适用 |
| D-09 | 标准 Sub2API 余额固定 USD；CNY/RMB 视为非标准，不换算 | unit / quota.unit / *_usd 均为 USD；换算会引入误差与口径争议 |
| D-11 | provider.currency 保持本地计价（未知 id 默认 CNY），余额单独用 balance.currency=USD | 若把 provider.currency 改成 USD，本地 CNY 计价行会被过滤，卡片丢失本地用量；余额显示由 balanceText 取 balance.currency |

## 九、自测反馈台

| Issue | 状态 | 现象 / 结论 |
|---|---|---|
| settings 服务读取 | [已验证] | 临时 profile 写入 llm-pi-ai 自定义 provider 后，插件从 settings/llm/credentials 自动发现并取数 |
| 真实 Sub2API 余额 | [已验证] | 临时 profile 全链路通过：读取本机 CC Switch Codex 当前中转站，/v1/usage 返回 200、mode=unrestricted、unit=USD；/summary 与 P3 卡显示真实余额约 $31.82、本月已花 ¥0.00 |
| P1/P2/P3 布局零改动 | [已验证] | npm run e2e：UI assertions passed；P3 卡、P1/P2 取数与布局无回归 |
| 余额币种显示 | [已验证] | P3 行文本：真实余额 $31.82，本月已花 ¥0.00；provider.currency=CNY 与 balance.currency=USD 分离正确 |
| e2e 在 DSH 0.3 的鉴权/工作区兼容 | [已修复] | 先 /connect 换 API Cookie；进入工作区后再点会话；npm run e2e UI assertions passed |
| local 包安装验证 | [已修复] | build/dsh-token-dash-2.7.0-local.1.tgz 已生成；用 pnpm_config_store_dir 指向现有 store 后，desktop profile 已安装 2.7.0-local.1；重启后 boot 日志已为 2.7.0-local.1；临时 web profile 的 /summary 返回 200 |
| 临时 profile 全链路 | [已验证] | 临时 DSH profile 配置本机中转站自定义 provider，插件自动读取余额；/summary 200，P3 卡显示 $31.82 / ¥0.00；desktop profile 重启后 boot 版本为 2.7.0-local.1 |
| 正式发布 2.7.0 | [已发布] | commit 537ba21 + tag v2.7.0；release 49150181273 / publish 49150181357 success；npm latest 2.7.0；Release body 与 CHANGELOG 逐字一致，asset 含 dsh-token-dash-2.7.0.tgz |

### Issue #1 [已修复] 独立注册的第三方 Provider 未显示余额（2026-12-15）

- 现象：桌面端已识别当前 Provider，余额显示开关已开启，但该 Provider 没有余额探测记录。同期 404 属于另一条路由。
- 原因：`src/adapters.js` 的 `readCustomProfiles` 只读 `llm-pi-ai` 的 `value.providers`。`discoverCustomRoutes` 从这个字典枚举候选，活跃列表只负责过滤。独立 `/provider` 配置缺少对应字典项时，流程在请求前就跳过该路由。
- 影响范围为独立注册的自定义路由。此前临时 profile 的成功记录未覆盖这种注册方式。
- 期望：对宿主允许读取的独立路由按相同规则发现、去重，沿用既有安全边界和余额解析规则。
- 验收：用合成配置覆盖字典注册、独立注册、同 ID 双注册及非活跃路由。活跃路由各探测一次，非活跃路由不发请求。模拟有效 USD 响应后核对摘要和卡片金额，再复核桌面日志。

#### 修复方案与验证边界

- DSH 0.3.0-rc.2 的 `llm.listConfigurableProviders()` 返回生效配置位置。按 `settingsNs` 关联脱敏描述符。独立行以目录 ID 为准，表单含 ID 时校验一致性。字典路径仅接受 `providers/<同一 ID>`。同名覆盖服从宿主。
- 旧宿主缺少目录方法时沿用字典读取。目录调用异常或生效行缺失时跳过，避免向已被覆盖的地址请求。保留活跃过滤、官方排除、缓存与金额解析。
- 修改 `src/adapters.js` 与 `test/unit/adapters.test.mjs`。用合成路由验证独立行、同名覆盖、行失配、非活跃、旧版兼容及余额快照。桌面端以重载后的探测和卡片为准。

#### 首包实机复核与调整

- `2.7.1-local.1` 已热加载，桌面首次构建识别当前独立 Provider，但只探测到字典路由。首版测试将固定字段 `provider` 放入了设置表单。
- 宿主独立行的 `provider` 为固定字段，设置表单投影可能省略它。以目录的 Provider ID 与命名空间为准，表单含 ID 时继续校验冲突，缺失时按目录解析。补充符合表单投影的测试。
- `2.7.1-local.2` 已重新打包。单测 246 通过、1 跳过，E2E UI 通过，真实采样未启用。
- 2026-12-15 00:57 桌面安装状态为 `applied`，启动版本 `2.7.1-local.2`。当前独立路由的 `adapter.balance` 返回 `ok=true`、`cached=false`、`mode=unrestricted`，桌面摘要显示美元余额。
