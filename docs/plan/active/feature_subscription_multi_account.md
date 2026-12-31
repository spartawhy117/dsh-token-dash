# 订阅类 Provider 多账号支持（GLM / Kimi / OpenCode Go / Command Code / MiniMax）

> 状态：待归档<br>
> 创建时间：2026-12-25<br>
> 更新时间：2026-12-26（迭代 9：2.9.0 已发布；Node 20 / 24、Windows DSH 集成、npm latest 与 GitHub Release 均核验通过）<br>
> 关联逻辑根：`dsh-token-dash`（`index.js` / `src/` / `client.js` / `docs/`）<br>
> 排查日志前缀：`[TD:provider]` / `[TD:vm]` / `[TD:adapter.*]`<br>
> 关联资料：[`multi-account-design.md`](../../multi-account-design.md)（现状 / 目标标准流程图、三处差异与安全网，本文不重复）<br>
> 关联资料：[`design.md`](../../design.md)（§两条独立链路、§Provider 源表、§第三方接入与扩展边界）；[`ui-design.md`](../../ui-design.md)（§6.1 P4 订阅行）

## 〇、前置依赖 / 代码探查事实

### 已明确（2026-12-25 代码与实机核对）

- **本机已出现两把 OpenCode Go 订阅**：`$DSH_HOME/cordis.patch.yml` 的 `llm-pi-ai.providers` 中有 `opencode-go`（`apiKeyEnv: OPENCODE_API_KEY`）与 `opencode-go2`（`apiKeyEnv: OPENCODE_API_KEY_GO2`、`baseURL: https://opencode.ai/inference/go/openai/v1`）。日志中 `opencode-go2` 只出现 `adapter.balance probe`（HTTP 404），`subscriptions.refreshed` 只有 `opencode-go`，`vm build` 为 `subscription=1`。
- **账本现状**：`daily.json` 的桶为 `opencode-go` / `tencent` / `apinode` / `unknown`，`providerKinds` 只有 `{ opencode-go: subscription, apinode: api }`；尚无 `opencode-go2` 行，本次无需迁移历史。
- **未知路由 id 全程原样保留**：`normalizeProvider` 只查 `ALIASES`，未命中返回自身（`src/providers.js`）。因此账本桶键、`providerMap`、`pick(active)`、prefs 各映射（`budgets` / `billingModes` / `providerCurrency` / `providerRegion` / `priceOverrides` 的键归一都走 `normalizeProvider` 或原样保留）**今天就已经按路由名工作**，不需要新增 prefs 键，也不需要改 `loadPrefs` / `normalizePrefs`。
- **实现后的账号源契约**：`PROVIDER_SOURCES` 仍是 9 个 family；每轮 `discoverAccounts` 生成 9 个主账号及最多 5 个派生账号，`readProviders` / `readSubscriptions` 按账号 id 隔离 Key、缓存与失败。已派生路由从 Sub2API 余额路径排除。
- **形态判定链（当前实现）**：账号级 / family 级显式 `billingModes` → 当前快照 `mode` → 派生账号直接 `api`（忽略 `providerKinds`）／主账号历史 stamp → family provider registry。派生账号 quota 失败或无窗口时不发空快照；同进程旧有效窗口保留为 stale。
- **币种链**：`prefs.providerCurrency[id]` → 快照 `currency` → `providerCurrency(id)`；未知 id 落 `CNY`。
- **宿主路由发现面已存在**：`readActiveProviders`（`llm.listProviders()`）+ `readCustomProfiles`（`settings.describe({ redactSecrets: true })` + `llm.listConfigurableProviders()`，旧宿主回退 `llm-pi-ai` 字典）已能给出活跃路由的 `baseURL` / `apiKeyEnv` / `displayName`；本机 DSH 0.3.0-rc.5。
- **第二账号必然带 `baseURL`**：`dsh-llm-pi-ai` 规定只有路由名恰为内置 provider 才能继承端点，其余 key 必须自报 `api` / `baseURL` / `models`；内置名 `opencode-go` 已被主账号占用，所以额外账号一定带 `baseURL`——主机派生有输入。
- **UI 实现**：P1/P2 用 VM 选中字段显示活动账号；P3/P4 按 `family` 相邻分组；P4 以 family 短名和稳定 `accountIndex` 形成 `OC` / `OC2` 等名称，VM 全名仍用于 `title` / `aria-label`。
- **本轮进度**：多账号实现、单测和 DSH + Playwright integration 均通过；最终 `npm test` 为 344/344，npm 12.2.3 下也通过。2.9.0 已推送 main、tag `v2.9.0`，release workflow `51824596638` 全绿；npm latest、GitHub Release 正文和 tarball 附件均已核验。

### 已冻结端点与边界

- **DSH 路由 host 采用运行时精确匹配**：官方文档和厂商维护实现为 routeHosts 提供候选；每条活跃路由仍须在运行时精确命中已列 host / path 才派生。当前个人 DSH profile 不作为白名单来源，也不扩大到文档未支持的主机。
- **两项 quota path 取舍已冻结**：Command Code `/alpha/billing/credits` 沿用仓内已有同主机 endpoint，社区客户端对照作为补充，fixture 锁住现有响应形状；MiniMax 采用厂商当前公开用量文档的 `/backend/account/token_plan/remains_percent`，官方 CLI `/v1/token_plan/remains` 仅记为实现差异，不作为 fallback。MiniMax parser 新增公开响应字段并保留旧格式回归。
- **派生账号数量上限**：执行规划先沿用现有 `CUSTOM_MAX = 5`，不新增配置项；账号清单阶段验证截断顺序与日志只记一次。若实现前发现该上限不能覆盖已确认路由，再回到本节更新方案。
- **派生失败的路由是否需要可选兜底声明**：本稿不做；若出现「代理 / 中转挡在厂商前面」的真实用例，再单独评估。

### 首轮官方 / 社区检索记录（2026-12-25）

本轮只读检索厂商接入文档、厂商维护的 CLI / 客户端实现和社区配额工具；没有拿 API Key 请求端点。表中“候选”只用于下一步核实，不等于已批准加入 `routeHosts`。

| Family | 路由 Base URL 证据 | quota endpoint 证据 | 初步结论 / 待核实 |
|---|---|---|---|
| GLM | 智谱 Coding Plan 文档给出 `https://open.bigmodel.cn/api/coding/paas/v4`；[快速开始](https://docs.bigmodel.cn/cn/coding-plan/quick-start.md) | 厂商维护的 [ZCode 用量接入说明](https://github.com/zai-org/ZCode/blob/main/docs/bigmodel-coding-plan-usage-quota.md) 列出 CN `bigmodel.cn` / `open.bigmodel.cn` 与 global `api.z.ai` 的 quota host | route host 候选有官方依据；逐区域只保留 route host 与 quota host 相同的组合。仓内 `GLM_QUOTA_CN_ALT` 是另一个 host，不能对 `open.bigmodel.cn` 路由自动 fallback。核对 ZCode 文档是否仍适用于本轮支持的 Key 类型。 |
| Kimi Coding | [Kimi Code 官方配置文档](https://kimi.com/code/docs/en) 给出 CN `api.kimi.com/coding/`、global `api.kimi.ai/coding/` | 厂商维护的 [`kimi-code` usage client](https://github.com/MoonshotAI/kimi-code/blob/main/packages/account/src/managed-usage.ts) 从所选 Base URL 追加 `/usages` | host 与 quota path 的对应关系清楚；仍需确认本项目当前解析器覆盖官方响应版本，并核对 cn/global 路由路径命中条件。 |
| Command Code | [Provider API 文档](https://api.commandcode.ai/docs/provider) 使用 `api.commandcode.ai/provider/v1` | 仓内 `COMMAND_CODE_CREDITS` 已请求同 host `/alpha/billing/credits`；官方 [Usage Limits](https://commandcode.ai/docs/resources/usage-limits) 没有公开 quota API path，社区 [pi usage 插件](https://cdn.jsdelivr.net/npm/pi-commandcode-usage@1.0.2/index.ts) 有相同路径 | 沿用仓内已使用路径并保持同 host；不得把社区来源当作扩大 host / path 的授权。用 fixture 覆盖当前 parser 形状，不以真实 Key 探测。 |
| MiniMax | 厂商 [OpenCode 配置文档（CN）](https://platform.minimaxi.com/docs/m-plan/opencode.md) 与 [global](https://platform.minimax.io/docs/m-plan/opencode.md) 分别给出 `api.minimax.cn`、`api.minimax.io` Base URL | 厂商 [CN 用量文档](https://platform.minimaxi.com/docs/m-plan/usage-rules.md) 与 [global 用量文档](https://platform.minimax.io/docs/m-plan/usage-rules.md) 给出同 host `/backend/account/token_plan/remains_percent`；[官方 CLI 源码](https://github.com/MiniMax-AI/cli/blob/main/src/client/endpoints.ts) 使用另一条 `/v1/token_plan/remains` | 以当前公开 API 文档作为 endpoint 契约，route/quota host 可成对匹配；把仓内 `www.minimax.*` 路径更新为公开 host/path，并扩 parser 支持 `current_interval_used_percent` / `current_weekly_used_percent` 字段，保留旧响应 fixture。 |

证据等级：厂商文档高；厂商维护仓库的代码 / 文档中高；社区客户端中等，只能证明被观察到的兼容做法。记录具体 URL、路径、认证方式、证据链接和检索日期；相互冲突时优先记录冲突，不以多数来源投票替代厂商契约。

## 一、需求（草案）

| ID | 优先级 | 需求 / 边界 / 风险 | 成功信号 |
|---|---|---|---|
| REQ-01 | P0 | 订阅显示的 5 家支持同一家多账号：账号 = DSH 活跃路由，每个账号独立查配额、独立缓存、独立失败 | 配 `opencode-go` + `opencode-go2` 即出现两张订阅卡，窗口互不串；GLM / Kimi / Command Code / MiniMax 同理 |
| REQ-02 | P0 | 零配置：账号归属由路由 `baseURL` 匹配 source 显式 `routeHosts`（必要时含路径）派生，不新增 prefs 键、不需要用户声明 | 只配路由就生效；prefs 文件与设置页无新字段 |
| REQ-03 | P0 | 主账号（`accountId === family`）行为、id、字段、凭据解析顺序完全不变 | 现有主账号卡片与全部现有单测回归通过 |
| REQ-04 | P0 | 额外账号只用该路由自己的 `apiKeyEnv`（缺省 `deriveKeyRef`）去查该家**官方**配额端点；不回退 family 默认凭据；不再请求该路由的 `{baseURL}/v1/usage` | 两把不同 Key 各查各的；日志中 `opencode-go2` 无 `adapter.balance probe` |
| REQ-05 | P0 | 派生账号只有显式 `billingModes` 或有效订阅快照证据才能按 subscription；无有效快照时不得用持久化 `providerKinds` 旧值判成 subscription，记账落 `api`。401 / 403 / 404 / 无窗口 / 解析失败均不出新订阅快照 | 冷启动无配额证据且旧 `providerKinds[id] = subscription` 时仍按 api；有效窗口出现后按订阅且 cost 不清零 |
| REQ-06 | P0 | family 决定配额源、区域端点选择、币种 / 价格 / 价格页 / 短名默认；账号决定桶键、凭据、缓存、预算、窗口、失败与订阅证据 | `opencode-go2` 有有效窗口后按订阅计（cost 0、只进估算）、币种 USD；预算按账号 id 独立 |
| REQ-07 | P0 | 四个入口按账号展示：P1/P2 选卡、P3 卡片与明细、P4 每账号一行；同 family 相邻；短名带稳定序号；`title` / `aria-label` 仍全名；布局与尺寸不变 | P4 出现 `OC` / `OC2` 且相邻；P3 两张相邻卡；`active=opencode-go2` 时 P1/P2 展示其窗口 |
| REQ-08 | P1 | 不重写账本、不迁移历史；`/providers/refresh` 覆盖全部订阅账号；日志按 family 模块 + `account` 字段 | 手动重查返回两账号 id；旧 `daily.json` / `prefs.json` 原样可读 |
| REQ-09 | P1 | 不符合派生条件时保留现有自定义余额路径；已派生账号若缺凭据或配额探测失败，则不出新快照、不进入自定义余额探测；同进程沿用的 stale 快照继续作为证据，重启无快照时按 api | 未派生路由行为不变；派生账号无快照证据时不误判 subscription 或清零 cost |
| BND-01 | 边界 | 不做 provider 插件化 / per-provider 拆分；不新增第 10 家；`adapter → ProviderSnapshot → SummaryVM → UI` 分层不变 | 仍是 `PROVIDER_SOURCES` 表驱动 + 一个纯函数派生 |
| BND-02 | 边界 | `baseURL` 只匹配 `routeHosts` 做账号归属与区域选择；实际 quota URL 单独声明；不用于计价、币种或模型归属 | route host / quota URL 分开声明，计价仍只看模型名 |
| BND-03 | 边界 | 本轮只覆盖 5 家订阅 family；DeepSeek / OpenRouter / Qwen / Ollama 多账号不在范围内 | 主机清单只含 5 家；其它 family 行为不变 |
| BND-04 | 边界 | 不新增设置页 / prefs 键 / locale 文案；不新增 UI 控件 | 设置页与 prefs 结构不变 |
| BND-05 | 边界 | 凭据只经 `ctx.credentials.resolve`，只发往该账号 `baseURL` 的同主机官方端点；不读 `.credentials.yaml`；不落盘、不记录 Key | 评审与日志抽查无 Key；无跨主机发送 |
| BND-06 | 边界 | 不改 `daily.json` 结构、不迁移历史、不自动重算；`BACKUP_SCHEMA` 不变 | 导入导出行为不变 |
| BND-07 | 边界 | 不改 P4 位置 / 浮层 / 行紧凑规格，不改 P1 尺寸间距，不做 provider 勾选或卡片级隐藏 | 现有 UI 断言通过，仅多出账号行 / 卡 |
| RSK-01 | 风险 | 主机误判或持久化旧形态把按量 key 当订阅，cost 被清零 | 仅显式设置或当前（可 stale）快照可证明订阅；派生账号忽略历史 `providerKinds`，无快照证据时落 api |
| RSK-02 | 风险 | `opencode.ai` 同时托管 Zen（非 Go）路由 | 派生要求路径含 `/go/`；不满足即不派生 |
| RSK-03 | 风险 | 探测数增加拖慢 `/summary` | 账号并发不串行；沿用 host 超时与每账号缓存；`provider.slow` 能按账号归因 |
| RSK-04 | 风险 | 旧宿主缺 `listProviders` / `listConfigurableProviders` / `settings` | 派生整体跳过，主账号 9 家照旧 |
| RSK-05 | 风险 | 路由改名后账号 id 变化，历史桶与新账号不连续 | 文档写明；不自动迁移账本 |

## 二、设计方案（草案）

### 2.1 结构

DSH 输出不渲染 mermaid，故本节只留概览与节点表；现状 / 目标的标准流程图、三处差异与安全网见 [`multi-account-design.md`](../../multi-account-design.md)。

```text
现状（概览）
  探测：固定 9 源逐个取数（每源第一把 Key，缓存键 = 源 id）
       → 非内置活跃路由另走自定义余额探测（GET {baseURL}/v1/usage）
  记账：normalizeProvider(路由名) 未知 id 原样 → registry 查不到 → api + CNY
  展示：没有快照的路由不进 VM
  ⇒ opencode-go2：探测 404、无订阅卡、若发消息则按 api 计价

目标（概览）
   账号表：9 个主账号 + 「活跃 + 非内置 + 有 baseURL」且主机可派生的路由；已派生账号从自定义余额通道排除
   探测：按本轮不可变账号注册表取数（额外账号只用路由自己的 apiKeyEnv，缓存键 = 账号 id）
        → 官方端点有窗口才出订阅快照；失败不产生新快照、不再探 /v1/usage；同进程旧快照可标 stale 保留
   记账：family = 注册表映射 ?? normalizeProvider；形态优先显式 prefs，再看当前快照；派生账号忽略持久化 providerKinds，无快照证据落 api
  展示：每账号一项（family + accountIndex），同 family 相邻，短名带序号
```

| 节点 | 所在端 | 职责 / 约束 |
|---|---|---|
| `deriveAccountFamily(baseURL, sources)` | host（纯函数） | 只读既有 provider source 显式声明的 `routeHosts`（host + 可选 path / region）→ `{ family, region }` 或 `null`；不从 quota URL 反推路由归属；不读凭据、不发请求 |
| `discoverAccounts(ctx, prefs)` | host（adapters） | 主账号每 family 一条；额外账号复用现有活跃路由 + profile 枚举；返回本轮不可变 `AccountRegistry`；识别出的派生候选从自定义余额中排除；不探测 |
| 账号取数 | host（adapters） | 端点与解析器来自该 family 的 `PROVIDER_SOURCES` 行；派生账号只选与 routeHost 完全同主机的 quota URL / fallback；额外账号只用路由自己的 Key；区域单区；缓存键 = 账号 id |
| 形态 / 币种 | host（core） | family 解析 registry；prefs 账号键 → family 键回退；派生账号不读持久化 `providerKinds`，无当前（含 stale）快照证据时落 `api` |
| 聚合与展示 | host（core）→ client | 以账号 id 为键聚合；VM 补只读 `family` / `accountIndex`；客户端按 family 查短名表并加序号、同 family 相邻 |

### 2.2 关键签名 / 字段

| 层 | 名称 | 备注 |
|---|---|---|
| `src/quota-sources.js` + `src/accounts.js` | `routeHosts` / `deriveAccountFamily(baseURL, sources)` | provider source 声明允许的路由 host 与可选 path / region；纯函数据此返回 `{ family, region }` 或 `null`；`opencode.ai` 需 `/go/` 路径 |
| src/accounts.js | `AccountRegistry` / `accountFamilyOf(id, registry)` | 本轮不可变 `{ accounts, byId, derivedIds, skips }`；registry、byId、accounts 数组和账号对象冻结；family lookup 为 `registry.byId[id]?.family ?? normalizeProvider(id)` |
| src/adapters.js | `discoverAccounts(ctx, prefs)` | 返回本轮不可变 `AccountRegistry`：`{ accounts, byId, derivedIds, skips }`；内部对象与数组冻结，`derivedIds` 为冻结数组；`accounts` 项 `{ id, family, primary, region?, credentialRef?, name? }` |
| src/adapters.js | `readSource(ctx, prefs, source, account, previous)` | `account.primary` 分支与现实现等价；额外账号 refs = `[account.credentialRef]`，区域取 `account.region` |
| src/adapters.js | `readCachedSource(ctx, prefs, source, account, cache, force)` | 缓存键由 `source.id` 改为 `account.id`；TTL / in-flight / 429 语义不变 |
| src/adapters.js | `discoverCustomRoutes(ctx, registry)` / `readCustomBalances` | 跳过本轮 registry 中所有已识别的派生账号；失败不回落到自定义余额；`pruneCustomCache` 清掉旧的 `custom:<id>` |
| src/adapters.js | `readSubscriptions(ctx, prefs, registry)` | 按同一 registry 遍历主账号与派生账号，返回快照与本次账号 id 列表 |
| ProviderSnapshot | `id` / `family` / `name` | `id` = 账号 id；`family` 新增只读；主账号 `id === family` |
| SummaryVM | `providers[]` | 每账号一项：新增只读 `family`、`accountIndex`（同 family 内按 id 排序，主账号 1）；其余字段语义不变 |
| SummaryVM | `currentProviderId` / `activeProviderId` | 账号 id（未知 id 本就原样通过 `normalizeProvider`，无需改 `pick`） |
| src/core.js | `resolveProviderKind(state, prefs, accountId, meta, registry)` | 账号 / family 显式 `billingModes` → 当前适配器快照 `mode`；派生账号随后落 `api`，跳过持久化 `providerKinds`；主账号保留原打点与 registry 兜底 |
| src/core.js | `usageCurrency` / `budgetFor` / `hidden` | 账号键 → family 键回退；`budgets` 仅 `kind === 'api'` 生成 |
| src/pricing.js | `configurePricing({ familyOf })` | override 查表 `account:model` → `family:model` → `model` |
| index.js | 探测 / `currencyOf(id)` / `kindOf(id)` | 先构建 candidate registry，再将其传给本轮 provider 读取；全部读取完成后原子发布 registry + snapshots；一次 summary / refresh / usage / 记账捕获同一发布版本 |
| index.js | `/providers/refresh` | candidate registry 与重查结果完成后原子发布；按账号 id 清缓存再回填，不再从 `PROVIDER_SOURCES` 推账号 id |
| client.js | `quotaDisplayName(provider)` | 查表键由 `provider.id` 改为 `provider.family ?? provider.id`；`accountIndex > 1` 追加序号 |

### 2.3 数据与配置规则

| 规则 | 定义 |
|---|---|
| 账号 id | 规范化路由名（`normalizeProvider` 未命中即原样）；主账号 id = family |
| 派生输入 | 路由 profile 的 `baseURL`（主机 + 路径）；不读凭据名、不读路由名、不读模型列表 |
| 主机清单 | 由 `PROVIDER_SOURCES` 显式声明各 family / region 的 `routeHosts`；独立于配额 URL；`opencode.ai` 额外要求路径含 `/go/`；清单外的主机一律不派生 |
| 区域 | routeHost 声明区域用于选同主机官方端点；`prefs.providerRegion[account]` 仅可在仍满足同主机约束的候选中覆盖，否则跳过跨主机 URL；币种仍由快照 / prefs / registry 决定，不由主机决定 |
| 额外账号凭据 | `profile.apiKeyEnv` → 缺省 `deriveKeyRef(id)`；**不回退** family 的 `credential.refs` 或硬编码凭据名 |
| 额外账号名称 | `profile.displayName` → 活跃路由 `name` → 路由 id |
| 形态 | 账号级、再 family 级 `billingModes` 显式设置优先，其次是该账号当前快照 `mode`；同进程失败时保留的 stale 快照仍携带上次正向证据。派生账号无此证据时落 `api`，忽略持久化 `providerKinds` |
| prefs | 不新增键；现有 `budgets` / `billingModes` / `providerCurrency` / `providerRegion` / `priceOverrides` 的账号键今天即可用，查询顺序为「账号键 → family 键 → 现有兜底」 |
| 默认模型占位 | 仅主账号沿用现有「配置即可见」补行；派生账号不补（`defaultModelFor` 查不到即不补） |
| 账本 | 桶键不变（账号 id）；不迁移、不重算；旧行按当前映射解释 |
| 缓存 | 每账号一条（成功 60s / 失败 10s / in-flight 合并 / 429 复用旧快照）；每次探测剪掉已不存在的账号键；`custom:*` 只保留未派生的自定义路由 |
| 区域 pin | `REGION_PINS` 键由 `source.id:首个凭据名` 改为账号维度（`account.id:credentialRef`），不跨账号共享 |
| 备份 | 无新增字段；`BACKUP_SCHEMA` 与导入导出行为不变 |
| 展示顺序 | VM 排序不变（当前卡优先、今日花费降序）；同 family 相邻由客户端分组：family 顺序取首个出现位置，组内主账号在前、其余按 `accountIndex` |
| 短名 | 主账号沿用现状；额外账号 = family 短码 + 序号（`OC2` / `CC2`）或显示名去尾部 `Coding` 后补序号（`Kimi 2` / `Kimi2`）；序号由 family 内 id 排序决定，与当前选卡无关；`title` / `aria-label` 仍全名 |
| 数量上限 | 派生账号沿用 `CUSTOM_MAX`（5），超出按 id 升序截断并记一次 `provider.account.skip` |

### 2.4 关键陷阱

| 项 | 约束 |
|---|---|
| 不猜厂商 | 只认 source 行显式声明的 `routeHosts`；路由名、凭据名、模型列表与 quota URL 均不作为路由归属依据；清单外主机不派生 |
| 不跨主机发凭据 | 派生账号的 Key 只发往该路由 `baseURL` 同主机的已确认官方 quota URL；fallback URL 也逐条校验主机，不匹配就跳过；不拿 Key 去别家端点试 |
| 不静默改钱 | 派生账号仅显式设置或适配器快照可提供订阅证据；同进程 stale 快照可保留之前的正向证据；持久化 `providerKinds` 不参与派生账号判定；无快照证据落 `api` |
| Zen 与 Go 同主机 | `opencode.ai` 必须同时满足路径含 `/go/`；否则视为未派生（保留自定义余额行为） |
| 不回退默认凭据 | 额外账号只解析自己的 ref；否则 `OPENCODE_API_KEY_GO2` 缺失时会读到 `OPENCODE_API_KEY`，两张卡变同一份额度 |
| 自定义余额通道 | registry 中已识别的派生 id 从 `discoverCustomRoutes` 与 `readCustomBalances` 中排除；配额失败也不回退；旧 `custom:<id>` 由 `pruneCustomCache` 清掉 |
| 缓存与刷新 | 缓存键改账号 id 后，主账号键与 `source.id` 同字，回归必须覆盖；`/providers/refresh` 按账号集合清理，不能只删 `PROVIDER_SOURCES` 的 id |
| legacy 读取器 | `glm` / `kimi` 读取器要接收账号：主账号保持硬编码凭据名与 `resolveRegion`；额外账号用单 ref + 派生区域，且 `kimi` 额外账号不做 `MOONSHOT_API_KEY` 余额回退 |
| MiniMax 单区化 | 派生账号的区域已知，`regionCandidates` 只保留该区，不做跨区探测；`keyKinds` 判定（`sk-api-` → paygo）保持生效 |
| 持久化形态 | 派生账号不写入或读取 `providerKinds`；历史遗留条目不参与形态判定。主账号继续沿用原打点语义 |
| 主账号零回归 | 主账号 id 仍等于 family；`deriveAccountFamily` 不参与主账号；prefs 结构不变；P4 主账号短名不变 |
| 宿主旧版本 | `listProviders` / `listConfigurableProviders` / `settings` 任一不可用 → 派生整体跳过，主账号 9 家照旧 |
| 性能 | 账号数 = 9 主账号 + 派生账号（≤5）；并发仍 `Promise.allSettled`；单账号超时 / host 超时 / TTL 不变；`provider.slow` 标注账号 |
| 路由改名 | 账号 id 随路由名变化，历史桶不自动迁移；文档写明 |

### 2.5 观测与日志设计

- 模块名不变（`adapter.opencode` / `adapter.commandcode` / `adapter.glm` / `adapter.kimi` / `adapter.minimax`），按 family 分派；额外账号的事件 meta 增加 `account`（主账号省略）。
- 新增事件：`provider.account.skip`（reason：`host-unknown` / `not-go-path` / `route-not-found` / `no-credential` / `over-limit`，清单变化才打一次）、`provider.account.derived`（`account` + `family` + `region`，不含 Key / 不含完整 URL 之外的信息）。
- `provider.cache.state.configured` 列账号 id；`vm build` 的 `subscription` 计数自然含额外账号；`subscriptions.refreshed` 返回账号 id 列表。
- 仍不记录 Key / 凭据值 / 指纹 / 响应体；`missSignature` 由账号 id 列表组成。

## 三、实现要点（待实施）

### 3.0 开发改动总览（计划）

| ID | 类型 | 文件 | 开发改动说明 |
|---|---|---|---|
| CHG-01 | 已实施 | `src/quota-sources.js` / `src/accounts.js` | 9 个 family source 声明 routeHosts；纯 lookup 派生 family / region；MiniMax 使用公开 `/backend/account/token_plan/remains_percent` 并兼容旧格式 |
| CHG-02 | 已实施 | `src/adapters.js` | 冻结账号 registry；按账号读取与缓存；账号凭据和 region pin 隔离；失败无新订阅证据、旧窗口 stale；派生路由排除 Sub2API |
| CHG-03 | 已实施 | `src/core.js` | 账号 → family 回退；derived 忽略持久化 `providerKinds`；Summary / Usage 使用 registry 与 accountIndex；派生账号不补默认模型 |
| CHG-04 | 已实施 | `src/pricing.js` | family resolver 回退；override 优先级为账号 → family → model |
| CHG-05 | 已实施 | `index.js` | registry 与 snapshots 由单一发布点替换；Summary / Usage / reprice 捕获已发布视图；手动 refresh 按账号更新并保留派生 stale 窗口 |
| CHG-06 | 已实施 | `client.js` | family 短名加稳定序号；P3 / P4 family 相邻；title / aria 保留 VM 全名 |
| CHG-07 | 已通过 | `test/unit/*.test.mjs`、`scripts/integration.mjs` | 344/344 单测通过；DSH + Playwright integration 通过，含 P1/P2 活动账号与 P3/P4 相邻分组 |
| CHG-08 | 已完成 | `docs/design.md`、`README.md`、`README.en.md`、`docs/ui-design.md`、本文及 `docs/multi-account-design.md` | 已回写架构边界、用户说明与 P4 短名规则 |

> 代码、文档、单测、集成验收与 2.9.0 正式发布均完成；本方案状态为待归档。

### 3.1 实际落点与施工证据

#### CHG-01 · `src/quota-sources.js` / `src/accounts.js` · 显式路由主机契约

- 在现有 `PROVIDER_SOURCES` 行声明 `routeHosts`（host、region、可选 path 条件）；它表达允许用于路由归属的请求主机，与 `quota.url` / `fallbackUrl` 分开维护。Kimi Coding 使用 `api.kimi.com` / `api.kimi.ai` 的独立声明；`api.moonshot.*` 余额 host 不自动成为 Kimi Coding 路由 host。
- CHG-01 只写入阶段 0B 已确认的 host / path / quota 组合；区域别名、跨 host fallback 或文档版本冲突未解决时不得用猜测填表。当前初筛要求先处理 GLM 的 CN host 选择、Command Code 的 alpha quota 路径、MiniMax 的官方 quota path 差异。
- 新增 `src/accounts.js` 只消费 source 声明并实现纯函数；无重复 host 常量表、无凭据读取、无网络请求。

```javascript
{
  id: 'opencode-go',
  routeHosts: [{ host: 'opencode.ai', pathIncludes: '/go/', region: null }],
  quota: { url: OPENCODE_USAGE, fallbackUrl: OPENCODE_USAGE_FALLBACK, parse: parseOpenCodeUsage },
}
```

派生账号只尝试 `quota.url` / fallback 中 hostname 与命中 `routeHosts.host` 相同的 URL；其它 fallback 跳过并记录可诊断原因。

```javascript
import { PROVIDER_SOURCES } from './quota-sources.js'
import { normalizeProvider } from './providers.js'

export function deriveAccountFamily(baseURL, sources = PROVIDER_SOURCES) {
  // 解析 HTTPS URL；只匹配 source 显式声明的 routeHosts。
  // host + 可选路径条件命中时返回 { family: source.id, region }；否则返回 null。
}

export function accountFamilyOf(id, registry) {
  return registry?.byId?.[id]?.family ?? normalizeProvider(id)
}
```

#### CHG-02 · `src/adapters.js` · 账号表与取数

- 账号表：主账号 + 派生账号；派生复用 `readActiveProviders` / `readCustomProfiles`，不发请求。

```diff
 function readProviders(ctx, prefs, cache = new Map(), options = {}) {
-  const results = await Promise.allSettled(PROVIDER_SOURCES.map(async (source) => {
-    const startedAt = Date.now()
-    try {
-      return await readCachedSource(ctx, prefs, source, cache, force)
-    } finally {
-      timings.push({ id: source.id, ms: Date.now() - startedAt })
-    }
-  }))
+  const registry = options.registry ?? await discoverAccounts(ctx, prefs)
+  const { accounts } = registry
+  const results = await Promise.allSettled(accounts.map(async (account) => {
+    const startedAt = Date.now()
+    try {
+      const source = PROVIDER_SOURCES.find((item) => item.id === account.family)
+      return await readCachedSource(ctx, prefs, source, account, cache, force)
+    } finally {
+      timings.push({ id: account.id, ms: Date.now() - startedAt })
+    }
+  }))
   // ↓ 结果汇总、misses / failures / slowest 原样保留
-  const custom = await readCustomBalances(ctx, cache, { force })
+  const custom = await readCustomBalances(ctx, cache, { force, registry })
 }
```

```diff
 export function discoverCustomRoutes(ctx, registry) {
   // ↓ readCustomProfiles / readActiveProviders 读取保持原样
   const routes = []
   for (const [rawId, profile] of Object.entries(profiles.providers)) {
     const id = normalizeProvider(rawId)
     if (id === 'unknown' || isSupportedProvider(id)) continue
+    if (registry?.derivedIds?.includes(id)) continue   // 已派生的账号不回退到 Sub2API
     if (!activeNames.has(id)) continue
     // ↓ 其余过滤不变：有 baseURL、拼 credentialRef / label
     routes.push({ id, name: label, baseURL, credentialRef })
   }
   // ↓ 排序与 CUSTOM_MAX 截断不变
 }
```

- `discoverAccounts` 创建并深度冻结 `{ accounts, byId, derivedIds, skips }`，不暴露可变内部 Map / Set；所有订阅读取与 custom 排除都接收同一个 registry。
- `readProviders(ctx, prefs, cache = new Map(), options = {})` 保留既有 3 / 4 参数调用形状，通过 `options.registry` 复用本轮 registry；`readSubscriptions(ctx, prefs, registry?)` 的第三参可选，未提供时内部发现一次。
- `readSource(ctx, prefs, source, account, previous)`：`account.primary` 分支与现实现等价；额外账号 refs = `[account.credentialRef]`、区域固定为 `account.region`；`kimi` 额外账号跳过 `MOONSHOT_API_KEY` 余额回退。缓存键与 `REGION_PINS` 均按账号隔离。

#### CHG-03 · `src/core.js` · 形态与聚合

```diff
 export function resolveProviderKind(state, prefs, providerId, meta, registry) {
-  const id = normalizeProvider(providerId)
-  const explicit = prefs?.billingModes?.[id]
+  const id = normalizeProvider(providerId)
+  const account = registry?.byId?.[id]
+  const family = account?.family ?? id
+  const derived = account?.primary === false
+  const explicit = prefs?.billingModes?.[id] ?? (family === id ? undefined : prefs?.billingModes?.[family])
   if (BILLING_MODES.has(explicit)) return explicit
   if (BILLING_MODES.has(meta?.mode)) return meta.mode
   if (derived) return 'api'
   const stamped = state?.providerKinds?.[id]
   if (BILLING_MODES.has(stamped)) return stamped
 -  return providerKind(id)
 +  return providerKind(family)
 }
```

- `buildSummary` / `buildUsage` 接收同一 `AccountRegistry`，core 保持纯函数、无 IO。`stampProviderKinds` 跳过 `registry.derivedIds`，历史遗留的 derived stamp 也由 `resolveProviderKind` 忽略。
- `usageCurrency` / `budgetFor` / `hidden` 同样按「账号键 → family 键」取值；`buildSummary` 为每个 provider 补只读 `family` 与 `accountIndex`；派生账号跳过默认模型占位行。

#### CHG-04 · `src/pricing.js` · override 回退

```diff
 function overrideQuote(modelId, providerId) {
   if (overrides.size === 0) return null
   const byProvider = overrides.get(`${providerId}:${modelId}`)
   if (byProvider !== undefined) return byProvider
+  const family = familyOf(providerId)
+  if (family !== providerId) {
+    const byFamily = overrides.get(`${family}:${modelId}`)
+    if (byFamily !== undefined) return byFamily
+  }
   return overrides.get(modelId) ?? null
 }
```

#### CHG-05 · `index.js` · registry 原子发布与手动重查

```diff
 const currencyOf = (id) => prefs?.providerCurrency?.[id] ?? metaOf(id)?.currency ?? providerCurrency(id)
+const currencyOf = (id) => {
+  const family = accountFamilyOf(id, accountRegistry)
+  const declared = prefs?.providerCurrency?.[id] ?? (family === id ? undefined : prefs?.providerCurrency?.[family])
+  return declared ?? metaOf(id)?.currency ?? providerCurrency(family)
+}
```

```diff
           if (url.pathname === `${ROUTE_PREFIX}/providers/refresh` && req.method === 'POST') {
-            const subs = await readSubscriptions(scoped, prefs)
-            for (const source of PROVIDER_SOURCES) {
-              if (source.kind === 'subscription') providerCache.delete(source.id)
-            }
+            const registry = await discoverAccounts(scoped, prefs)
+            const { accounts } = registry
+            for (const account of accounts) {
+              const source = PROVIDER_SOURCES.find((item) => item.id === account.family)
+              if (source?.kind === 'subscription') providerCache.delete(account.id)
+            }
+            const subs = await readSubscriptions(scoped, prefs, registry)
             // ↓ 回填与日志不变；返回 ids 为账号 id
```

- 每次探测先构建 candidate registry，再以 `readProviders(..., { registry })` 完成本轮读取；派生账号的 primary / fallback quota URL 都必须和 routeHost 同主机。读取结束后从 provider cache 组出只读快照列表，原子替换 `publishedProviders = { registry, snapshots }`；summary / usage / refresh / 入账只读此发布对象，不在异步探测中途直接读取 cache。pricing 在同一发布点更新闭包并绑定该 registry 版本。
- `PROVIDER_SOURCES` 在 `index.js` 仍用于判定「哪些账号属于订阅源」，不引入第二套订阅清单。

#### CHG-06 · `client.js` · 短名与相邻分组

```diff
-function quotaDisplayName(provider, shortTable = PROVIDER_SHORT) {
-  const id = provider?.id
-  if (typeof id === 'string' && shortTable !== null && Object.prototype.hasOwnProperty.call(shortTable, id)) return shortTable[id]
-  return subscriptionDisplayName(provider)
-}
+function quotaDisplayName(provider, shortTable = PROVIDER_SHORT) {
+  const family = provider?.family ?? provider?.id
+  const index = Number(provider?.accountIndex)
+  const short = typeof family === 'string' && shortTable !== null && Object.prototype.hasOwnProperty.call(shortTable, family)
+    ? shortTable[family]
+    : null
+  if (short !== null) return index > 1 ? `${short}${index}` : short
+  const base = subscriptionDisplayName(provider)
+  if (!(index > 1)) return base
+  return /\d$/.test(base) ? base : `${base}${index}`
+}
```

- P4 与 P3 订阅区按 family 分组渲染（family 顺序取首个出现位置，组内主账号在前、其余按 `accountIndex`）；`subscriptionDisplayName` 的去尾正则扩为 `\s*coding(\s+\d+)?$`。

### 3.2 施工顺序与集成点（建议）

先完成 §〇 的端点证据门再进入代码。官方 / 社区资料只能形成候选，必须与当前 DSH 实际路由配置和仓内 quota source 对照；不以探测 Key 代替核实。无法证明 route host 与 quota URL 同主机、路径可用且属于目标订阅时，先从本次派生范围移除该 family，并同步 §一需求 / §五验收。账号契约固定为 `{ id, family, primary, region, credentialRef }`，`discoverAccounts` 是 registry 唯一生产者；`index.js` 原子发布本轮不可变 registry，消费者只读并按操作捕获。每个工作单元先交本模块单测，CHG-07 中该模块的覆盖随单元同步落地。

| 顺序 / 工作单元 | 交付目标 | 直接依赖 | 完成条件 |
|---|---|---|---|
| 0A · 官方 / 社区初筛（无 CHG，已完成） | 形成 §〇 的 route host / quota endpoint 候选表，记录来源等级与冲突，不调用带 Key 的端点 | 官方文档、厂商维护仓库、社区客户端、仓内 quota source | 初筛表已写入；Kimi host/path 配对有较强依据，GLM / Command Code / MiniMax 的剩余差异明确列出 |
| 0B · 逐家端点证据门（无 CHG，资料决策已完成） | 对照官方文档、厂商维护 / 社区实现与仓内 quota source，记录 route host / path / region / auth / 来源版本；实际 DSH route 在运行时匹配白名单 | 顺序 0A；现有 `quota-sources.js` 与上方证据表 | 每个纳入 family 有可追溯的 route / quota 对；只请求同主机 URL；跨主机 fallback 排除；MiniMax 采用公开 API path 并补新响应 fixture；Command Code 沿用仓内 endpoint；不使用用户 Key 探测 |
| 1 · 共享接口与 source 契约（CHG-01 + CHG-07 accounts / quota parser 测试） | 冻结 `AccountRegistry` / SummaryVM 契约，声明经 0B 通过的 routeHosts 与 quota pair，完成纯 family lookup，并更新 MiniMax 公开响应解析 | 顺序 0B | routeHosts 与配额端点分开、Kimi Coding 与 Moonshot balance host 分开；MiniMax 新旧响应 fixture；path / region / 清单内外测试通过；无凭据 / IO |
| 2 · 账号清单与独立取数（CHG-02） | 已产出账号 registry，按账号隔离凭据 / region / cache，并排除 Sub2API | 顺序 1 | 主账号兼容、失败隔离、同 host 白名单、截断及 stale 测试通过 |
| 3A · 记账与 VM（CHG-03） | 已按显式设置 / 当前快照判形态；VM 输出 family 与序号 | 顺序 1；曾与阶段 2 并行 | 遗留 stamp 不污染、无快照按 api、主账号默认行兼容；单测通过 |
| 3B · 价格与客户端（CHG-04 / CHG-06） | 已按账号 → family → model 回退；P3 / P4 相邻并稳定编号 | 顺序 1；曾与阶段 2 / 3A 并行 | OC / OC2、active selection、title / aria、排序断言通过 |
| 4 · 宿主接线（CHG-05） | 已原子发布 candidate registry 与 snapshots；manual refresh 保留有效 stale evidence | 阶段 2、3A、3B | `/summary` / `/providers/refresh` 使用同一 registry；host-probe 测试通过 |
| 5 · 全量验证（CHG-07） | 已跑全量单测与 DSH / Playwright 集成 | 阶段 4 | `npm test` 344/344；`npm run test:integration` 通过；L4 live sampling 按脚本策略跳过 |
| 6 · 文档同步（CHG-08） | 已更新架构、README 中英文、UI 设计与流程稿 | 阶段 5 | 文档只描述当前实现与已证实端点，方案稿标记为已落地 |
| 7 · 正式构建 / 发布 | `npm run pack` 生成正式包；workflow `51824596638` 发布成功 | 阶段 6 | `v2.9.0`、npm latest `2.9.0`、Release 正文与 tarball asset 均核验通过 |

**并行边界**：阶段 2、3A、3B 在阶段 1 冻结 `AccountRegistry` / SummaryVM / family resolver 契约后可并行；各自拥有不重叠的文件写区并包含模块单测。阶段 2 的账号清单与取数不可拆分。阶段 4 由单一集成人员负责 `index.js`，不得与其他代理并行改写；阶段 5 起串行进行。

**集成点**：阶段 1 冻结接口后允许并行实现；阶段 4 检查原子发布与刷新；阶段 5 为完整行为门；阶段 7 安装成功后核对 desktop 插件可加载。端点证据未过的 family 不进入 source host map 与测试范围。

## 四、不改动 / 边界（草案）

- `BND-01`：不拆 provider 文件、不引入 DI / 插件系统；派生是纯函数，adapter 仍只输出 `ProviderSnapshot`，VM 仍只输出 `SummaryVM`。
- `BND-02`：`baseURL` 只匹配 source 显式 `routeHosts` 做账号归属 / 区域选择；实际 quota URL 单独声明并按 routeHost 同主机筛选；不用于计价、币种或模型归属。
- `BND-03`：本轮只覆盖 5 家订阅 family；主机清单外的路由逐字退回现状。
- `BND-04`：不新增 prefs 键、设置页入口、locale 文案与 UI 控件。
- `BND-05`：凭据只经 `ctx.credentials.resolve`；派生账号只发往 routeHost 同主机、且已确认属于该 family 的官方 quota URL；fallback URL 逐个校验主机，不匹配即跳过；不读 `.credentials.yaml`、不落盘、不记录 Key。
- `BND-06`：不改 `daily.json` 结构与历史数据；不自动迁移 / 重算；`BACKUP_SCHEMA` 不变。
- `BND-07`：主账号探测顺序、凭据优先级、展示字段不变；未派生路由行为不变。
- `BND-08`：不新增第 10 家、不做通用多租户、不做账号级 UI 管理。

## 五、验收要点（代码、合成集成、desktop 安装与 2.9.0 正式发布已通过）

| 项 | 来源 | 验证方式 | 结果 |
|---|---|---|---|
| `opencode-go` 与 `opencode-go2` 独立窗口 / cache / failure；失败账号无新快照且不走 Sub2API | REQ-01 / REQ-04 / REQ-09 | adapters 单测；integration 合成双账号 | 通过：独立 cache 与失败隔离、无 Sub2API probe |
| 零配置发现账号；prefs 与设置结构不变 | REQ-02 / BND-04 | accounts/core 单测；源码 diff | 通过：无新增 prefs 键 / UI 控件 |
| 主账号与未派生路由回归 | REQ-03 / REQ-09 / BND-07 | `npm test` | 通过：344/344 |
| 派生账号只用 route ref；Kimi Coding routeHost 与 Moonshot balance host 分离 | REQ-04 / CHG-01 | accounts / adapters 单测 | 通过：独立 ref 与同 host quota 断言通过 |
| 缺凭据 / 无窗口不出新订阅证据；旧 `providerKinds` 不生效；旧成功窗口 stale 保留 | REQ-05 / REQ-09 / RSK-01 | core / adapters / host-probe 单测 | 通过：含 manual refresh stale contract |
| `opencode-go2` 按 family 计价、USD，预算按账号 | REQ-06 | core / usage / providers-vm 单测 | 通过：账号 / family fallback 回归通过 |
| routeHosts 命中且 quota URL 同 host；Zen 路径 / 清单外主机不派生 | RSK-02 / BND-03 / BND-05 | accounts / adapters 单测与端点证据 | 通过：各 family 白名单测试通过 |
| P1/P2 active 二号账号；P3 / P4 相邻；OC / OC2；title / aria 全名 | REQ-07 | client 单测 + `npm run test:integration` | 通过：DSH + Playwright integration 全断言通过 |
| 历史账本格式不变；手动 refresh 覆盖全部订阅账号 | REQ-08 / BND-06 | adapters / host-probe 单测 | 通过：registry 驱动 refresh 与账号 id 返回 |
| 缺少旧宿主路由枚举时跳过派生 | RSK-04 | adapters 单测 | 通过 |
| 派生账号 ≤5，按稳定 id 截断 | 2.3 数量上限 | adapters 单测 | 通过 |
| Unit / integration / syntax / whitespace | 全局质量门槛 | `npm test`、`npm run test:integration`、`node --check`、`git diff --check` | 通过；L4 live sampling 按 integration 脚本默认策略跳过 |

验证命令：`npm test`；涉及宿主与 UI 时 `npm run test:integration`（旧别名 `npm run e2e`）。本轮结果已在 2026-12-26 回填；`2.9.0` 已发布并核验 npm / GitHub Release。

## 七、日志速查

| 模块 / 前缀 | 事件 | 时机 / 级别 | 关键字段 |
|---|---|---|---|
| `[TD:provider]` | `account.derived` | 派生清单变化时 info | `account`、`family`、`region`；不含 Key |
| `[TD:provider]` | `account.skip` | 派生清单变化时 info | `account`、`reason`（`host-unknown` / `not-go-path` / `route-not-found` / `no-credential` / `over-limit`） |
| `[TD:provider]` | `cache.state` | 探测清单变化时 info | `configured` 为账号 id 列表 |
| `[TD:provider]` | `subscriptions.refreshed` | 手动重查成功 info | `ids` 为账号 id 列表 |
| `[TD:adapter.*]` | `quota.ok` / `quota.fail` / `detect.fail` 等现有事件 | 与现状一致 | 额外账号追加 `account`；模块按 family 分派 |

## 八、决策记录

| 日期 | 决策 | 结论 |
|---|---|---|
| 2026-12-25 | 账号粒度 | 账号 = 一份订阅，以 DSH 活跃路由为单位；主账号 id 保持 family，额外账号 id = 规范化路由名；不把账号塞进 `providers[].accounts[]` |
| 2026-12-25 | 归属方式（迭代 1，已推翻） | 曾设计 prefs `providerAccounts` 显式映射；因新增配置面、需归一 / 备份 / 失效处理且会随路由改名腐烂，改为零配置派生 |
| 2026-12-25 | 归属方式（迭代 2，用户拍板；迭代 3 细化） | 由 `PROVIDER_SOURCES` 显式 `routeHosts` 声明匹配路由 `baseURL`；与 quota URL 分开维护；不读凭据名 / 路由名 / 模型列表；清单外主机不派生 |
| 2026-12-25 | 归属安全边界 | routeHosts 命中只说明该路由可由对应 family 处理；实际配额请求仍必须命中已确认的同主机官方 quota URL，绝不因 source 同 family 扩大 Key 的发送目标 |
| 2026-12-25 | 形态证据 | 显式 billingModes 或当前账号快照可提供证据；同进程 stale 快照保留上次成功证据；派生账号不读取持久化 providerKinds，无快照证据落 api |
| 2026-12-25 | registry 生命周期 | 每轮构建只读 AccountRegistry，供同轮读取使用；registry 与 snapshots 在结果齐备后原子发布，消费者按操作捕获同一版本 |
| 2026-12-25 | 配置面 | 不新增 prefs 键；现有映射的账号键今天即可用，查询顺序为账号 → family |
| 2026-12-25 | 覆盖范围 | 仅 5 家订阅 family；其它 family 保持现状 |
| 2026-12-25 | 同 Key 多路由 | 不去重：两条路由各显示一行，额度自然相同（用户要求「配几个显示几个」） |
| 2026-12-25 | 默认模型占位 | 仅主账号补；派生账号不补 |
| 2026-12-25 | 短名 | 主账号沿用现规则；额外账号用 family 短码 / 去 Coding 显示名 + 稳定序号；序号由 family 内 id 排序决定 |
| 2026-12-25 | 图表载体 | DSH 输出不渲染 mermaid：plan §2.1 只留概览与节点表，现状 / 目标标准流程图与安全网放独立设计文档 `docs/multi-account-design.md` |

## 九、自测反馈台

### Issue #1 [待验证] 2026-12-31 重启 DSH 后两个 OpenCode 订阅首次显示延迟约 42 秒

#### 9.1 复现

- 触发：DSH 重启后首次打开看板 / 侧栏额度块；本机 `2.9.1-local.1`，16:31:22（北京时间）启动。
- 当前表现：首轮 `startup.refresh`（16:31:22–31）后 `vm build providers=3 / api=2 / subscription=1`，只含 `opencode-go`，不含 `opencode-go2`；`opencode-go` 本轮返回 404，`opencode-go2` 报 `missing-credential`（`OPENCODE_API_KEY_GO2`）。42 秒后（16:32:14）通过 `POST /providers/refresh` 才同时拿到两条订阅的 `quota.ok`，`vm build` 才变成 `providers=4 / subscription=2`。
- 期望表现：重启后首轮探测即可拿到两个已配置且有凭据的 OpenCode 账号，不因启动时凭据服务尚未就绪而把 `opencode-go2` 判为缺凭据；已有同进程有效窗口时应在失败拍保留 stale 展示，而不是从列表消失。

#### 9.2 关键时序 / 根因定位

```text
【第 1 步】DSH 启动：plugins 加载，token-dash host `apply` 就绪，`provider.startup.refresh` 在 16:31:22.507 触发
【第 2 步：★问题根源】首轮探测中 `opencode-go2` 调 `credentials.resolve('OPENCODE_API_KEY_GO2')` 得到 undefined → `readDeclarativeSource` 返回 null → `readSubscriptions` / `readProviders` 记为 `missing-credential`、无快照
【第 3 步】同时 `opencode-go` 返回 404（`.usage` 端点当时不可用），也没有快照；两者叠加使 VM `providers=3 / subscription=1`
【第 4 步】16:32:14 手动 `POST /providers/refresh` 触发重新探测，此时凭据和端点已就绪，两条订阅同时 quota.ok，VM 变为 `subscription=2`
【对比】同进程内后续拍点成功（16:33:25）证明 KV 与网络无问题，问题只在首轮启动拍；且手动重查连发 5 次说明启动恢复链路缺少合并或冷却
【修复】结构性方案：启动 gate 等齐服务后单轮探测；账号登记与观测分离（失败是状态、不是删行）；探测结果事务化原子发布；refresh 单在途合并；同进程 stale 保留
```

#### 9.3 结论

- 根因（已确认日志事实）：首轮 `startup.refresh` 时 `opencode-go2` 的 `OPENCODE_API_KEY_GO2` 解析为空，`opencode-go` 端点返回 404；两个失败使两条订阅都不产出有效窗口，`opencode-go2` 在 VM 中被整体过滤。凭据文件实际存在该 key，约 42 秒后同一账号可 quota.ok，说明是启动阶段的服务就绪 / 竞争时序，而非配置缺失。待确认点：`opencode-go` 的 404 是否同一启动窗口内的短暂不可用，需要用带 host 阶段时间戳的日志复现确认。
- 修复前：点击刷新前看板只有 1 条订阅（opencode-go 且 0 窗口 404 状态），`opencode-go2` 整行不可见。
- 修复后方向（待实施）：见 §9.4 结构性方案；不在首轮硬编码「等多久」，改为依赖服务就绪门 + 账号状态与探测观测分离 + 事务化发布 + 刷新合并。
- 不变路径：不读取 `.credentials.yaml`；仍只经 `ctx.credentials.resolve`；派生账号仍不回退 family 凭据；`providerKinds` 不被误写。

#### 9.4 修复方案（已确认）

前一版（短重试 + 空卡 + 合并）属于症状补丁，**不采纳**。用户已确认采用以下结构性方案：

| 层 | 改造 | 为什么不是补丁 |
|---|---|---|
| 启动门槛 | `index.js` 的 `apply` 以 `ctx.inject(['llm', 'settings', 'credentials', 'webServer'])` 建立 gate；取齐服务后再启动 `startupRefresh`，只跑一轮全量探测 | 从源头消掉「凭据服务尚未就绪却先判定缺凭据」的竞态，不靠时长猜测 |
| 登记与观测分离 | 新账号身份只来自 `discoverAccounts` 的 registry；`providers[]` 按 registry 全量出卡（缺快照时 `status: loading/unconfigured`），「查询失败 / 缺凭据」是账号状态而不是「整行消失」 | 把「是否配置」与「是否有额度数据」拆成两个事实，派生账号不再因一次探测失败被隐藏 |
| 结果事务化 | 每轮探测是一次 transaction：`{ accounts, snapshots, failures, completedAt }` 一次性原子发布；`/summary` / `/usage` / `/providers/refresh` 共享同一 transaction，未完成前读上一版本 | 不再按单个源各自往 Map 里写，避免半轮快照污染已发布视图 |
| 去重合并 | `/providers/refresh` 与定时探测共用同一个 in-flight promise；重复 POST 合并到当前轮；手动刷新只在当前轮结束后按需补一轮 | 5 次重复探测从模型上消失，不依赖按钮 `disabled` |
| 跨轮 stale | 同进程旧成功窗口（含新 `_stale` 标记）在后续失败轮保留；若要在重启后也立刻有数据，需要额外“上次成功快照”缓存层 | 用一致性语义处理失败，而不是让失败把已有信息抹掉 |

**实施顺序**：① 启动 gate + 结果事务化（`index.js`）；② 账号登记与观测分离（`adapters.js` / `core.js` / 测试）；③ 刷新合并 + stale 语义（`index.js` / `adapters.js`）。三类方案互不依赖，可按阶段评审；不改 `daily.json` 与凭据读取边界。

**落点与 diff（实施前施工图）**

| 落点 | 结果 |
|---|---|
| `index.js` · `apply` | 等 `credentials` / `llm` / `settings` 就绪后再起首轮探测；未就绪不提前判缺凭据 |
| `index.js` · `refreshProviderCache` | 候选视图局部构建，完成后一次性原子发布 registry + snapshots |
| `adapters.js` · `readProviders` | registry 中已配置但本轮没有有效快照的派生账号，输出 loading 订阅条目；有窗口快照时被真实条目替换 |
| `index.js` · `/providers/refresh` | 单在途 `subscriptionRefresh` 合并重复 POST，返回同一 `done` |
| `adapters.js` · `readCachedSource` | 失败轮沿用同进程旧有效窗口并标 `_stale`（契约不变，补单测） |

**为何这些改动不是补丁**：gate 让启动顺序由宿主依赖声明保证；loading 条目把「配置存在」与「快照是否有数据」拆成两个事实；候选视图保证 `/summary` 不会读到半轮结果；refresh 合并让重复请求在模型上消失。

#### 9.5 不改的位置与理由

- `src/store.js`：不新增持久化锁存；观测不进入账本。
- `client.js`：不改展示逻辑；延迟根因在 host 首轮探测。
- `.credentials.yaml`：仍不读取，凭据只经 `ctx.credentials.resolve`。

#### 9.6 验收

- 环境与方式：本机 desktop 退出后重启，空缓存下观察 `[TD:provider] startup.refresh` 到 `vm build` 的首轮日志；目标：首轮 `providers=4 / subscription=2`，失败时账号状态可见而非整行消失。
- 补充：连续 5 次 `POST /providers/refresh` 在单在途窗口内只产生 1 轮探测；启动 gate 后 startup 只触发一轮全量探测。
- 前置确认：`opencode-go` 404 的端点 / 响应需在复现时一并记录（本日志未保留响应体）。
- 结果：代码已实施；L1 `npm test` 346 通过 / 1 本地构建跳过、L2 `npm run test:integration` 通过；L3 桌面重启验证通过（`2.9.1-local.2`，`startup.refresh` 16:23:07.255 → `opencode-go2 quota.ok` 16:23:08.517，`vm build providers=4 / subscription=2`）。

#### 9.7 日志取证

- 16:31:22.507 `startup.refresh`；16:31:31.993 `provider slow probeMs=9485`，failures 含 `opencode-go2`；16:31:31.994 `adapter.opencode quota.fail http 404`；16:31:31.996 `adapter.opencode-go2 detect.fail missing-credential refs=['OPENCODE_API_KEY_GO2']`；16:31:31.999 `vm build providers=3 api=2 subscription=1`。
- 16:32:14.254 `adapter.opencode quota.ok windows=3` + `adapter.opencode quota.ok account=opencode-go2 windows=3` + `provider subscriptions.refreshed ids=['opencode-go','opencode-go2']`；随后 16:32:15 又连续 4 次 `subscriptions.refreshed`（共 5 次）。
- 16:33:25.500 `vm build providers=4 api=2 subscription=2`（下一拍全量探测后稳定）。
