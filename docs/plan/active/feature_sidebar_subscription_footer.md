# 侧栏底部订阅额度入口（P4）

> 状态：已发布（Issue #2 / #3 随 `2.8.1` 正式发布，tag `v2.8.1`；自动断言已通过，待用户目视复核）<br>
> 创建时间：2026-12-18<br>
> 更新时间：2026-12-19（压缩 v1 / v2 / Issue #1 已完成内容；Issue #2 / #3 修复并随 `2.8.1` 正式发布；本地包 `2.8.0-local.1` 打包并安装）<br>
> 关联逻辑根：`dsh-token-dash`（`client.js` / `package.json` / `locale/` / `src/store.js` / `src/core.js` / `index.js`）<br>
> 关联资料：[`ui-design.md`](../../ui-design.md) §6、[`design.md`](../../design.md)、预览模板 `tools/preview/templates/sidebar-sub-footer.html`、v2 探索稿 `tools/preview/drafts/sidebar-sub-footer-v2.html` 与 `tools/preview/drafts/p3-settings-display.html`

## 〇、前置依赖 / 代码探查事实

- 位置：左侧栏底部、`.footerActions` 行上方固定块（`.sidebarCol` 有 `overflow: hidden`，只能 fixed）；有 Remote 等底部入口时位于它们之上，未装时紧贴头像 / 设置行上方，不依赖 Remote。槽位 `sidebar.footer.action` owner props `{ wide }`，宽 = 该行宽；侧栏 264 / 280 / 420 内容宽 248 / 264 / 404，56px 轨道不渲染。
- 数据：只读 `SummaryVM.providers[]`（`id` / `name` / `kind` / `windows[]` / `quotaError` / `usage` / `balance`）与 prefs 合成视图；`billingModes[id] === 'hide'` 由 `buildSummary` 过滤。复用 `SubWindow` / `InlineRing` / `stateOf`（`SUB_CRITICAL = 90`）/ `subscriptionEmptyText` / `windowLabel` / `Segmented` / `Toggle` / `openBoardPage()` / `balanceText`，不新造基础控件。
- 偏好：`showPill` / `showSidebarQuota`（默认 true，皆 false 归一 `showPill = true`）/ `sidebarQuotaMode`（`all` / `subscription` / `api`，非法回落 `all`），白名单在 `DEFAULT_PREFS` / `loadPrefs` / `normalizePrefs` 三处。
- 文案：`client.js` 内置 `EN` + `locale/zh.json` / `locale/en.json` 三处同键，`locale.test.mjs` 校验；运行时只读 `client.js`。
- 实测：264 下 3 窗的 OpenCode Go ≈ 291px 放不下，2 窗者单行 → 窗口组不拆、整组换行；v2 紧凑化 + 三家缩写后三档全部单行（块高 193px）。
- 预览：定稿模板与 v2 探索稿见头部关联资料，入口登记在 `tools/preview/README.md`。

## 一、需求

 ### 已实施（v1 / v2 / Issue #1 / #2 / #3）

| 阶段 | REQ | 结论 |
|---|---|---|
| v1 | REQ-01 / 02 | `sidebar.footer.action` 入口（id `token-dash-subscriptions`，order 20）固定块：贴 `.footerActions` 行上方、宽 = 行宽，不改宿主布局、不遮挡其它入口 |
| v1 | REQ-03 / 04 / 05 | 每 provider 一行（短名 + 1–3 个窗口，复用 `SubWindow` / `InlineRing` / `stateOf`）；窗口组不拆、整组换行，无 `+N` |
| v1 | REQ-08 / 09 | 只读 `SummaryVM`；不新增接口 / 字段；宿主 token；块级 aria-label；文案三处同键 |
| v1 | ~~REQ-06 / 07~~ | 纯展示、失败不渲染已推翻：v2 改为可点击触发器 + 显示控制浮层，入口判定 `wide → showSidebarQuota → 过滤后行数` |
| v2 | REQ-11 / 12 / 13 | prefs `showPill` / `showSidebarQuota`；P3「显示」行三开关；保存后立即重渲染 |
| v2 | REQ-14 / 17 | P4 块为触发器，打开「显示控制」浮层（内容分段 / 两开关 / 提示 / 全量看板）；外部点击与 `Escape` 关闭；P4 关闭后从 P3 恢复 |
| v2 | REQ-15 / 16 | API 行：短名 + 今日 + 余额（不画环）；无余额「—」/ 查询失败「查询失败」/ 账户余额关闭整段不渲染；块 `max-height: 45vh` + 内部滚动 |
| v2 | REQ-19 / 21 / 22 | 紧凑化（环 10/1.5、gap 2、名称↔窗口组 3、名称 64px 省略）；自适应换行兜底；三家缩写 OC / CC / OR（只改视觉，title 与 aria 仍全名） |
| v2 | REQ-20 | 内容三选一，`sidebarQuotaMode` 过滤；过滤后行数为 0 不渲染；分段永不禁用 |
| v2 | REQ-18 | 预览晋升 `templates/`、`ui-design.md` §6.1 / v3.27 同步 |

> 仍在约束：`position: fixed` 依赖测量（`ResizeObserver` + resize + scroll 重算，测量失败不渲染）；浮层底边 = 块顶 − 8px、宽 `min(236, 行宽)`；浮层打开时再点块 = 关闭；`wide=false` 时块与浮层都不渲染；开关只控制入口是否渲染，不改数据口径 / 计价 / 接口 / VM 字段；不做 provider 勾选与 P3 卡片级开关（与 `billingModes[id] = 'hide'` 重叠）。

## 二、设计方案

### 2.1 结构

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant S as DSH 侧栏外壳
  participant TD as token-dash client（vmStore）
  participant H as token-dash host
  U->>S: 打开工作区
  S->>TD: renderSlot('sidebar.footer.action', { wide })
  TD->>H: GET /summary（store 唯一节奏；prefs 本地合成）
  H-->>TD: SummaryVM.providers
  TD->>TD: 过滤 kind + showSidebarQuota + sidebarQuotaMode
  TD->>TD: 用 display:contents 锚点取 .footerActions 的 rect，fixed 贴其上方 4px
  TD-->>S: 订阅行（紧凑）+ API 行；整块可点击 → 显示控制浮层
```

```mermaid
flowchart TD
  A["SubscriptionFooter（读 vmStore）"] --> B{"wide 且 showSidebarQuota ?"}
  B -->|"否"| X["返回 null：不占位"]
  B -->|"是"| C{"summary 连续失败 3 次 ?"}
  C -->|"是"| F["单行「数据获取失败」；无行时也渲染，仍可点开浮层"]
  C -->|"否"| D{"按 sidebarQuotaMode 过滤后行数 > 0 ?"}
  D -->|"否"| X
  D -->|"是"| G["固定块：宽 = 行宽；订阅行 + API 行；max-height 45vh + 内部滚动"]
  G --> H["每行：名称 + 窗口组 / 金额段；窗口组放不下时整组换行"]
```

读法：入口判定 `wide → showSidebarQuota → 过滤后行数`（失败态例外见 2.4）；位置由测量固定，行内只复用 P1 窗口节点（紧凑规格）；交互与浮层见 2.4。

### 2.2 关键签名 / 字段

| 层 | 名称 | 备注 |
|---|---|---|
| 槽位 | `sidebar.footer.action` | owner props `{ wide }`；`id: 'token-dash-subscriptions'`、`order: 20` |
| client | `SubscriptionFooter({ wide })` | 读 `vmStore`；入口判定 + `display: contents` marker 取 `.footerActions` rect；`role=button` + `aria-label`（`subscriptionFooterLabel`） |
| client | `subscriptionProviders` / `subscriptionDisplayName` | 过滤 `kind === 'subscription'`，保持 VM 顺序；短名 = `name` 去末尾 `\s*coding$`（空回退原名） |
| client | `PROVIDER_SHORT` + `quotaDisplayName` | `{ 'opencode-go': 'OC', 'command-code': 'CC', 'openrouter': 'OR' }`；未命中回退短名；`title` / aria 仍全名 |
| client | `SubscriptionFooterWindows` / `SubscriptionFooterApiRow` | 窗口组复用 `SubWindow`（环 10/1.5、gap 2、分隔符两侧 1px，整组不拆）；API 行 = 短名 + 今日 + 余额，不画环 |
 | client | `DisplayControlPopover` / `quotaModeRows` | 标题 + 内容分段（无「内容」文字标签，与开关行同宽）+ 两个 `Toggle` + 互斥提示 + 右对齐「全量看板」按钮；按 `sidebarQuotaMode` 过滤 |
| client | `vmStore` | 模块级 `prefs` / `summary` / `usage` / `failures`；`putPrefs` 成功后 `storeApplyPrefs` 更新 prefs 并合成 summary 视图，入口立即重渲染、不重取数据 |
| 数据 | `SummaryVM` | `providers[]`（`kind` / `name` / `windows` / `quotaError` / `usage` / `currency` / `balance`）、`showPill` / `showSidebarQuota` / `sidebarQuotaMode`、`showBalance`；不改既有字段 |
| 配置 | `package.json#dsh.client.inject` | 含 `@deepseek-ai/dsh-client-ui-sidebar`；不改 `engines.dsh` / `dsh.bundle` |

### 2.3 关键陷阱

| 项 | 约束 |
|---|---|
| 位置与测量 | `[data-slot="sidebar.footer.action"]` 父级 `.footerActions` 的 rect：`left = rect.left`、`width = rect.width`、`bottom = innerHeight - rect.top + 4`；`ResizeObserver` + resize + 捕获 scroll + rAF / 150ms 复测；取不到宽度不渲染；不依赖 Remote 或 occupant class |
| 宽度 | 块宽 = 行 rect 宽，不用 `100vw` / `width: 100%`；`wide=false`（56px 轨道）直接不渲染 |
| 换行 | 行 `flex-wrap: wrap`、`column-gap: 3` / `row-gap: 2`；窗口组 `flex: 0 0 auto; white-space: nowrap`（整组换行）；名称 `max-width: 64px` + 省略；不做固定两行 |
| 指针与裁剪 | 块不透明、接收指针（防穿透）；`.sidebarCol` 有 `overflow: hidden`，必须 fixed；浮层与块同级、底边 = 块顶 − 8px、宽 `min(236, 行宽)`、随块高复测 |
| 紧凑化边界 | 只改 P4 行：环 10/1.5、窗口内 gap 2、窗口组 gap 2、分隔符两侧 1px、名称↔窗口组 3；`SubWindow` / `InlineRing` 的 `gap` 可选默认 4；P1 的 14/2 不变 |
| 阈值 / 口径 | `stateOf(percent, SUB_CRITICAL)`（≥90 critical、≥80 warn）；订阅行显示已用 %、不显示重置时间；API 行只显示今日消耗与余额 |
| 空数据 | 无过滤后行数返回 null；有 provider 但 0 窗用 `subscriptionEmptyText`（`不限量` / `套餐查询失败`），11px；不补占位窗 |
| 可访问性 | 块 `role=button` + `tabIndex=0` + `aria-expanded`；窗口环 `aria-hidden`；浮层开关 `role=switch`；外部 `mousedown` + `Escape` 关闭 |
| 互斥兜底 | UI 禁用「另一个已关」的开关；数据层 `normalizeDisplayToggles`（两者皆 false → `showPill = true`） |
| 刷新 / 失败 | 统一 `prefs.refreshMs`、单一 store、按源连续失败 3 次才显示「数据获取失败」（Issue #1） |

### 2.4 显示控制浮层（v2；Issue #2 / #3 已实施）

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
  U->>POP: 切内容模式 / 开关
  POP->>H: PUT /prefs
  H-->>POP: 200 + 归一后的 prefs
  POP->>P1: storeApplyPrefs(prefs)（不重取数据）
  P1-->>U: 显示开关 / 内容模式立即生效
  U->>POP: 点「全量看板」
  POP->>P4: openBoardPage() → layout.selectPanel('token-dash')
```

```mermaid
flowchart TD
  A["SubscriptionFooter 渲染"] --> B{"wide 且 showSidebarQuota ?"}
  B -->|"否"| X["返回 null（不占位、无浮层入口）"]
  B -->|"是"| E{"summary 连续失败 3 次 ?"}
  E -->|"是"| F["单行「数据获取失败」，块仍可点"]
  E -->|"否"| C{"按 sidebarQuotaMode 过滤后的行数 > 0 ?"}
  C -->|"否"| X
  C -->|"是"| D["订阅行（紧凑）+ API 行；max-height 45vh + 内部滚动"]
  D --> G{"用户点击块 ?"}
  F --> G
  G -->|"否"| D
  G -->|"是"| H{"浮层已开 ?"}
  H -->|"是"| I["关闭浮层"]
  H -->|"否"| J["打开浮层"]
  J --> K{"目标开关：另一个入口是否已关 ?"}
  K -->|"是"| L["禁用该开关 + 提示「至少保留一个」"]
  K -->|"否"| M["PUT /prefs"]
  M --> N{"保存成功 ?"}
  N -->|"是"| O["storeApplyPrefs → P1 / P4 立即重渲染"]
  N -->|"否"| P["开关回滚 + 显示失败原因"]
```

读法：浮层只负责内容模式 / 开关 / 跳转，不承载数据；开关的互斥在 UI 与数据两层各做一次。Issue #2 改内容行的视觉对齐、Issue #3 改「全量看板」按钮规格，均不动本流程。

| 项 | 规格 |
|---|---|
| 触发器 | 整块可点；hover 底色 `color-mix(in srgb, currentColor 6%, transparent)`；浮层打开时再点 = 关闭；常驻滑杆图标已于 local.5 删除，块左右内边距对称 `6px 9px 4px` |
 | 浮层 | 标题「显示控制」；首行内容分段（全部 / 仅订阅 / 仅 API，无「内容」标签，左右外缘与下方开关行一致；选中段浅蓝：`accent 16%` 底 + accent 文字 + 600）；「输入框 Pill」/「侧栏额度块」开关；互斥提示「至少保留一个」（仅生效时显示）；底部 1px 分隔线 + 右对齐「全量看板」按钮（复用 P2 `styles.button`，高 22 / 圆角 6 / 无箭头）；宽 `min(236, 行宽)`、贴块上沿 8px、圆角 12 |
| API 行 | 全部 `kind === 'api'` provider，保持 VM 顺序；短名 + 「今日」+ 「余额」；`styles.pillLabel` 标签 + `styles.num` 金额；不画环；余额：`null`（账户余额开关关）整段不渲染，无余额 / 未配置 / 不支持显示「—」，查询失败显示「查询失败」（local.6 起） |
| 高度守卫 | 块 `max-height: 45vh` + `overflow-y: auto`；滚动条贴右缘，不影响底部入口 / 设置 |
| P3 显示行 | 第 1 行只留「刷新间隔」；「显示」行 = 标签 + 三个「文字 + 开关」（输入框 Pill / 侧栏额度块 / 账户余额），窄宽换行；互斥禁用 + 提示 |
| 缩写与紧凑 | `PROVIDER_SHORT` 三家；环 10/1.5、gap 2、分隔符两侧 1px、名称↔窗口组 3、名称 64px 省略；字号 12 / 16；P1 保持 14/2 与 gap 4 |
| 内容模式 | `sidebarQuotaMode` ∈ `all` / `subscription` / `api`；过滤后行数为 0 不渲染；被过滤的一类整类不渲染；分段永不禁用 |
| 文案 | `client.js` 的 `EN` + `locale/zh.json` + `locale/en.json` 三处同键：`显示控制` / `输入框 Pill` / `侧栏额度块` / `至少保留一个` / `内容` / `仅订阅` / `仅 API`；`显示` / `设置` / `今日` / `余额` / `全量看板` / `查询失败` / `不限量` 复用 |

## 三、实现要点

### 3.0 最终改动总览

| ID | 类型 | 文件 | 开发改动说明 |
|---|---|---|---|
| CHG-01 / 02 | 新增 | `client.js` · `subscriptionProviders` / `subscriptionDisplayName` / `SubscriptionFooterWindows` / `subscriptionFooterLabel` / `SubscriptionFooter` / `styles.subFoot*` / `apply` | 注册 `sidebar.footer.action`（order 20）并上报 slot event；只读 `SummaryVM`；`display: contents` 锚点 + fixed 贴行上方；复用窗口节点 |
| CHG-03 / 04 | 配置 / 文案 | `package.json`（`dsh.client.inject`）；`client.js` EN + `locale/*.json` | 增 `@deepseek-ai/dsh-client-ui-sidebar`；文案 `订阅额度：{text}` 三处同键 |
| CHG-05 / 06 | 文档 / 预览 | `tools/preview/templates/sidebar-sub-footer.html`；`docs/ui-design.md` §6 / v3.26、`docs/design.md`、`docs/plan/AGENTS.md` | 定稿预览与设计文档同步（当轮只到 v1 形态） |
| CHG-07 / 08 | 测试 / 发布 | `test/unit/client-subfoot.test.mjs`、`scripts/e2e.mjs`；`CHANGELOG.md`、`README*`、`package.json` | 7 例单测 + e2e P4 段；本地包 `2.7.1-local.2` |
| CHG-09 / 10 | 修改 | `src/store.js`（`DEFAULT_PREFS` / `loadPrefs`）；`index.js`（`normalizePrefs`）；`src/core.js`（`buildSummary`） | 三键白名单、默认值、互斥兜底、模式回落、VM 透传 |
| CHG-11 / 12 | 修改 | `client.js` · `SettingsRows` / `Pill` / `SubscriptionFooter`；`scripts/e2e.mjs` | P3「显示」行三开关；P1 / P4 读开关；保存后的重渲染路径后被 Issue #1 的 `vmStore` 接管 |
| CHG-13（已被 Issue #1 替代） | 修改 | `client.js` · `sharedSummary` / `useSharedSummary` / `loadSharedSummary` | v2 期间 P1 / P4 共享一次 `/summary`；Issue #1 起由 `vmStore` 取代，最终代码不再保留 |
| CHG-14 / 15 / 18 | 新增 | `client.js` · `SubscriptionFooterApiRow` / `DisplayControlPopover` / `quotaModeRows` / 触发器 | API 行 + 高度守卫；浮层（内容分段 / 两开关 / 提示 / 全量看板）；按模式过滤 |
| CHG-17 / 19 / 20 / 22 | 修改 | `client.js` · `SubWindow` / `InlineRing` 可选 `gap`、`styles.subFoot*`、`PROVIDER_SHORT` / `quotaDisplayName` | 紧凑规格；三家缩写；名称右对齐（local.4）；local.5 删除滑杆图标；local.6 余额按量行判定 |
| CHG-16 | 测试 / 文档 / 发布 | `test/unit/client-subfoot.test.mjs` / `scripts/e2e.mjs` / `docs/ui-design.md` / `docs/design.md` / `CHANGELOG.md` / `README*` / `package.json` | 断言改写与新增；文档 v3.27；本地包 `2.7.1-local.3`（快修 `.4`–`.6`） |
| Issue #1 · 数据与宿主 | 修改 | `client.js` 模块级 `vmStore` + P1 / P2 / P3 / P4 / SettingsRows；`index.js` 探测节奏；`src/adapters.js` `force`；`locale/*.json` + EN | 唯一 timer = `prefs.refreshMs`；启动全量刷新；打开入口 / 切 range / 保存 prefs 不再取数；prefs 本地合成；按源连续 3 次失败才报错；本地包 `2.7.1-local.7`，随 **2.8.0** 发布 |
| Issue #1 · 测试与文档 | 测试 / 文档 | `test/unit/client-store.test.mjs`、`host-probe.test.mjs`、adapters / client 单测与 `scripts/e2e.mjs` 改写；`docs/design.md`、`docs/ui-design.md`、`README*` | 291 例 0 fail；e2e 全绿；发布记录回写 |

验证：v1 `npm test` 259（258 pass / 1 skip）；v2 273（272 pass / 1 skip / 0 fail）；Issue #1 291 例 0 fail + `npm run e2e` 全绿；桌面端 `2.7.1-local.7` 重启日志无 error。Issue #1 随 **2.8.0** 发布（tag `v2.8.0`，commit `80bb8f5`）。Issue #2 / #3 曾通过 `npm test` 291 例（290 pass / 1 skip）与 `npm run e2e`；本地包 `2.8.0-local.1` 已安装到 desktop；本轮用户明确不重跑测试，随 `2.8.1` 正式发布（tag `v2.8.1`）。

## 四、不改动 / 边界

- `BND-01`：不改计价 / 凭据 / 采集；v2 只在 prefs 与 `SummaryVM` 新增 `showPill` / `showSidebarQuota` / `sidebarQuotaMode`，不改既有字段语义。
- `BND-02`：不改 P2 浮层、P3 卡片与明细行为；P1 的点击 / 展开 / 面板逻辑不变，只多「不渲染」分支。
- `BND-03`：不占 / 不替换其它 `sidebar.footer.action` occupant；不改宿主 `.footerActions` 样式；不新增 `shell.overlay`。
- `BND-04`（v1，已推翻）：原「不新增 prefs 键 / 无交互 / 无浮层」被 v2 取代；仍不做 provider 勾选与特判。
- `BND-05`：UI 只读 `SummaryVM` 与 prefs，不读 profile / 凭据。
- `BND-06`：开关只控制入口是否渲染，不改数据口径。
- `BND-07`：不引入第二套设置入口——开关只有 P3「显示」行与 P4 浮层两处，写同一 prefs 键。
- `BND-08`：不做 P3 卡片级「在侧栏显示」（与 `billingModes[id] = 'hide'` 语义重叠）；只做内容三选一。

## 五、验收要点

| 项 | 来源 | 验证方式 | 结果 |
|---|---|---|---|
| 槽位注册、位置在 `.footerActions` 行上方且同宽、不挤压其它入口（不依赖 Remote） | REQ-01 / 02 / BND-03 | 单测 + e2e（264 / 280 / 420） | ✅ `slotMounts` 含 `sidebar.footer.action`；块底 ≤ footer 行顶；三档无重叠 |
| 全部订阅 provider 全列（每 provider 一行，1–3 窗） | REQ-03 | e2e | ✅ 5 行（4 有窗 + 1 空窗）、9 个环；文本无 `Coding` |
| 复用 P1 窗口控件 / 阈值 / 字号 | REQ-04 | 单测 | ✅ 窗口节点走 `SubWindow`；无自绘 `ProgressRing` |
| 换行：三档全单行 + 兜底整组换行 | REQ-05 / 19 / 21 / 22 | 预览实测 + e2e | ✅ 预览三档单行、溢出 0；e2e 宿主 264 单行；注入长名 → 窗口组整组下移、`scrollWidth - clientWidth ≤ 1` |
| 三家缩写码命中、`title` / aria 仍全名 | REQ-22 | 单测 + e2e | ✅ 单测 8 例；e2e 断言 title / aria-label 为全名 |
| 中英文案 / 主题 token / locale 三处一致 | REQ-09 | `npm test` | ✅ `locale.test.mjs` 通过 |
| prefs 三键默认值 / 白名单 / 互斥兜底 / 模式回落 / VM 透传 | REQ-11 / 12 / 20 | `npm test` | ✅ 新增 10 例；273 例 0 fail |
| P3「显示」行三开关保存、互斥禁用 + 提示、窄宽换行 | REQ-11 / 12 | e2e + 预览 | ✅ 行计数、左对齐、禁用、提示、恢复；数据层 `normalizeDisplayToggles` |
| 即时生效：保存后 ≤1s P1 / P4 变化；失败回滚 | REQ-13 | e2e | ✅ 关 P4 后 subfoot 立即为 0；关 P1 后 pill 为 0；失败回滚 |
| 触发 / 关闭：点击 / Enter / Space；外部点击 / Escape / 再点 | REQ-14 | e2e | ✅ 四条路径涵盖 |
| 浮层开关与 P3 写同一 prefs 键；「全量看板」跳 P3 | REQ-14 / BND-07 | e2e | ✅ 同一键；跳转通过 |
| API 行三态；高度守卫 | REQ-15 / 16 | 单测 + e2e | ✅ 今日 + 余额 / 无余额「—」/ 查询失败「查询失败」/ 关闭不渲染；`maxHeight: 45vh` + `overflowY: auto`；13 行可滚 |
| 内容模式三态；浮层 264 / 280 / 420 完整可见 | REQ-20 / RSK-05 | 单测 + 预览 + e2e | ✅ 过滤后行数 0 不渲染；三档不裁剪 |
| P4 关闭后可从 P3 恢复；P1 / P2 / P3 回归 | REQ-17 / BND-02 | e2e + `npm test` | ✅ 恢复通过；273 例 0 fail；e2e 全绿 |
| Issue #1：唯一节奏 / 启动全量刷新 / 打开入口零请求 / 3 次失败才报错 | Issue #1 验收 | `npm test` + `npm run e2e` + 桌面端日志 | ✅ 291 例 0 fail；e2e 断言启动 1×summary + 4×usage + 1×prefs、打开入口不取数、第 3 次失败显示「数据获取失败」；重启日志 `startup.refresh` 1 次、60s `refreshed`、无 error |
 | Issue #2 / #3 | 见 §九 | `npm test` + `npm run e2e` | ✅ 291 例 0 fail；e2e 断言内容行外缘与开关行一致、按钮 22 / 圆角 6 / 右缘对齐并跳 P3 |

## 八、决策记录

| 日期 | 决策 | 结论 |
|---|---|---|
| 2026-12-18 | 入口与位置 | 左侧栏底部、`.footerActions` 行上方固定块（有 Remote 等入口时在其上方，未装时紧贴头像 / 设置行，不依赖 Remote）；不改 `.footerActions` 横向排布，不占其它 occupant |
| 2026-12-18 | 展示与控件 | 每 provider 一行（短名 + 该家全部窗口，窗口组不拆、整组换行，无 `+N`）；复用 `SubWindow` / `InlineRing`，不新造控件 |
| 2026-12-18 | 交互（v1 → v2） | v1 纯展示被推翻：整块可点为触发器，浮层 = 内容分段 + 两开关 + 互斥提示 + 全量看板；不做 provider 勾选与第二设置页 |
| 2026-12-18 | 显示开关 | prefs `showPill` / `showSidebarQuota` 默认 true，至少开一个（UI 禁用 + 数据兜底）；`账户余额` 迁入 P3「显示」行 |
| 2026-12-18 | API 行 | 全部按量 provider 的「今日 + 余额」，不画环；余额空显示「—」、失败「查询失败」、余额开关关不渲染 |
| 2026-12-18 | 名称缩写 | 只缩写三家（`OpenCode Go` → OC、`Command Code` → CC、`OpenRouter` → OR）；否决全量缩写表；`title` / aria 仍全名 |
| 2026-12-18 | 内容模式 | 浮层「内容」三选一，prefs `sidebarQuotaMode`；否决 P3 卡片级开关（与 `billingModes[id] = 'hide'` 重叠）；分段永不禁用 |
| 2026-12-18 | 订阅行紧凑化 / 换行 | 环 14/2 → 10/1.5、窗口内与窗口组 gap 4 → 2、分隔符两侧 0 → 1px、名称↔窗口组 6 → 3px、名称 64px 省略；自适应 `flex-wrap`，否决「固定两行」 |
| 2026-12-18 | 可点击提示 / 对齐 / 余额 | 先取 G2（右缘常驻滑杆图标，G1 仅 hover 底色否决），**local.5 已删除常驻图标**、块内边距对称；local.4 名称右对齐；local.6 API 行按 `balance === null ? null : 渲染` |
| 2026-12-19 | 唯一刷新节奏（Issue #1） | 四入口只订阅模块级 `vmStore`，唯一 timer = `prefs.refreshMs`（链式 setTimeout，隐藏停表）；打开入口 / 切 range / 保存 prefs 不发数据请求；prefs 本地合成；失败按源连续 3 次才显示「数据获取失败」。否决各处 `usePolling` 与打开即取 |
| 2026-12-19 | 宿主探测节奏（Issue #1） | 到期阈值按 `prefs.refreshMs` 提前 10%、按探测开始时间判定；到期 `/summary` 同步 await force 探测；`/usage` 不触发探测；启动立即 force 全量刷新 + `startup.refresh`。否决固定 5s 门卫与后台探测 |
 | 2026-12-19 | 浮层内容行 / 全量看板（Issue #2 / #3） | 用户提出并授权实施：删除「内容」标签、分段控件与开关行等宽对齐；「全量看板」采用方案 A（复用 P2 `styles.button`、右对齐、去箭头） |

## 九、自测反馈台

- 已拍板（2026-12-18）：可点击提示取 G2（local.5 已删图标）；订阅行紧凑化 + 自适应换行；浮层内容三选一（选中段用 P2 浅蓝），不做 P3 卡片级开关；只缩写三家（OC / CC / OR）。
 - 已拍板（2026-12-19）：Issue #1 方案确认并实施（唯一节奏 `prefs.refreshMs`、启动全量刷新、VM 单一来源、失败保留上次数据且连续 3 次才报错）。Issue #2 / #3 按方案 A 实施并通过验证，随 `2.8.1` 正式发布。

### Issue #1 [已修复] 2026-12-18 刷新节奏分散、打开入口各自取数，未按设置间隔与 VM 单一来源

> 关闭口径：用户确认生效并准备发布（2026-12-19）｜Token Dash 自查修复｜验证：2026-12-19 桌面端重启后日志（2.7.1-local.7：startup.refresh 一次、之后每 60s 一轮 probe=refreshed，无 error/route/store 失败）+ `npm test` 291 例 0 fail + `npm run e2e` 全绿｜TAPD 不适用

**根因**：刷新调度分散在 P1 / P2 / P3 三处（各自 `usePolling` + 挂载即取），P1 / P4 的共享 summary 只是一次请求去重而不是数据层，P3 仍自取；宿主探测固定按 5s 判定而不看 `refreshMs`，adapter 源 TTL 60s 又让 30s 周期拿不到新数据；没有连续失败语义（P2 失败即清空）。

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
CL：N/A（git 仓，commit 80bb8f5；随 2.8.0 发布）

**遗留**：无（切 active 保留一次立即 summary 同步属已确认的保留行为；页面隐藏不刷新、不累计失败次数）

### Issue #2 [待验证] 2026-12-19 P4 显示控制浮层：删除「内容」标签，分段控件与开关行等宽对齐

> 状态：已实施，待用户目视验证（2026-12-19）

**复现**

- 当前：P4「显示控制」浮层标题下第一项是「内容」标签 + 三段筛选器（全部 / 仅订阅 / 仅 API）；筛选器左右两侧比下方「输入框 Pill」「侧栏额度块」开关行的框各缩进一截，三行左右缘不对齐。
- 期望：删除「内容」这一行标签；筛选器的外框宽度 / 左右缘与下方每个开关行的框一致，三行纵向对齐。
- 影响：仅浮层视觉（不涉及过滤逻辑与 prefs）。

**定位**

```text
【第 1 步】DisplayControlPopover 自上而下：标题 → 内容行（标签 + Segmented）→ 输入框 Pill 开关行 → 侧栏额度块开关行 → 互斥提示（仅生效时）→ 分隔线 → 全量看板
【第 2 步：★问题根源】内容行复用 subFootPopRow（padding: 0 8px、min-height: 34）但改成竖排 + padding '2px 8px 4px'；Segmented 作为其内部 flex:1 子项，可视外框被再缩进 8px，而开关行的框是行本身（背景 + 圆角 8，宽到行外缘）
【第 3 步】结果：筛选器比开关行左右各窄 8px；11px「内容」标签又是冗余提示（三段选项已自解释）
【修复】删掉标签节点；内容行改成与开关行同宽同高的容器（去掉额外水平内缩，Segmented 直接占满内容宽），保留 radiogroup 的 aria-label「内容」
```

**结论**

- 根因：`client.js` · `DisplayControlPopover` 的内容组外层 `subFootPopRow` 水平内边距与分段控件的边框叠加，产生 8px 缩进；标签节点多余。
- 已实施：内容分段成为浮层第一行，其容器水平外缘与 `.subFootPopRow` 完全一致；筛选器自身高 24，外层行高 34 居中；三段选项文案、`flex: 1` 宽度分配与选中态样式不变。

**修复实施**

- `client.js` · `DisplayControlPopover`：删除内容标签节点；内容行改用 `styles.subFootPopContent`（无水平内边距），保留 `aria-label`「内容」。
- `client.js` · `styles.subFootPopContent`：`minHeight: 34` + `padding: 0`，使分段控件左右缘与 `.subFootPopRow` 一致。
- 测试：`test/unit/client-subfoot.test.mjs` 增标签移除 / 样式 / aria-label 断言；`scripts/e2e.mjs` 增筛选器与开关行左右缘一致断言（容差 1px）。

**不改的位置与理由**

- 过滤逻辑 / `sidebarQuotaMode` / 数据层：纯视觉调整，不动。
- 分段永不禁用、选中段浅蓝、选项顺序：本次不涉及。
- P2 / P3：无关系。

**验收**（自动断言通过，待用户目视）

- `npm test` 291 例 0 fail；`npm run e2e` 通过：首行筛选器与开关行左右外缘一致（容差 1px）。
- 264 / 280 / 420 侧栏宽度下目视复核（待用户）。
- 分段仍可切「仅订阅 / 仅 API / 全部」，块内行数随之变化；aria-label「内容」仍可被读屏识别。
- 窄宽（浮层宽 236）不横向溢出、不折行。

### Issue #3 [待验证] 2026-12-19 P4「全量看板」与 P2 全量看板按钮尽量一致

> 状态：已实施，待用户目视验证（2026-12-19）

**复现**

- 当前 P2：底部 footer 左侧「更新于 HH:mm」，右侧「全量看板」是蓝色小按钮（`styles.button` 规格：高 22、圆角 6、`accent 16%` 底 + `accent 32%` 描边 + accent 文字，11px，无图标）。
- 当前 P4：浮层底部整行是透明链接（`styles.subFootPopLink`：高 32、无边框 / 无底色），左侧文字「全量看板」+ 右侧 12px 箭头图标，上方 1px 分隔线。
- 期望：P4 的「全量看板」与 P2 的全量看板看起来尽量一致，不出现两套按钮语言。

**现状证据**

- `client.js` · `Panel` 底部：`<button style={styles.button}>全量看板</button>`，与「更新于」同一行两端对齐。
- `client.js` · `DisplayControlPopover` 底部：`styles.subFootPopLink` + `Icon arrow`；浮层本身不含 `updatedAt` 数据（`BND`：浮层只做开关 / 跳转）。

**方案备选与建议**

- 方案 A（推荐）：复用 P2 的 `styles.button`（同高 22 / 圆角 6 / 蓝底蓝框 / 11px），浮层底部保留 1px 分隔线，按钮独占一行并**右对齐**（右缘与开关行外缘对齐），去掉箭头图标；不新增「更新于」。改动最小、视觉与 P2 同源；保留 236 宽浮层底部留白，但可作为次级动作安静收尾。
- 方案 B：同上配色，但按钮 `width: 100%` 满宽。实现也简单，但 P2 按钮不是满宽；在 236 宽浮层里会显得像主操作按钮，与 P2 不一致。
- 方案 C：完全复制 P2 footer（左「更新于 HH:mm」+ 右按钮）。视觉最像，但浮层没有 `updatedAt`，需要新增 props；违背「浮层不承载数据」的边界，且多一行信息与 P4 纯控制定位冲突。
- 建议：**方案 A**。若之后想让底部更饱满，再考虑 A + 右侧对齐并将按钮放到分隔线行右侧，默认不采用 B / C。

**修复实施**

- `client.js` · `DisplayControlPopover`：底部删除 `styles.subFootPopLink` 与箭头，改为分隔线 + `styles.subFootPopFooter` 右对齐行 + `styles.button` 按钮；保留 `data-testid="token-dash-subfoot-open-board"` 与 `onClick: () => onOpenBoard?.()`。
- `client.js` · 样式：删除 `subFootPopLink`，新增 `subFootPopFooter`（右对齐、`minHeight: 22`）。
- 测试：`scripts/e2e.mjs` 断言按钮高度 22、圆角 6、右缘与开关行一致、跳 P3 不变；`test/unit/client-subfoot.test.mjs` 增按钮复用 `styles.button` / 无箭头 / 无 `subFootPopLink` 断言。

**不改的位置与理由**

- `openBoardPage` / `onOpenBoard` 跳转：不改，只换皮。
- P2 footer：不反向改动。
- 入口判定、prefs、数据层：不涉及。

**验收**（自动断言通过，待用户目视）

- `npm test` 291 例 0 fail；`npm run e2e` 通过：按钮高 22、圆角 6、右缘与开关行一致、跳 P3 通过；计算字号与 P2 同源的 12px。
- 264 / 280 / 420 侧栏宽度下目视复核（待用户）。
- 点击仍跳转 P3「Token 看板」；`Escape` / 外部点击关闭逻辑不变。
- 264 / 280 / 420 三档下浮层完整可见、无横向溢出。
