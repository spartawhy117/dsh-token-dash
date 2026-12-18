# 侧栏底部订阅额度入口（P4）

> 状态：待归档（v1 / v2 已交付并随 `2.7.1-local.2`–`.6` 打包；Issue #1 统一刷新节奏 / 启动全量刷新 / VM 单一来源 / 三次失败才报错已修复并经桌面端重启复核，随 **2.8.0** 正式发布）<br>
> 创建时间：2026-12-18<br>
> 更新时间：2026-12-19（Issue #1 已修复并收口为压缩卡；随 `2.8.0` 正式发布；补记 local.4 名称右对齐、local.5 删除常驻滑杆图标、local.6 余额按量行判定）<br>
> 关联逻辑根：`dsh-token-dash`（`client.js` / `package.json` / `locale/` / `src/store.js` / `src/core.js` / `index.js`）<br>
> 关联资料：[`ui-design.md`](../../ui-design.md) §6、[`design.md`](../../design.md)、预览模板 `tools/preview/templates/sidebar-sub-footer.html`、v2 探索稿 `tools/preview/drafts/sidebar-sub-footer-v2.html` 与 `tools/preview/drafts/p3-settings-display.html`

## 〇、前置依赖 / 代码探查事实

- 位置：左侧栏底部、`Remote` 行上方固定块（`.sidebarCol` 有 `overflow: hidden`，只能 fixed）。槽位 `sidebar.footer.action` owner props `{ wide }`，宽 = `.footerActions` 行宽；侧栏 264 / 280 / 420 内容宽 248 / 264 / 404，56px 轨道不渲染。
- 数据：只读 `SummaryVM.providers[]`（`id` / `name` / `kind` / `windows[]` / `quotaError` / `usage` / `balance`）；`billingModes[id] === 'hide'` 已在 `buildSummary` 过滤。复用 `SubWindow` / `InlineRing` / `stateOf`（`SUB_CRITICAL = 90`）/ `subscriptionEmptyText` / `windowLabel` / `Segmented` / `Toggle` / `openBoardPage()` / `balanceText`，不新造基础控件。
- prefs 白名单三处：`DEFAULT_PREFS` / `loadPrefs` / `normalizePrefs`；新增 `showPill` / `showSidebarQuota`（默认 true，互斥兜底）与 `sidebarQuotaMode`（`all` / `subscription` / `api`）。`updatePrefsCache` 已改为显式 `let`。
- 文案真源：`client.js` 内置 `EN` + `locale/zh.json` / `locale/en.json` 同键三处；运行时只读 `client.js`，`locale.test.mjs` 校验三处一致。
- 实测：264 下 3 窗的 OpenCode Go ≈ 291px 放不下，2 窗者单行 → 「窗口组不拆、整组换行」；v2 紧凑化 + 三家缩写后三档全部单行（块高 193px）。
- 取数链（Issue #1 前）：P1 / P4 共享 summary（`sharedSummary` + `useSharedSummary`），但 P1 周期仍为 `min(open?10s:30s, refreshMs)` 且挂载 / active / 展开 / prefs 会立即取；P2 `Panel`、P3 `BoardPage` 各自 `usePolling(min(10s, refreshMs))` 并挂载即取；宿主探测按固定 5s 判定 → **Issue #1**；2026-12-19 已收敛为 `vmStore` 单一来源（§九 9.6）。
- 预览：定稿模板 `tools/preview/templates/sidebar-sub-footer.html`；v2 探索稿 `tools/preview/drafts/sidebar-sub-footer-v2.html`、`p3-settings-display.html`（已登记 `tools/preview/README.md`）。

## 一、需求

### 已实施需求（v1 / v2 / Issue #1 收敛；详细规格见 §2.4 / §3.x；Issue #1 已收口见 §九）

| 版本 | REQ | 结论 |
|---|---|---|
| v1 | REQ-01 / 02 | `sidebar.footer.action` 入口（id `token-dash-subscriptions`，order 20）；左侧栏底部 Remote 上方固定块，宽 = `.footerActions` 行宽，不改宿主布局、不遮挡其它入口 |
| v1 | REQ-03 / 04 / 05 | 每 provider 一行，短名（去末尾 Coding）+ 同名窗口；复用 `SubWindow` / `InlineRing` / `stateOf`；窗口组不拆、整组换行，不截断、无 `+N` |
| v1 | REQ-08 / 09 | 只读 `SummaryVM`；不新增接口 / 字段；宿主 token；块级 aria-label；文案三处同键 |
| v1 | ~~REQ-06 / 07~~ | 已推翻：纯展示、失败不渲染 → v2 改为可点击触发器 + 显示控制浮层，入口判定 `wide → showSidebarQuota → 过滤后行数` |
| v2 | REQ-11 / 12 / 13 | 新增 prefs `showPill` / `showSidebarQuota`（默认 true，互斥归一）；P3「显示」行三开关；保存后立即重新渲染 |
| v2 | REQ-14 / 17 | P4 块为触发器，打开显示控制浮层（内容分段 / 两开关 / 提示 / 全量看板）；外部点击与 `Escape` 关闭；P4 关闭后从 P3 恢复 |
| v2 | REQ-15 / 16 | API 行：短名 + 今日 + 余额（不画环）；无余额显示「—」、失败「查询失败」、账户余额关闭整段不渲染；块 `max-height: 45vh` + 内部滚动 |
| v2 | REQ-19 / 21 / 22 | 紧凑化（环 10/1.5、gap 2、名称↔窗口组 3、名称 64px 省略）；自适应换行兜底；三家缩写 OC / CC / OR（只改视觉，title 与 aria 仍全名） |
| v2 | REQ-20 | 浮层「内容」三选一，prefs `sidebarQuotaMode` ∈ `all` / `subscription` / `api`，过滤后行数为 0 不渲染；分段永不禁用 |
| v2 | REQ-18 | 预览晋升 `templates/`、`ui-design.md` §6.1 / v3.27 同步 |

风险与边界（仍在约束）：
- `position: fixed` 依赖测量（`ResizeObserver` + resize + scroll 重算，测量失败不渲染）；浮层底边 = 块顶 − 8px、宽 `min(236, 行宽)`、随块高重算；不占 / 不替换其它 footer occupant。
- 块不透明并接收指针（防点击穿透）；浮层打开时再点块 = 关闭；`wide=false` 时块与浮层都不渲染。
- 开关只控制是否渲染入口，不改数据口径 / 计价 / 接口 / VM 字段；不做 provider 勾选与 P3 卡片级开关（与 `billingModes[id] = 'hide'` 重叠）。

## 二、设计方案

### 2.1 结构（v1 已实现）

**现状**

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant S as DSH 侧栏外壳
  participant F as sidebar.footer.action
  participant TD as token-dash client
  participant H as token-dash host
  U->>S: 打开工作区
  S->>F: renderSlot('sidebar.footer.action', { wide })
  F-->>S: Remote / cordis / armory 现有条目
  TD->>H: GET /summary?active=…
  H-->>TD: SummaryVM（providers + windows）
  Note over TD: 只有 P1/P2/P3 消费 VM，侧栏底部没有订阅入口
```

```mermaid
flowchart TD
  A["sidebar.footer.action（root list）"] --> B["Remote / cordis / armory 现有 occupant"]
  B --> C["footerActions 横向 flex 行"]
  D["token-dash client 注册点"] --> E["composer.dock / main / sidebar.panellist"]
  E -.->|"无 footer.action"| C
  C --> F["侧栏底部没有订阅状态"]
```

**目标**

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant S as DSH 侧栏外壳
  participant TD as token-dash client
  participant H as token-dash host
  U->>S: 打开工作区
  S->>TD: renderSlot('sidebar.footer.action', { wide })
  TD->>H: GET /summary
  H-->>TD: SummaryVM.providers
  TD->>TD: filter(kind === 'subscription')
  TD->>TD: 用 display:contents 锚点取 [data-slot] 父级（.footerActions）的 rect，fixed 贴其上方 4px
  TD-->>S: 每 provider 一行（短名 + 其 1–3 个 P1 窗口）
  Note over S,TD: v1：纯展示；v2 起改为可点击触发器（见 2.4）
```

```mermaid
flowchart TD
 A["SubscriptionFooter 渲染（每次 /summary 到达）"] --> B{"wide 且 subscription providers 数量 > 0 ?"}
 B -->|"否"| X["返回 null：不占位"]
 B -->|"是"| C["fixed 贴 footer 行上方：宽 = 该行宽"]
 C --> D["按 VM 顺序，每个 provider 一行"]
 D --> E{"该家窗口组能否放进当前行剩余宽 ?"}
 E -->|"能"| F["名称 + 全部窗口同一行"]
 E -->|"不能"| G["窗口组整组换到下一行（不拆窗口、不截断）"]
```

读法：`wide` 与数据量决定是否渲染；位置由测量结果固定；每行内部只用 P1 的窗口节点，宽度不足时整组换行。v2 在入口处再插 `showSidebarQuota` 与 `sidebarQuotaMode` 两次判定（见 2.4），并把窗口节点换成紧凑规格（环 10/1.5）。

### 2.2 关键签名 / 字段

| 层 | 名称 | 备注 |
|---|---|---|
| 槽位 | `sidebar.footer.action` | root list；owner props `{ wide: boolean }`；`id: 'token-dash-subscriptions'`、`order: 20` |
| client | `SubscriptionFooter({ wide })` | 读共享 summary；`wide → showSidebarQuota → 过滤后行数` 判定；`display: contents` marker 找 `.footerActions` 取 rect 固定定位；`role=button` + `aria-label`（`subscriptionFooterLabel`） |
| client | `subscriptionProviders` / `subscriptionDisplayName` | 过滤 `kind === 'subscription'`，保持 VM 顺序；短名 = VM `name` 去末尾 `\s*coding$`（空回退原名） |
| client | `PROVIDER_SHORT` + `quotaDisplayName` | `{ 'opencode-go': 'OC', 'command-code': 'CC', 'openrouter': 'OR' }`，未命中回退短名；`title` / aria 仍用全名 |
| client | `SubscriptionFooterWindows` / `SubscriptionFooterApiRow` | 窗口组复用 `SubWindow`（环 10/1.5、gap 2、分隔符两侧 1px，整组不拆）；API 行 = 短名 + 今日 + 余额，不画环 |
| client | `DisplayControlPopover` / `quotaModeRows` | 标题 + 「内容」分段（`Segmented`）+ 两个 `Toggle` + 互斥提示 + 「全量看板」；按 `sidebarQuotaMode` 过滤，整类不渲染 |
| client | `vmStore`（Issue #1） | 模块级 `prefs` / `summary` / `usage` / `failures`；`putPrefs` 成功后 `storeApplyPrefs` 更新 prefs 并合成 summary 视图，入口立即重渲染 |
| 数据 | `SummaryVM` | 只读 `providers[]`（`kind` / `name` / `windows` / `quotaError` / `usage` / `currency` / `balance`）、`showPill` / `showSidebarQuota` / `sidebarQuotaMode`、`showBalance`；不改既有字段 |
| 偏好 | `prefs.showPill` / `showSidebarQuota` / `sidebarQuotaMode` | 前两个默认 `true`（皆 false 归一 `showPill = true`）；模式 `all` / `subscription` / `api`，非法回落 `all`；三处白名单（`DEFAULT_PREFS` / `loadPrefs` / `normalizePrefs`） |
| 配置 | `package.json#dsh.client.inject` | 含 `@deepseek-ai/dsh-client-ui-sidebar`；不改 `engines.dsh` / `dsh.bundle` |

### 2.3 关键陷阱

| 项 | 约束 |
|---|---|
| 位置与测量 | marker `display: contents` → `[data-slot="sidebar.footer.action"]` 父级 `.footerActions` 的 `getBoundingClientRect()`：`left = rect.left`、`width = rect.width`、`bottom = innerHeight - rect.top + 4`；`ResizeObserver` + resize + 捕获 scroll + rAF / 150ms 复测；取不到宽度不渲染。不依赖 Remote 或 occupant class |
| 宽度 | 块宽 = 行 rect 宽，不用 `100vw` / `width: 100%`；`wide=false`（56px 轨道）直接不渲染 |
| 换行 | 行 `flex-wrap: wrap`、`column-gap: 3` / `row-gap: 2`；窗口组 `flex: 0 0 auto; white-space: nowrap`（整组换行）；名称 `max-width: 64px` + 省略；不做固定两行 |
| 指针与裁剪 | 块不透明、接收指针（防穿透）；`.sidebarCol` 有 `overflow: hidden`，必须 fixed；浮层与块同级、底边 = 块顶 − 8px、宽 `min(236, 行宽)`、随块高复测 |
| 紧凑化边界 | 只改 P4 行：环 10/1.5、窗口内 gap 2、窗口组 gap 2、分隔符两侧 1px、名称↔窗口组 3；`SubWindow` / `InlineRing` 的 `gap` 可选默认 4；P1 的 14/2 不变 |
| 阈值 / 口径 | `stateOf(percent, SUB_CRITICAL)`（≥90 critical、≥80 warn）；订阅行显示已用 %、不显示重置时间；API 行只显示今日消耗与余额 |
| 空数据 | 无订阅 provider 返回 null；有 provider 但 0 窗用 `subscriptionEmptyText`（`不限量` / `套餐查询失败`），11px；不补占位窗 |
| 可访问性 | 块 `role=button` + `tabIndex=0` + `aria-expanded`；窗口环 `aria-hidden`；浮层开关 `role=switch`；外部 `mousedown` + `Escape` 关闭并回焦 |
| 互斥兜底 | UI 禁用「另一个已关」的开关；数据层 `normalizeDisplayToggles`（两者皆 false → `showPill = true`） |
| 轮询 | 统一为 `prefs.refreshMs`、单一 store、失败按三次阈值保留旧数据（Issue #1 已收口） |

### 2.4 v2 显示控制与 API 行（已实施）

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant P4 as P4 块（触发器）
  participant POP as 显示控制浮层
  participant H as token-dash host
  participant P1 as P1 Pill
  U->>P4: 点击 / Enter / Space
  P4->>POP: 打开（底边 = 块顶 − 8px，宽 min(236, 行宽)）
  U->>POP: 切换「输入框 Pill」开关
  POP->>H: PUT /prefs { showPill }
  H-->>POP: 200 + 归一后的 prefs
  POP->>P1: emitPrefs(prefs)
  P1->>H: GET /summary（Issue #1 起不再重取；store.prefs 直接重渲染）
  H-->>P1: showPill = false
  P1-->>U: Pill 整块不渲染
  U->>POP: 点「全量看板」
  POP->>P4: openBoardPage() → layout.selectPanel('token-dash')
```

```mermaid
flowchart TD
  A["SubscriptionFooter 渲染"] --> B{"wide 且 showSidebarQuota ?"}
  B -->|"否"| X["返回 null（不占位、无浮层入口）"]
  B -->|"是"| C{"按 sidebarQuotaMode 过滤后的行数 > 0 ?"}
  C -->|"否"| X
  C -->|"是"| D["订阅行（紧凑）+ API 行；max-height 45vh + 内部滚动"]
  D --> E{"用户点击块 ?"}
  E -->|"否"| D
  E -->|"是"| F{"浮层已开 ?"}
  F -->|"是"| G["关闭浮层"]
  F -->|"否"| H["打开浮层"]
  H --> I{"目标开关：另一个入口是否已关 ?"}
  I -->|"是"| J["禁用该开关 + 提示「至少保留一个」"]
  I -->|"否"| K["PUT /prefs"]
  K --> L{"保存成功 ?"}
  L -->|"是"| M["emitPrefs → P1 / P4 立即重渲染"]
  L -->|"否"| N["开关回滚 + 显示失败原因"]
```

读法：入口判定顺序是 `wide → showSidebarQuota → 按 sidebarQuotaMode 过滤后的行数`；浮层只负责模式 / 开关 / 跳转，不承载数据；开关的互斥在 UI 与数据两层各做一次。

| 项 | 规格 |
|---|---|
| 触发器 | 整块可点；hover 底色 `color-mix(in srgb, currentColor 6%, transparent)`；浮层打开时再点 = 关闭；**常驻滑杆图标已于 local.5 删除**，块左右内边距对称 `6px 9px 4px` |
| 浮层 | 标题「显示控制」；内容分段（选中段浅蓝：`accent 16%` 底 + accent 文字 + 600）；「输入框 Pill」/「侧栏额度块」开关；互斥提示「至少保留一个」（仅生效时显示）；整行按钮「全量看板」；宽 `min(236, 行宽)`、贴块上沿 8px、圆角 12 |
| API 行 | 全部 `kind === 'api'` provider，保持 VM 顺序；短名 + 「今日」+ 「余额」；`styles.pillLabel` 标签 + `styles.num` 金额；不画环；余额：`null`（账户余额开关关）整段不渲染，无余额 / 未配置 / 不支持显示「—」，`查询失败`（local.6 起） |
| 高度守卫 | 块 `max-height: 45vh` + `overflow-y: auto`；滚动条贴右缘，不影响 Remote / 设置 |
| P3 显示行 | 第 1 行只留「刷新间隔」；「显示」行 = 标签 + 三个「文字 + 开关」（输入框 Pill / 侧栏额度块 / 账户余额），窄宽换行；互斥禁用 + 提示 |
| 缩写与紧凑 | `PROVIDER_SHORT` 三家；环 10/1.5、gap 2、分隔符两侧 1px、名称↔窗口组 3、名称 64px 省略；字号 12 / 16；P1 保持 14/2 与 gap 4 |
| 内容模式 | `sidebarQuotaMode` ∈ `all` / `subscription` / `api`；过滤后行数为 0 不渲染；被过滤的一类整类不渲染；分段永不禁用 |
| 文案 | `client.js` 的 `EN` + `locale/zh.json` + `locale/en.json` 三处同键：`显示控制` / `输入框 Pill` / `侧栏额度块` / `至少保留一个` / `内容` / `仅订阅` / `仅 API`（新增）；`显示` / `设置` / `今日` / `余额` / `全量看板` 已补齐；`全部` / `订阅` / `查询失败` / `不限量` 复用 |

## 三、实现要点

### 3.0 改动总览（已实施）

| 版本 | CHG | 文件 · 落点 | 结果 |
|---|---|---|---|
| v1 | 01 / 02 | `client.js` · `subscriptionProviders` / `subscriptionDisplayName` / `SubscriptionFooterWindows` / `subscriptionFooterLabel` / `SubscriptionFooter` / `styles.subFoot*`；`apply` 注册 | 侧栏订阅块；只读 `SummaryVM`；`SubWindow` / `InlineRing` / `stateOf` / `subscriptionEmptyText`；注册 `sidebar.footer.action`（order 20）并上报 `slot event` |
| v1 | 03 / 04 | `package.json`（`dsh.client.inject`）；`client.js` EN + `locale/*.json` | 增 `@deepseek-ai/dsh-client-ui-sidebar`；文案 `订阅额度：{text}` 三处同键 |
| v1 | 05 / 06 | `tools/preview/templates/sidebar-sub-footer.html`（已登记 README）；`docs/ui-design.md` §6 / v3.26、`docs/design.md`、`docs/plan/AGENTS.md` | 预览模板 + 文档同步 |
| v1 | 07 / 08 | `test/unit/client-subfoot.test.mjs`（新增）、`scripts/e2e.mjs`；`CHANGELOG.md`、`README*`、`package.json` | 7 例单测 + e2e P4 段；本地包 `2.7.1-local.2` |
| v2 | 09 / 10 | `src/store.js` `DEFAULT_PREFS` / `loadPrefs`；`index.js` `normalizePrefs`；`src/core.js` `buildSummary`；store / core 单测 | 三键白名单、默认值、互斥兜底、模式回落、VM 透传 |
| v2 | 11 / 12 | `client.js` · `SettingsRows` / prefs 快照与订阅 / `Pill` / `SubscriptionFooter`；`scripts/e2e.mjs` | P3「显示」行三开关；P1 / P4 读开关；`putPrefs` 成功广播（Issue #1 将改为 store.prefs 直接重渲染） |
| v2 | 13 | `client.js` · `sharedSummary` / `useSharedSummary` / `loadSharedSummary` | P1 / P4 共用一次 `/summary`；仅 P1 建定时器，P4 订阅（Issue #1 将替换为统一 store） |
| v2 | 14 / 15 / 18 | `client.js` · `SubscriptionFooterApiRow` / `DisplayControlPopover` / `quotaModeRows` / 触发器 | API 行 + 高度守卫；浮层（内容分段 / 两开关 / 提示 / 全量看板）；按模式过滤 |
| v2 | 17 / 19 / 20 / 22 | `client.js` · `SubWindow` / `InlineRing` 可选 `gap`、`styles.subFoot*`、`PROVIDER_SHORT` / `quotaDisplayName` | 紧凑规格（10/1.5、gap 2、名称 3 / 64px）；三家缩写；图标内边距（local.5 已移除图标） |
| v2 | 16 | `test/unit/client-subfoot.test.mjs` / `scripts/e2e.mjs` / `docs/ui-design.md` / `docs/design.md` / `CHANGELOG.md` / `README*` / `package.json` | 断言改写与新增；文档 v3.27；本地包 `2.7.1-local.3` |
| 快修 | — | `client.js` `styles.subFootGroup` / `subFootEmpty` `marginLeft: auto`（local.4）；删 `subFootHint` 与图标、内边距对称 `6px 9px 4px`（local.5）；`SubscriptionFooterApiRow` 余额 `balance === null ? null : 渲染`（local.6） | 单测 / e2e 同步；本地包 `2.7.1-local.4`–`.6` |
| Issue #1 | — | `client.js` 模块级 `vmStore`（唯一 timer = `prefs.refreshMs`、失败计数、prefs 合成、`useSyncExternalStore`）+ P1 / P2 / P3 / P4 / SettingsRows 接入；`index.js` 探测节奏（`probeDelayUntil` / `probeDue` / `probeStartedAt`、到期同步 await、`/usage` 不探测、启动全量刷新 + `startup.refresh`）；`src/adapters.js` `force`；`locale/*.json` + EN「数据获取失败」；`test/unit/client-store.test.mjs`、`host-probe.test.mjs`、adapters / client 单测与 `scripts/e2e.mjs` 改写；`docs/design.md`、`docs/ui-design.md`、`README*` 同步 | 统一取数、启动全量刷新、打开入口零请求、连续 3 次失败才报错；本地包 `2.7.1-local.7` |

验证：v1 `npm test` 259（258 pass / 1 skip）；v2 `npm test` 273（272 pass / 1 skip / 0 fail）；Issue #1：`npm test` 291 全通过（290 pass / 1 skip，2.8.0 发布前复跑 291 pass / 0 fail）+ `npm run e2e` 全绿；桌面端 2.7.1-local.7 重启后日志无错误、`startup.refresh` 一次、之后每 60s `probe=refreshed`。Issue #1 随 **`2.8.0`** 正式发布（含 `2.7.1-local.1`–`.7`；npm latest 2.8.0，Release v2.8.0）。

### 3.1 施工阶段（已执行）

S0 预览评审（G2 / 紧凑规格 / 内容模式 / 三家缩写拍板）→ S1 数据面 → S2 P3 显示行 → S3a prefs 订阅 + 立即重取 → S3b 共享 summary → S4 API 行 + 紧凑化 + 缩写 → S5 触发器 + 浮层 → S6 测试 / 文档 / 本地包；每阶段 `npm test` 通过，UI 阶段加 `npm run e2e`。

## 四、不改动 / 边界

- `BND-01`：不改计价 / 凭据 / 采集；v2 只在 prefs 与 `SummaryVM` 新增 `showPill` / `showSidebarQuota` / `sidebarQuotaMode`，不改既有字段语义。
- `BND-02`：不改 P2 浮层、P3 卡片与明细行为；P1 的点击 / 展开 / 面板逻辑不变，只多「不渲染」分支。
- `BND-03`：不占 / 不替换其它 `sidebar.footer.action` occupant；不改宿主 `.footerActions` 样式；不新增 `shell.overlay`。
- `BND-04`（v1，已推翻）：原「不新增 prefs 键 / 无交互 / 无浮层」——v2 新增两键与浮层；仍不做 provider 勾选与特判。
- `BND-05`：UI 只读 `SummaryVM` 与 prefs，不读 profile / 凭据。
- `BND-06`：开关只控制入口是否渲染，不改数据口径。
- `BND-07`：不引入第二套设置入口——开关只有 P3「显示」行与 P4 浮层两处，写同一 prefs 键。
- `BND-08`：不做 P3 卡片级「在侧栏显示」（需新 prefs 映射 + 卡片头部改造，且与 `billingModes[id] = 'hide'` 语义重叠）；只做内容三选一。

## 五、验收要点

| 项 | 来源 | 验证方式 | 结果 |
|---|---|---|---|
| 槽位注册、位置在 Remote 上方且同宽、不挤压其它入口 | REQ-01 / REQ-02 / BND-03 | 单测 + e2e（264 / 280 / 420） | ✅ `slotMounts` 含 `sidebar.footer.action`；块底 ≤ footer 行顶；三档无重叠 |
| 全部订阅 provider 全列（每 provider 一行，1–3 窗） | REQ-01 / REQ-03 | e2e | ✅ 5 行（4 有窗 + 1 空窗）、9 个环；文本无 `Coding` |
| 复用 P1 窗口控件 / 阈值 / 字号 | REQ-04 | 单测 | ✅ 窗口节点走 `SubWindow`；单测断言无自绘 `ProgressRing` |
| 换行：264 / 280 / 420 三档五家订阅全单行、块高 193px、横向溢出 0；兜底时窗口组整组换行 | REQ-05 / REQ-19 / REQ-21 / REQ-22 | 预览实测（`window.__P4MEASURE__`）+ e2e | ✅ 预览三档全单行、溢出 0；e2e 宿主 264 下断言单行 + 溢出 0；注入长名 provider → 窗口组整组下移、组内 `top` 一致、无 `+`、`scrollWidth - clientWidth ≤ 1` |
| 三家缩写码命中、`title` / aria 仍全名 | REQ-22 | 单测 + e2e | ✅ 单测 8 例；e2e 断言 `title` / `aria-label` 仍为 VM 全名 |
| 中英文案 / 主题 token / locale 三处一致 | REQ-09 | `npm test` | ✅ `locale.test.mjs` 键集与占位符通过 |
| prefs 三键默认值 / 白名单 / 互斥兜底 / 模式回落 / VM 透传 | REQ-11 / REQ-12 / REQ-20 | `npm test`（store / core） | ✅ 新增 10 例；全量 273 例 0 fail |
| P3「显示」行三开关可保存、互斥禁用 + 提示、窄宽换行 | REQ-11 / REQ-12 | e2e + 预览 | ✅ 行计数、左对齐、禁用态与提示、恢复；数据层 `normalizeDisplayToggles` |
| 即时生效：保存后 ≤1s P1 / P4 变化；失败回滚 | REQ-13 | e2e | ✅ 关 P4 后 subfoot 立即为 0、浮层关 P1 后 pill 为 0；失败不广播 → 开关回滚 |
| P4 触发器：点击 / Enter / Space 打开；外部点击 / `Escape` / 再点关闭 | REQ-14 | e2e | ✅ 四条路径涵盖 |
| 浮层开关与 P3 写同一 prefs 键；「全量看板」跳 P3 | REQ-14 / BND-07 | e2e | ✅ 同一键；跳转到 P3 |
| API 行：今日 + 余额；无余额「—」；余额开关关闭整段不渲染 | REQ-15 | 单测 + e2e | ✅ e2e 三态；local.6 起失败显示「查询失败」 |
| 高度守卫：13 行时内部滚动且 Remote / 设置可点 | REQ-16 | e2e | ✅ `maxHeight: 45vh` + `overflowY: auto`；不撑破、无横向溢出 |
| 内容模式：仅订阅无 API 行、仅 API 无订阅行，切回全部恢复 | REQ-20 | 单测 + e2e | ✅ 单测过滤 + e2e 三态 |
| 浮层在 264 / 280 / 420 完整可见、不被裁剪 | RSK-05 | 预览 + e2e | ✅ 三档完整；e2e 断言定位与关闭 |
| P4 关闭后可从 P3 恢复 | REQ-17 | e2e | ✅ P3「显示」行开关恢复 |
| 现有 P1 / P2 / P3 回归 | BND-02 / BND-07 | `npm test` + `npm run e2e` | ✅ 273 例（272 pass / 1 skip / 0 fail）；e2e 全绿 |
| Issue #1：唯一刷新节奏 / 启动全量刷新 / 打开入口零请求 / 连续 3 次失败才报错 | Issue #1 §9.6 | `npm test` + `npm run e2e` + 桌面端日志 | ✅ 291 例 0 fail；e2e 断言启动 1×summary + 4×usage + 1×prefs、打开面板 / 看板 / 浮层、切 range、保存 prefs 不新增数据请求、连续 2 次保留旧数据 / 第 3 次显示「数据获取失败」、成功恢复、P3 手动刷新 1×summary + 4×usage、rescan 后刷新；2026-12-19 重启日志 `startup.refresh` 1 次、60s `refreshed`、无 error |

> v2 已按 `2.7.1-local.3` 打包并安装；`local.4`–`.6` 为快修；**Issue #1 已修复并随 `2.8.0` 正式发布**。

## 八、决策记录

| 日期 | 决策 | 结论 |
|---|---|---|
| 2026-12-18 | 入口与位置 | 左侧栏底部、Remote 行上方固定块；不改 `.footerActions` 横向排布，不占其它 occupant |
| 2026-12-18 | 展示与控件 | 每 provider 一行（短名 + 该家全部窗口，窗口组不拆、整组换行，无 `+N`）；复用 `SubWindow` / `InlineRing`，不新造控件 |
| 2026-12-18 | 交互（v1 → v2） | v1 纯展示已推翻：整块可点为触发器，浮层 = 内容分段 + 两开关 + 互斥提示 + 全量看板；不做 provider 勾选与第二个设置页 |
| 2026-12-18 | 显示开关 | prefs `showPill` / `showSidebarQuota` 默认 true，至少开一个（UI 禁用 + 数据兜底）；`账户余额` 迁入 P3「显示」行 |
| 2026-12-18 | API 行 | 全部按量 provider 的「今日 + 余额」，不画环；余额空显示「—」、失败「查询失败」、余额开关关不渲染 |
| 2026-12-18 | 同步与共享轮询 | `putPrefs` 成功 `emitPrefs` 立即重渲染；S3b 共享 summary（请求 2× → 1×/30s）作为独立一步（**Issue #1 已替换为统一 store**） |
| 2026-12-19 | 唯一刷新节奏（Issue #1） | 四入口只订阅模块级 `vmStore`，唯一 timer = `prefs.refreshMs`（链式 setTimeout，隐藏停表）；打开入口 / 切 range / 保存 prefs 不发数据请求；prefs 本地合成；失败按源连续 3 次才显示「数据获取失败」。否决各处 `usePolling` 与打开即取 |
| 2026-12-19 | 宿主探测节奏（Issue #1） | 到期阈值按 `prefs.refreshMs` 提前 10%、按探测开始时间判定；到期 `/summary` 同步 await force 探测；`/usage` 不触发探测；启动立即 force 全量刷新 + `startup.refresh`。否决固定 5s 门卫与后台探测 |
| 2026-12-18 | 订阅行紧凑化 | 环 14/2 → 10/1.5、窗口内 / 窗口组 gap 4 → 2、分隔符 0 → 1px、名称↔窗口组 6 → 3px、名称 64px 省略；字号不变；P1 保持 14/2 与 gap 4 |
| 2026-12-18 | 换行策略 | 自适应：`flex-wrap` 兜底，能单行就单行，放不下窗口组整组换行；否决「固定两行」 |
| 2026-12-18 | 可点击提示 | 先取 G2（右缘常驻滑杆图标，G1 仅 hover 底色否决）；**local.5 已删除常驻图标**，块内边距对称 |
| 2026-12-18 | 名称缩写 | 只缩写三家（`OpenCode Go` → OC、`Command Code` → CC、`OpenRouter` → OR）；否决全量换行与全量缩写表；`title` / aria 仍全名 |
| 2026-12-18 | 内容模式 | 浮层「内容」三选一，prefs `sidebarQuotaMode`；否决 P3 卡片级开关（与 `billingModes[id] = 'hide'` 重叠）；分段永不禁用 |
| 2026-12-18 | 名称对齐（local.4） | `subFootGroup` / `subFootEmpty` 加 `marginLeft: 'auto'`：名称靠左、内容靠右，换行后仍靠右 |
| 2026-12-18 | 余额显示（local.6） | P4 API 行按 `balance === null ? null : 渲染`：开关关闭整段不渲染，无余额「—」，查询失败「查询失败」 |

## 九、自测反馈台

- 已拍板（2026-12-18）：可点击提示取 G2；S3b 纳入本轮；订阅行紧凑化 + 自适应换行 + 行距/图标让位；浮层「内容」三选一（选中段用 P2 浅蓝），不做 P3 卡片级开关；只缩写三家（OC / CC / OR），不做全量缩写表。
- 已拍板（2026-12-19）：Issue #1 方案确认并实施（唯一节奏 `prefs.refreshMs`、启动全量刷新、VM 单一来源、失败保留上次数据且连续 3 次才报错；切 active 保留立即同步 summary）。

### Issue #1 [已修复] 2026-12-18 刷新节奏分散、打开入口各自取数，未按设置间隔与 VM 单一来源

> 关闭口径：用户确认生效并准备发布（2026-12-19）｜Token Dash 自查修复｜验证：2026-12-19 桌面端重启后日志（2.7.1-local.7：startup.refresh 一次、之后每 60s 一轮 probe=refreshed，无 error/route/store 失败）+ `npm test` 291 例 0 fail + `npm run e2e` 全绿｜TAPD 不适用

**根因**：刷新调度分散在 P1 / P2 / P3 三处（各自 `usePolling` + 挂载即取），P1 / P4 的共享 summary 只是一次请求去重而不是数据层，P3 仍自取；宿主探测固定按 5s 判定而不看 `refreshMs`，adapter 源 TTL 60s 让 30s 周期拿不到新数据；没有连续失败语义（P2 失败即清空）。

```text
【第 1 步】所有入口渲染，各自挂载：P1 Pill 恒在；P2 / P3 打开时才挂载
【第 2 步：★问题根源】三处自建定时器：P1（共享 summary，min(open?10s:30s, refreshMs)）、P2（usage，min(10s, refreshMs)）、P3（summary+usage，min(10s, refreshMs)）
【第 3 步】P1 / P2 / P3 在挂载、active、open、range、prefs 变更时另发立即请求 → 打开页面即刷新，周期被 10s/30s 截断
【第 4 步】宿主 /summary、/usage 各自按 5s 阈值触发探测，与 refreshMs 脱钩；源 TTL 60s 又压住 30s 周期
【对比】P3「刷新间隔」写 prefs.refreshMs 唯一枚举，但只有 P1 的 usePolling 消费了一部分，其余入口没有消费
【修复】客户端模块级 store 唯一 timer（refreshMs）+ 启动一次；宿主按 refreshMs 判定探测 + 启动全量刷新；失败计数在 store
```

```mermaid
sequenceDiagram
  autonumber
  participant S as DSH 启动
  participant H as token-dash host
  participant C as vmStore（client）
  participant U as P1 / P2 / P3 / P4
  S->>H: 插件就绪（webServer 可用）
  H->>H: refreshProviderCache（force，全量）+ startup.refresh 日志
  S->>C: client apply → vmStore.start()
  C->>H: GET /summary?active=…
  C->>H: GET /usage × 4（today / 7d / 30d / all）
  C->>H: GET /prefs
  H-->>C: VM / prefs
  C-->>U: 广播快照（P1–P4 只订阅）
  loop 每 prefs.refreshMs
    C->>H: GET /summary?active=…（宿主到期则 await 探测后构建）
    H-->>C: SummaryVM
    C->>H: GET /usage × 4（不触发探测，读宿主缓存）
    H-->>C: UsageVM
    C-->>U: 成功清零 / 失败 +1；<3 保留旧快照，≥3 数据区显示「数据获取失败」
  end
```

**处理**：客户端 `client.js` 以模块级 `vmStore` 替换 `sharedSummary` / `useSharedSummary` / `usePolling`（唯一 timer = `prefs.refreshMs`，链式 setTimeout 不重叠，隐藏停表，恢复可见未满周期不补拍；失败按源计数，连续 3 次才显示「数据获取失败」；prefs 保存后本地合成 summary 视图立即重渲染；active 变化保留一次选卡同步）；P1 / P2 / P3 / P4 / SettingsRows 只订阅 store，删除各自轮询与首帧取数；`index.js` 探测门卫改按 `refreshMs`（`probeDelayUntil` / `probeStartedAt`，提前 10%）、到期同步 await 探测、`/usage` 不触发探测、webServer 就绪后 force 全量刷新并记 `startup.refresh`；`src/adapters.js` 的 `readCachedSource` / `readProviders` / `readCustomBalances` 增加 `force`；文案「数据获取失败」三处同键；单测新增 `client-store` / `host-probe`，改写 client / adapters / e2e 断言。不动边界：Provider 边界 / 计价 / 凭据，VM 与三个接口响应结构、prefs 键与 `refreshMs` 枚举不变。
CL：未提交（git 仓，待随 2.8.0 提交后回填）

**遗留**：无（切 active 保留一次立即 summary 同步属已确认的保留行为；页面隐藏不刷新、不累计失败次数）

