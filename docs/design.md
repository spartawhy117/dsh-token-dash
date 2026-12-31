# dsh-token-dash 设计文档

> 面向贡献者的架构说明。全文描述**当前实现**；后续改造在 plan 里写「现状 / 目标」，落地后回填本文。<br>
> UI 视觉以 [UI 设计](ui-design.md) 为唯一真源；需求背景见 [token-dash 计划（已归档）](plan/archived/feature_token_dash.md)。

## 版本历史

| 版本 | 日期 | 主要变更 |
|---|---|---|
| v3.24 | 2026-12-31 | 自定义 provider 生命周期门卫：`discoverAccounts` registry 带冻结 `activeIds`（活跃自定义路由）；`buildSummary` / `buildUsage` 对非内置 provider 做存在性过滤，已删除自定义路由的历史用量不建卡、不汇总；旧宿主 `ok=false` / 缺 `activeIds` 保持原展示 |
| v3.23 | 2026-12-26 | 订阅多账号：运行时按活跃路由 `baseURL` 命中显式 `routeHosts`，按账号隔离 credentials / cache / quota failures；registry 与 snapshots 原子发布；VM 提供 family / accountIndex，P1–P4 按账号展示与相邻分组 |
| v3.22 | 2026-12-21 | 路由准入适配 DSH 0.3.x（Issue #5）：宿主认证通过后传入 `peer` 的请求直接放行，远程入口（tailnet / 反向代理 / PWA）不再 403；无 `peer` 的宿主保留原回环判定 |
| v3.21 | 2026-12-18 | 统一取数与刷新节奏（Issue #1）：P1–P4 共用客户端 `vmStore`，唯一 timer = `prefs.refreshMs`，打开入口 / 切 range / 保存 prefs 不再发数据请求；宿主按 `refreshMs` 到期同步 force 探测 + 启动全量刷新（`startup.refresh`），`/usage` 不触发探测；按源连续失败 3 次才显示「数据获取失败」；prefs 保存后本地合成 summary 即时生效 |
| v3.20 | 2026-12-18 | P4 v2 续作：P4 由纯展示改为可点击触发器 + 「显示控制」浮层（内容分段 / 开关 / 全量看板跳转），新增 API 行（今日 + 余额）、订阅行紧凑规格（环 10/1.5）与三家缩写码（OC / CC / OR）、高度守卫；prefs 新增 `showPill` / `showSidebarQuota` / `sidebarQuotaMode`，P3 设置胶囊新增「显示」行；P1 与 P4 共享一次 `/summary` 请求 |
| v3.19 | 2026-12-18 | 后端口径收口：OpenRouter key 附属字段与 `/credits` 401/403/解析失败语义、Command Code 币种与订阅视图边界、自定义 API 余额源与模块清单 |
| v3.18 | 2026-12-18 | GLM v3 `CREDIT_LIMIT` 与 credit 已用算法；Command Code 改 USD、`windowLimits` used/cap 与 credits 三池；OpenRouter `/api/v1/key` 与可选 `OPENROUTER_MANAGEMENT_API_KEY`，余额不再钳 0 |
| v3.17 | 2026-12-05 | 接入 MiniMax（9 家）：区域自动识别（双区域探测 + 进程内 pin + 手动覆盖）、`sk-api-` 按量余额、订阅卡区域徽标；`ProviderSnapshot` 新增只读 `region` / `regions` / `manualMiss`，prefs 新增 `providerRegion` |
| v3.16 | 2026-11-23 | 选卡改为服务端归一化：`SummaryVM` 新增只读 `activeProviderId`，UI 据此选卡而不再自行比对名称；补充别名表归属约束 |
| v3.15 | 2026-11-23 | 新增 §刷新链路与选卡口径：取数与探测解耦（stale-while-revalidate）、宿主调用 5s 超时、失败沿用旧快照标 `stale`、选卡三级回退；`ProviderSnapshot` / `SummaryVM` 新增只读 `stale` |
| v3.14 | 2026-11-20 | 订阅估算 API 价格：`/usage` 的 `models[]` 与 VM 的 `provider.usage` 新增只读估算字段，费用口径不变 |
| v3.13 | 2026-11-16 | P3 四格摘要带与用量趋势柱：`/usage` 新增 `series` / `grain`，摘要带两格 → 四格 |
| v3.9 | 2026-11-10 | 第三方 provider 自适应计价（纯模型名匹配 + 形态/币种声明 + 未定价补算）；确立「只做到 L2」；接入 Ollama |
| v3.6 | 2026-11-10 | 拆出 §两条独立链路：算钱链零凭据、查余额链唯一用 Key，两者只在 `provider` 字符串上交叉 |
| v3.4 | 2026-11-05 | Provider 源表收敛为声明式 `PROVIDER_SOURCES`（7 家 + 每源缓存），新增家只加表行 |
| v3.3 | 2026-11-04 | 补 §client.js 组件分层：几何 / 文本 / 组合 / 页面四层与公共函数 |
| v3.1 | 2026-11-04 | P2/P3 重构：看板整页化、浮层收敛为「当前模型」 |
| v3.0 | 2026-11-02 | 余额语义改为账户真实余额、预算不渲染进度条；P3 走宿主全局面板 |

## 设计目标

**一句话**：在 DSH 本地、零凭据前提下，把「用了多少」记准，把「大概多少钱」估出来——不追账单级精确。

| 层 | 目标 |
|---|---|
| L0 记录 | 任意 provider 的 token 都入账，不要求 provider 已知 |
| L1 估算 | 任意模型名可出价，或明确「未定价」并给出原因 |
| L2 纠偏 | 形态与币种可声明，未定价可见、可补算 |

**非目标（当前实现）**：不做厂商识别（现有官方 provider 不看 `baseURL` / 域名；DSH 自定义路由读取宿主配置仅为 Sub2API 余额探测，见 §第三方接入与扩展边界）；不承诺金额等于账单；不做通用 custom 数据源；不做 provider 插件化（不拆 per-provider 文件、不引入 DI）。订阅多账号的 `baseURL` 归属派生属于 `feature_subscription_multi_account.md` 的待实施方案，只有代码落地并回写本节后才改变该现状描述。

**达成的判据**：① 要么出价（带置信度）要么明确未定价，不静默 ¥0；② 币种可一句话改对；③ 订阅不把套餐算成按量；④ 金额处处标为估算。

> 全文描述**当前实现**；后续改造在 plan 里写「现状 / 目标」，落地后回填本文。

## 总体架构

```text
DSH 宿主（Electron / web）
├─ host 端（index.js，Node）     采集 · 归属 · 聚合 · 侦测 · 路由 · 日志
└─ client 端（client.js，浏览器）  P1 Pill · P2 浮层 · P3 整页

两端只通过 /token-dash/api/* 通信：
  client ──GET /summary · /usage──────────→ host
  client ──POST /prefs · /log · /refresh──→ host
```

- **host 只做数据**，无 UI；**client 只做展示**，无业务计算。
- **边界**：adapter 只输出 `ProviderSnapshot`；VM 只输出 `SummaryVM`；UI 只消费 VM，不知道 provider id 与价格页 URL。

## 两条独立链路（先读这一节）

| 链路 | 回答什么 | 输入 | 用 Key | 模块 |
|---|---|---|---|---|
| **A · 算钱** | 今天花了多少？ | 宿主事件的 `provider/model/tokens` | **否** | `collect → core → pricing` |
| **B · 查余额** | 还剩多少？配额用了几成？ | provider 的 API KEY | **是** | `quota-sources → adapters` |

**Key 只决定链路 B 能不能跑，不改变链路 A**。三个时相：

| 时相 | 触发 | 用 Key | 做什么 |
|---|---|---|---|
| ① 配置 | 用户填 provider / Key | — | 宿主存配置，**插件不感知**（无凭据变更钩子） |
| ② 写入 | 宿主 `session/event` | 否 | 记账 + 算钱，落 `daily.json` |
| ③ 读取 | `GET /summary` · `POST /providers/refresh` | **是** | 取快照 → 组装 VM → 返回浏览器 |

### 处理流程（`tencent` 实例）

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant DSH as DSH 宿主
  participant C as client
  participant H as host
  participant P as pricing
  participant X as 余额接口

  U->>DSH: provider = tencent · 填 API KEY
  Note over H: ① 配置期 —— 插件不感知，计价不依赖它

  rect rgba(150, 160, 175, 0.14)
    Note over DSH,P: ② 写入期 · 零凭据
    DSH->>H: session/event（usage）
    H->>H: ingest：watermark 去重 · 来源回退
    H->>H: kindOf → registry 未收录 → api
    H->>P: resolvePrice(model, tencent, ts)
    P->>P: override 未命中 → exact/alias/pattern/fuzzy
    Note over P: fuzzy 剥掉 ioa → deepseek-v4.1-flash
    P->>P: selectTable(CNY) → 社区表 → 峰谷取价
    P-->>H: PriceQuote（CNY · fuzzy）
    H->>H: cost += Σ(tok×price)/1e6 → daily.json
  end

  rect rgba(150, 160, 175, 0.10)
    Note over C,X: ③ 读取期 · 唯一读 Key
    C->>H: GET /token-dash/api/summary
    H->>X: readProviders：解析凭据 → 查余额
    X-->>H: balance / windows / error
    H->>H: buildSummary → SummaryVM
    H-->>C: 200 SummaryVM
  end
```

### 识别分支（输入 → 结果）

```mermaid
flowchart TD
  IN["provider=tencent · model=deepseek-v4.1-flash-ioa"] --> K{"kindOf 五步<br/>billingModes→快照 mode→固化→registry→兜底 api"}
  K -->|"subscription"| SUB["priced=subscription · cost+=0"]
  K -->|"api"| OV{"override 命中？"}
  OV -->|"命中"| QO["override 价 + 币种"]
  OV -->|"未命中"| M{"exact → alias → pattern → fuzzy"}
  M -->|"未命中"| NUL["null · reason=no-model-price / ambiguous"]
  M -->|"命中"| TB{"selectTable 币种"}
  TB -->|"USD 且路由表有"| US["router 表 · USD"]
  TB -->|"其余"| CN["社区表 · CNY"]
  US --> PR["峰谷取价"]
  CN --> PR
  PR --> OK["priced=true · cost+=Σ(tok×price)/1e6"]
  QO --> OK
  NUL --> Z["priced=false · cost+=0"]
  OK --> EMPTY{"tokens 全 0？"}
  Z --> EMPTY
  SUB --> EMPTY
  EMPTY -->|"是"| E0["priced='empty'"]
  EMPTY -->|"否"| KEEP["保留判定"]
```

读法：先 `kindOf` 定形态（`subscription` 短路），再按 override → 四级匹配 → 选表短路；未命中记未定价并带 `reason`，最后统一做一次 `tokens==0 → 'empty'` 覆盖。

| 约束 | 规则 |
|---|---|
| 形态 | 只认 `billingModes` / 快照 `mode` / 固化值 / registry；**不读 `meta.kind`**，无 `unknown` 态 |
| 计价 | 只比模型名；provider 只用于选表与形态判定 |
| 币种 | `prefs.providerCurrency` → 快照 → registry；只选表 / 声明，**不换算** |
| 币种不匹配 | 报价币种 ≠ provider 币种 → 未定价（`currency-mismatch`），不写 `cost` |
| 未定价 | 留 `reason` 进 VM；启动自动补算，已计价行不动 |

**关键结论**：模型名来自宿主事件，**不从 API KEY 解析**；插件不请求模型、不数 token。这是自建 provider（如 `tencent`）零配置即可计价的原因。

## 刷新链路与选卡口径（v3.21 Issue #1）

链路 B 的读取侧：**用户改一个东西，界面多久能看到**。P1–P4 共用 **一个客户端 `vmStore`** 与 **一个周期 = prefs.refreshMs**（30s / 1min / 5min）；选卡口径决定「看到的是谁的卡」。

| 入口 | 刷新调度 | 关键约束 |
|---|---|---|
| P1 / P2 / P3 / P4 | 共同订阅 `vmStore`；唯一 timer 按 `prefs.refreshMs` | 打开面板 / 看板 / 浮层、切 range、保存 prefs 均不触发数据请求 |
| 每拍 | 先 `GET /summary?active=…`，成功后并发 4 个 `GET /usage?range=` | 链式 `setTimeout`（不重叠）；页面隐藏停表，恢复可见未满周期不补拍 |
| 启动 | 宿主 ready 后全量 force 探测一次（`startup.refresh`）；客户端 `vmStore.start()` 立即一拍 + 一次 `/prefs` | 首拉与启动探测经 single-flight 合并 |
| 手动刷新 | P2 刷新位 / P3 刷新 / 错误重试 → `store.refreshNow()`；P3「重新检测订阅配额」→ `POST /providers/refresh` 后刷新 | 同样计入失败次数；`refreshing` 由 store 统一提供 |
| 选卡同步 | active 变化时 `fetchSummary({ active })` 一次 | 不是刷新拍：不设计时器、失败不计数 |

**失败语义**：store 按 `summary` 与各 `usage:<range>` 维护连续失败次数（每拍每源最多 +1，成功清零），`providersDegraded === true` 计失败；<3 次保留上次快照继续显示，**≥3 次**相关数据区显示「数据获取失败」+ 重试；单个 provider 探测失败仍由宿主沿用旧快照并标 `stale` → 「数据待更新」徽标。

**prefs 即时生效**：`putPrefs` 成功后 store 更新 `prefs` 并本地合成 summary 视图（显示键 + 预算），P1–P4 立即重渲染、不发数据请求。

### 取数：按 refreshMs 到期同步探测

宿主探测门卫按最近一轮探测**开始**时间 + `refreshMs`（提前 10%）判到期；到期时 `/summary` 同步 await 一次 force 探测（绕过源 `until`，保留 in-flight 合并与失败沿用旧快照 + `_stale`）。`/usage` 不触发探测，只读缓存（冷启动未 bootstrap 时兜底等待一次）。

```mermaid
sequenceDiagram
  participant UI as client vmStore
  participant RT as index
  participant AD as adapters
  participant SVC as 宿主服务
  UI->>RT: GET /summary?active=…（一拍开始）
  alt 未到拍点
    RT-->>UI: 直接构建 VM 返回
  else 已到拍点（或冷启动）
    RT->>AD: refreshProviderCache(force)（single-flight）
    AD->>SVC: 凭据 / 余额（5s host 超时）
    SVC-->>AD: 超时 → host-timeout / 失败沿用旧快照 + _stale
    AD-->>RT: 探测结果
    RT-->>UI: 返回新 VM（失败项带 stale）
  end
  UI->>RT: GET /usage ×4（不触发探测，读宿主缓存）
  RT-->>UI: UsageVM
```

要点：周期由 `refreshMs` 决定（不再有固定 5s 门卫 / 30s / 10s 上限）；宿主调用仍有 5s 上界；失败不清空卡片。

- **去重**：单在途 promise，并发请求共用同一次等待；`force` 忽略源 `until` 仍复用 in-flight。
- **失败不清快照**：探测 null/异常且有旧值 → 沿用 + `_stale`；无旧值才落 `:none` / `:error`。

### 选卡：服务端归一化后回显

独立于取数的另一个问题：**卡片按哪个 provider 渲染**。

关键约束：宿主上报的是**路由名**（如 `deepseek-account`），而 `providers[].id` 是**内部 id**（`deepseek-official`），两者不一定同字。UI 不认识 provider 别名（设计边界），故由**服务端归一化后经 VM 回显**。

```mermaid
flowchart TD
  A["渲染 P1 卡片 / P2 主区"] --> B{"VM.activeProviderId 在 providers 中？"}
  B -->|"命中"| C["用它（服务端已归一化）"]
  B -->|"缺失/非法"| D{"本地 active 直比？"}
  D -->|"命中"| E["用本地 active"]
  D -->|"缺失"| F{"currentProviderId 在？"}
  F -->|"命中"| G["用记账口径"]
  F -->|"缺失"| H["providers[0]"]
  C --> Z["首卡排序同源"]
  E --> Z
  G --> Z
  H --> Z
```

读法：**归一化在服务端完成**（`normalizeProvider`），UI 只做 id 查找；本地直比保留为兜底，不为 UI 引入别名知识。

| 来源 | 何时更新 | 说明 |
|---|---|---|
| `activeProviderId`（VM 回显） | 每次 `/summary` | 服务端把 `?active=` 归一化后的结果，**首选** |
| `active`（投影 `modelSelection`） | 切换即刻 | 本地直比，仅在同字时命中 |
| `state.currentProvider` | **发下一条消息记账时** | 切完不发消息就是旧值，仅兜底 |

- **记账口径不被覆盖**：回退链只影响 VM 输出与排序，**不写回** `state.currentProvider`，不落盘。
- **别名表归属**：`normalizeProvider`（`src/providers.js`）是唯一别名真源；新增 provider 时须同步，否则路由名与内部 id 不同字会回落记账口径。

## 数据流

- **三层归属**：`message.source`（权威）→ 会话归因状态（回退：`request/header` 优先，`model/selection` 次之）→ 模型名前缀（视图兜底）；第三层只在 VM 归因，不改 `daily.json`。回退命中时记录带 `attribution='fallback'`，实时入账落 `collect.usage.attr-fallback`（`provider` / `model` / `from`），`backfill` 汇总 `fallbacks` 计数——跨模型会话是否串行归因可直接由日志判定。
- **去重**：`ingest` 按 `event.seq` + `watermarks` 幂等；`backfill` 与实时共用同一 `ingest`。
- **缓存**：`readProviders` 按源缓存（成功 60s / 失败 10s / in-flight 复用），`429` 按 `Retry-After` 退避；探测拍点按 `prefs.refreshMs`（force 忽略源 `until`）见 §刷新链路与选卡口径。
- **不重算**：`buildSummary` 的 `cost` 全部来自 `daily.json`；快照只提供 `balance` / `windows` / `currency` / `kind`，**不参与金额计算**。
 - **存在性门卫**：内置 9 家始终可见；非内置 provider 只有在 `registry.activeIds`（本轮活跃自定义路由）中才进入 VM；已从 DSH 配置删除的自定义路由不再出现在 `providers[]` / `/usage`，历史 `daily.json` 行保留、同名配置恢复后自动重新展示（见 `bug_provider_lifecycle.md`）。
- **冷启动**：`backfill` 与实时 ingest 以 `pricingReady`（≤5s）为计价基线，超时降级并记 `pricing.ready`。

## 数据备份（P3 导出 / 导入）

```text
GET /export → buildExport = { schema, exportedAt, month, prefs, providerKinds, days, usage }
POST /import → validateBundle → 备份 prefs/daily 为 *.import-backup-<ts>
             → prefs 覆盖 · 当月 days 覆盖 · providerKinds 合并 → providerCache 失效
```

只带设置与当月使用；订阅窗口 / 余额 / 日志 / 价目不进包。单 JSON 文件、不打包 zip——当月不足 500KB，压缩收益低于实现与失败成本，且能靠 `schema` / `month` 整包校验。

## Provider / VM / UI 边界

```text
ProviderDescriptor（静态，providers.js）
  id / label / currency / subscription / defaultModel / prefixes / modelLabels / pricingUrl

ProviderSnapshot（adapters → VM 的唯一 DTO）
  id / name / kind / mode / currency / status / balance / windows[] / error / quotaError / fetchedAt / stale?
  family? / accountIndex?（仅多账号 family；主账号 index=1，派生账号按 id 稳定从 2 编号）
  balance? = { amount, status, currency, updatedAt } + 可选附属字段（见下）
    OpenRouter：keyLimit / keyRemaining / keyReset / keyUsageMonthly / keyUsageDaily / keyUsageWeekly
    Ollama：packageLeft / allowance / used / purchased / periodEnd（legacy 另有 legacy: true）
    Kimi / 自定义 Sub2API：amount / status / currency；自定义源可带任意自有字段
  region? / regions? / regionSource? / manualMiss?（仅带区域能力的 provider；regionSource = manual / hint / default）

SummaryVM（core → client 的唯一 DTO）
  providers[] / breakdown.models[] / today / month / cost / apiTotals
  currentProviderId / activeProviderId / pricingLinks[] / version / refreshMs
  providers[].currencySource / providers[].stale
  showPill? / showSidebarQuota? / sidebarQuotaMode?（prefs 透传，与 showBalance 同款）
```

- **Adapters**：外部请求、解析、错误分类；出口经 `toSnapshot` 归一，不把 `plans` / `_error` 带进 VM。
- **VM**：纯聚合、不做 IO；`windows` 长度 0–3，缺窗不补占位。
- **UI**：只读 `SummaryVM`；按 `kind` / `status` / `currency` 渲染，不出现 provider id、价格页 URL。
 - **多账号**：provider id 是账号 / 账本桶键；`family` 决定定价、静态 source 与短名族；`accountIndex` 只用于稳定排序与短名序号。P3 / P4 同 family 相邻，P1 / P2 按 `activeProviderId` 选中具体账号。
- **响应当前选择**：slot 的 `useProjection(key)` 是宿主提供的**响应式订阅**（`ProjectionValueStore.faceOf`），`modelSelection` 变化会触发重渲染——无需另建订阅通道，但**必须自己消费 `active`**，否则退回记账口径。
- **页面入口**：P3 走宿主全局面板——`slots.inject('main')` 注册整页，`sidebar.panellist` 注册同 `id` 侧栏行。
- **P1 槽位**：只挂 `conversation.composer.dock`；不占 `conversation.hero.agentPreset`。
- **P4 槽位**：挂 `sidebar.footer.action` 取 `wide`，用固定定位贴在 `.footerActions` 行动态测量的上方（宿主底部入口行；Remote 等可有可无，未装时即头像 / 设置行上方），不依赖 Remote；入口判定顺序 `wide → showSidebarQuota → 按 sidebarQuotaMode 过滤后的行数`，不满足即返回 null。块按 `sidebarQuotaMode` 渲染全部 `kind === 'subscription'` 的订阅行（每行短名 + 1–3 个 P1 窗口）与全部 `kind === 'api'` 的 API 行（短名 + 今日 + 余额，不画环）；块 `max-height: 45vh` + 内部纵向滚动。整块是可点击触发器（`role=button` / `tabIndex=0` / `aria-expanded`），点击在块上方弹出「显示控制」浮层（「内容」分段 全部 / 仅订阅 / 仅 API、开关「输入框 Pill」与「侧栏额度块」、互斥提示「至少保留一个」、整行按钮「全量看板」跳 P3）。**浮层只写 prefs、不承载数据**：保存走 `PUT /prefs`（写 `showPill` / `showSidebarQuota` / `sidebarQuotaMode`），成功后 `emitPrefs` 让 P1 / P4 立即重取 `/summary`，失败回滚；浮层本身不读、不拼任何数据。不占用 footer 横向行、不改宿主样式。

## Provider 源表与账号注册表（v3.23）

> 当前仍是 9 个静态 family source：DeepSeek / GLM / Kimi / OpenRouter / Qwen / OpenCode Go / Command Code / Ollama / MiniMax。订阅 family 可从活跃 DSH 自定义路由派生最多 5 个账号；source 定义端点与解析器，账号 registry 定义本轮 id / family / region / own credential ref。
> **区域能力两种形态**：GLM / Kimi / Qwen 在源行静态声明 `regions: ['cn','global']` 与 `hint`，区域只来自「`prefs.providerRegion` → 凭据名 → 默认 `cn`」，端点和币种查 `REGION_PROFILES`，**不看响应判断、不做 pin**；MiniMax 保留 `quota.regions` 自动探测 / pin / paygo，是唯一例外。
> **`deriveKeyRef` 只适用于自定义 route**。内置 route 凭据名由 pi-ai 写死：`opencode` 与 `opencode-go` 都读 `OPENCODE_API_KEY`，故 OpenCode Go 声明 `refs: ['OPENCODE_API_KEY', 'OPENCODE_GO_API_KEY']`（主名跟随生态、旧名兜底）。

```text
readProviders(ctx, prefs, cache)
discoverAccounts(ctx, prefs)
  → 9 个主账号 + 活跃 routeHosts 匹配的派生账号
  → 冻结 { accounts, byId, derivedIds, skips }；不读 Key、不发请求

readProviders(ctx, prefs, cache, { registry })
  → for (account of registry.accounts)，并发按账号 id 缓存
      legacy: glm / kimi / qwen；派生账号只解析自己的 credentialRef
      declarative: resolveCredentialSet → preflight? → 区域候选（主账号手动 / pin / 有 Key 区域；派生账号固定 route region）
      → 区内 fetch(quota.url | fallbackUrl) → 鉴权失败才换区
  → parse → normalizeWindows（0–3、夹取、缺窗不补）
  → usage 钩子可选：失败只记日志，不影响余额
  → toSnapshot → ProviderSnapshot[]
  → 每账号缓存 60s / 10s + in-flight；派生账号无窗口失败不缓存快照；已有成功窗口失败时保留 `_stale`；429 复用旧快照并按 Retry-After 退避
  → registry 与 snapshots 完整后由 `index.js` 一次性发布；summary / usage / refresh 捕获同一 published view
```

| 约束 | 定义 |
|---|---|
| 源表形状 | `{ id, kind, currency, legacy?, regions?, hint?, credential?, quota?, usage?, preflight? }`；静态区域源用顶层 `regions` / `hint`；MiniMax 例外在 `quota` 内声明 `regions` / `hint` / `keyKinds` / `paygo` |
| 凭据 | 只支持 `bearer` 与 `oauth-reuse`；统一走宿主 `credentials.resolve`，不做 Cookie、不读本机文件；自定义 API 余额源另有宿主 `settings` 的 baseURL / apiKeyEnv 例外，见下节 |
| 窗口 | 长度 0–3，`key ∈ 5h/week/month/session`，`usedPercent ∈ [0,100]` |
| 新增一家 | 源表 1 行 + `parse` + 1 份 fixture；有区域能力再加 `regions` / `hint` 与 `REGION_PROFILES` 一行 |
| Command Code | 声明式源，币种 USD；`windowLimits`（顶层或 credits 内嵌）为 `{ used, cap, resetAt }`，`resetAt` 接受秒 / 毫秒 / ISO；`limited` 字段不参与判定；余额 = monthlyCredits + purchasedCredits + freeCredits（旧数字 / 对象形状兼容）；订阅卡当前只渲染窗口，不渲染 `balance` |
| OpenRouter | legacy 源，并行 `GET /api/v1/key`（primary）与 `/api/v1/credits`（`OPENROUTER_MANAGEMENT_API_KEY` 优先，否则 primary）；key cap 与账户余额分开；`/key` 失败只丢明细（`_keyError`），`/credits` 失败只影响余额，401 记 `unconfigured`、403 记 `unsupported`、其余 `error`；负余额不钳 0 |
| 余额附属字段 | `toSnapshot` 原样保留 `balance` 对象（含 `keyLimit` / `keyRemaining` / `keyUsageMonthly` 等），VM 经 `balance: info.balance` 透传，仅 UI 说明行 / API 卡读取；不参与任何金额聚合 |
| 区域（静态） | `REGION_PROFILES[id][region] = { currency, quota[], balanceHost? }`；区域 = prefs → 凭据名 hint → `cn`；`pickKey` 优先取 hint 命中该区的凭据；切错区只会币种不对或鉴权失败，无自动换区 |
| 区域（MiniMax 例外） | `quota.regions[regionId] = { currency, urls[], balanceUrl }`；`hint` 决定探测顺序与 Key 归属；pin 在进程内，鉴权失败即清 |
| 鉴权失败分类 | GLM 恒 `200`：`body.code` 非 0/200 时 `401/403/1001 → auth`、其余 `business`；Kimi 用 HTTP `401/403`。都不得落成 `parse` |
| 错误 | `unconfigured` 不算刷新失败；5xx 带 `upstream`；401→`unconfigured`、429 保留旧值、其余→`error` |

## 第三方接入与扩展边界

| 判据 | 要求 |
|---|---|
| 端点 | 官方 API、Bearer 或宿主 OAuth；Cookie 型仅强需求时接入 |
| 文档 | 响应字段可从官方文档或实机验证，不靠猜 |
| 稳定性 | 有版本或 fallback；失败降级为「查询失败」，不误报 |

**接入顺序**：① 先定形态（纯额度 / 纯按量 / 混合）；② 只做额度→只动 `PROVIDER_SOURCES`，只做计价→只动计价链；③ 两者都要 → 拆两个 feature。

**自定义 API 余额源（例外）**：DSH 的 `llm-pi-ai` 自定义路由由适配器从宿主 `settings` 读取 `baseURL` / `apiKeyEnv`，经 `credentials` 取 Key，探测 Sub2API `GET /v1/usage`，只回填 `ProviderSnapshot.balance`；官方 9 家仍走原固定源。只认 USD 余额，非 Sub2API / 非 USD / 失效都静默降级；不读 profile 文件、不接 `/v1/usage/records`。这也是「不读宿主配置」的唯一例外（实现见 `src/custom-balance.js`）。

## 路由与鉴权

| 项 | 规则 |
|---|---|
| 挂载 | `webServer.register({ kind:'prefix', path:'/token-dash/api' })` |
| 鉴权 | DSH 0.3.x：路由默认 `required`，宿主认证通过后作为 handler 第三参传入的 `peer` 直接放行；无 `peer` 时及 0.2.x 宿主回退旧判定：回环放行，非回环走 `connection.requestRejection` 或校验 `remoteAddress + host + origin`，失败 403 |
| 脱敏 | 错误响应只返回 `reason`，不含上游 body / Key |
| `/usage` DTO | `{ range, startAt, endAt, totals, total, models, series, grain }`；订阅行额外带 `estimatedCost` / `estimatedPriced` |
| `/update` | `{ current, latest, hasUpdate, published, source }`；`?refresh=1` 跳过 5min 缓存 |
| `/log` 白名单 | 只接受 `CLIENT_LOG_MODULES` 内模块 |
| 更新检测 | 启动 30s 后无条件检测；运行中每 4h；恢复可见且距上次 ≥4h 补检 |

## 文件目录组织

```text
index.js         host 入口：服务注册、路由、更新、日志接线
client.js        client bundle：Pill / Panel / BoardPage / 公共组件
src/
  core.js        纯聚合：buildSummary、addRecord、口径、排序、预算
  collect.js     事件采集：recordFromEvent / ingest / backfill
  adapters.js    供应商侦测 + toSnapshot 边界 + 事件日志映射
  custom-balance.js 自定义 DSH API 的 Sub2API 余额探测（唯一读取宿主 settings 的例外）
  quota-sources.js 声明式源表、端点与解析
  providers.js   provider registry：别名/币种/默认模型/价格页
  catalog.js     价目归一 → CatalogEntry（预编译正则、去重）
  match.js       模型名四级解析（纯函数）
  pricing.js     override + 选表 + 峰谷 + 置信度
  catalog.json   内置价目（随包发布）
  backup.js      导出/导入（纯函数）
  store.js       持久化：daily/prefs 原子写、flusher
  diagnostics.js 日志器（JSONL、脱敏、轮转）
  version.js     版本比较（本地包提示更新判定）
locale/          zh.json / en.json
scripts/integration.mjs  集成测试（真实宿主 API + Playwright UI）
test/unit/       L1 单元测试
docs/            本目录
```

## client.js 组件分层

| 层 | 组件 | 职责 |
|---|---|---|
| 几何 | `ProgressRing` | 弧长、描边、尺寸 |
| 文本 | `PercentValue` | 数值 → 百分比文本 |
| 组合 | `InlineRing` | 环 + 右侧数字（P1 / P2） |
| 组合 | `QuotaGauge` | 环心标签 + 三行辅助（P3） |
| 页面 | `Pill` / `Panel` / `BoardPage` | 布局、交互；数据只读 `vmStore`（Issue #1） |
| 展示 | `SubscriptionFooter` | 侧栏底部订阅块（可点击触发器）：只读共享 `vmStore` 的 `SummaryVM` 与 prefs 合成视图（与 `Pill` / `Panel` / `BoardPage` 同源，唯一 timer = `prefs.refreshMs`，挂载 / 展开 / 保存 prefs 均不发数据请求，Issue #1）；订阅行复用 `SubWindow` 并传紧凑规格（环 `ringSize: 10` / `ringStroke: 1.5` / `gap: 2`，窗口组 gap 2、分隔符两侧 margin 1px、名称↔窗口组 column-gap 3，P1 保持 14/2 与 gap 4）；名称经 `quotaDisplayName` 查三家缩写码 `OC` / `CC` / `OR`（`client.js` 的 `PROVIDER_SHORT`，按 `provider.id` 查，未命中回退 `subscriptionDisplayName`，`title` 与块级 `aria-label` 仍用 VM 全名）；`SubscriptionFooterApiRow` 渲染 API 行（今日 + 余额，余额开关关闭 / 余额为空时不渲染该段）；按 `sidebarQuotaMode` 过滤（被过滤的一类整类不渲染，过滤后再判行数 > 0）；`DisplayControlPopover` 浮层只读写 prefs、不承载数据；`display: contents` marker 找 `[data-slot="sidebar.footer.action"]` 的父级 rect 后 fixed 定位 |

公共函数 `stateOf` / `percentText` 三页共用；视觉契约见 [`ui-design.md`](ui-design.md)。

## 模块职责速查

| 模块 | 职责 | 不做 |
|---|---|---|
| core | VM 聚合、口径、排序、预算；入账先判 `kind` | IO / 读时钟 / **凭据** |
| collect | 事件提取与归属、水位去重、回填 | 落盘 / **凭据** |
| adapters | 外部请求与解析、错误分类、`toSnapshot`、**唯一解析凭据** | UI / 计价匹配 |
| providers | descriptor registry、`kind` 兜底 | IO / 请求 / **凭据** |
| catalog | 价目归一 | IO / 匹配 / 认识 provider |
| match | 四级模型名解析 | IO / 认识 provider |
| pricing | override、选表、峰谷、置信度 | **凭据** / 厂商识别 |
| backup | 导出构建、导入校验 | IO / 渲染 |
| store | 文件读写与原子性 | 业务逻辑 |
| client | 渲染与交互；`vmStore` 统一取数（唯一 timer、失败计数、prefs 合成） | 业务计算 / 硬编码 provider |
| index | 路由、探测调度（按 `refreshMs` 到期同步 force 探测 / 启动全量刷新） | VM 计算 / 解析凭据 |

> **凭据边界**：只有 `adapters` 经 `ctx.credentials.resolve` 取 Key，且仅用于链路 B。链路 A 全程零凭据——这是自建 provider 零配置可计价的前提。

## 日志体系

- **文件**：`$DSH_HOME/logs/dsh-token-dash/`，JSONL；每行带 `module` 与 `prefix: "[TD:<module>]"`，分类以 `module` 为准。
- **模块**：`boot / slot / pricing / collect / vm / provider / update / diag / route / data` + `adapter.*`（deepseek / glm / kimi / openrouter / qwen / opencode / commandcode / ollama / minimax / balance）。`adapter.balance` 只记自定义 Sub2API 余额探测（`probe` / `skip`）。
- **事件**：`adapter.*` 的 `quota.ok / quota.fail / quota.parse / credits.ok / credits.error / balance.ok / balance.error / detect.fail`；`provider.slow / cache.state / kind.stamp`；`route.forbidden`；`collect.usage.attr-fallback`（归属回退，带 `from`）。
- **错误分类**：`errorKind`（http / timeout / network / parse / **host-timeout**）+ `httpStatus`；`host-timeout` 指宿主服务调用超 5000ms。
- **归因**：`provider.slow` 带 `slowest`；`vm build/usage` 带 `probe` 模式（`fresh` / `bootstrap` / `refreshed`，`/usage` 为 `fresh` 或冷启动 `bootstrap`）；启动探测记 `provider.startup.refresh`。
- **脱敏**：不记 Key / orgId / 对话内容 / 响应体。

## 关键设计决策（摘要）

1. **严格本月口径**：费用/用量/预算按当月；「配置即可见」兜底（无消耗时补默认模型行）。
2. **三层模型归属**：兼容无 source 标注的历史数据，不迁移 `daily.json`。
3. **余额语义**：余额 = 账户真实余额；预算用「已用 / 计划余额」表达，不渲染进度条。
4. **纯 JS 无构建**：源码即产物；npm 发布由 `files` 控制。
5. **只读本地数据**：不统计标题生成、不发起计费请求、凭据不落盘。
6. **Provider 边界收口**：adapter→Snapshot、VM→SummaryVM、UI 只消费 VM；provider 差异不扩散。
7. **不做 provider 插件系统**：单文件源表 + 四个可选钩子，避免过度抽象。
8. **配置面收口**：`prefs` = `budgets` / `billingModes` / `refreshMs` / `showBalance` / `priceOverrides` / `providerCurrency` / `providerRegion` / `showPill` / `showSidebarQuota` / `sidebarQuotaMode`。`showPill` / `showSidebarQuota` 默认 `true`，两者皆 `false` 时归一为 `showPill = true`（`loadPrefs` / `normalizePrefs` 两层兜底）；`sidebarQuotaMode` 默认 `all`，只接受 `all` / `subscription` / `api`，非法值回落 `all`。
9. **整页入口走宿主管局面板**：`main` + `sidebar.panellist` 同 key 注册，浮层只留当前模型。
10. **仓库入口是静态链接**：不请求 `/repo`、不展示 star。
11. **取数收敛成源表**：新增家只加表行与解析钩子，`adapters.js` 不新增 provider if 分支。
12. **不做 Cookie / 本机登录态**：凭据会过期或越界读用户目录。
13. **升级不迁移数据**：账本与设置独立于 profile；跨机走导出 / 导入。
14. **P3 自持滚动与 4px 间距**：间距只用 4 / 8 / 12 / 16 / 24 / 32。
15. **DSH 兼容基线**：`0.2.2` 全项验证过 `slots / layout / webServer / sessionPersistence / credentials`；`0.3.0-rc.1` 实机验证 2.6.2 正常加载与取数（三槽挂载 / 余额 / 订阅窗口 / 价目表），未重跑全项走查。
16. **两条独立链路**：算钱链零凭据，查余额链唯一用 Key；只在 `provider` 字符串上交叉（见 §两条独立链路）。
17. **只做到 L2**：记录 + 估算 + 纠偏，不承诺账单级精确。
18. **第三方 provider 按 feature 接入**：先定形态，两者都要时拆两个 feature。
19. **取数与探测**（v3.15，v3.21 调整）：宿主调用 5000ms 超时，失败沿用旧快照并标 `stale` 的语义保留；v3.15 的「/summary、/usage 一律 stale-while-revalidate + 5s 门卫」已被 Issue #1 取代——到期由 `/summary` **同步 await** 一次 force 探测（周期 = `prefs.refreshMs`，提前 10%），`/usage` 不触发探测。理由：周期由用户设置决定后，若仍按固定 5s 转后台，30s / 1min / 5min 拍点会拿不到新数据；探测耗时仍受 host timeout 约束。
20. **选卡在服务端归一化**（v3.16）：宿主上报的是路由名，与 `providers[].id` 不一定同字；由 `pick()` 经 `normalizeProvider` 归一化后回显为 VM 的 `activeProviderId`，UI 直接消费、不承担别名知识；回退顺序 activeProviderId → 本地 active → 记账口径 → 首卡，**首卡排序同源**，不写回状态、不落盘。
21. **P1–P4 共享一个 vmStore**（v3.20 起为共享 summary，v3.21 Issue #1 收敛）：四入口只订阅模块级 `vmStore`，唯一 timer = `prefs.refreshMs`（链式 setTimeout、隐藏停表、不重叠）；打开入口 / 切 range / 保存 prefs 不发数据请求，prefs 保存后本地合成 summary 立即重渲染；失败按源连续 3 次才显示「数据获取失败」。开关只控制入口是否渲染，不改数据口径、计价或接口。
