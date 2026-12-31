# Changelog / 更新日志

本文件记录每个版本的**新增**与**修改**，中英双语。每条先写主题，冒号后写变化与结果；格式参考 [Keep a Changelog](https://keepachangelog.com/)。

This file records the **new features** and **changes** of each release in Chinese and English. Each entry leads with its topic, then the change and its result; format follows [Keep a Changelog](https://keepachangelog.com/).

## [2.9.1] - 2026-12-31

### 中文

#### 修改

- 已删除的自定义供应商：从 DSH 配置中删除自定义供应商后，看板和侧栏额度块不再显示它的今日消耗、模型明细和余额行；本地历史用量仍保留，重新配置同名路由后恢复显示。
- OpenCode 双订阅启动显示：重启 DSH 后两个 OpenCode 订阅不再等待约 42 秒才出现；首轮探测等宿主服务就绪后再开始，探测失败时已配置的订阅仍显示占位行与查询失败，不会整行消失。
- 订阅重查：连续多次点击「重新检测订阅配额」合并为一轮请求，不再重复探测。

### English

#### Changes

- Deleted custom providers: after a custom provider is removed from DSH configuration, the dashboard and sidebar quota block no longer show its today spend, model rows or balance row; local history is kept and returns if the same route is configured again.
- OpenCode dual-subscription startup: after a DSH restart the two OpenCode subscriptions no longer wait about 42 seconds to appear; the first probe now starts once host services are ready, and a configured subscription keeps a visible placeholder with a query-failure state instead of disappearing when a probe fails.
- Subscription refresh: repeated clicks on "Recheck subscription quota" merge into one round instead of repeating probes.

## [2.9.0] - 2026-12-26

### 中文

#### 新增

- 同厂商多订阅账号：在 DSH Models 中为同一订阅商新增并启用路由，设置命中支持主机的 `baseURL` 和独立 `apiKeyEnv` / Key；有效配额返回后，每条路由分别显示窗口与预算。

#### 修改

- 订阅额度失败处理：派生账号无有效额度窗口时不生成订阅卡，也不改走 Sub2API 余额；曾成功的窗口在同进程重查失败时保留并标记为过期。
- 桌面安装说明：改为从 DSH「插件」页添加，适配 Desktop 应用独占管理的 profile。

### English

#### Added

- Multiple subscription accounts: add and enable another DSH Models route for a supported subscription family, set a matching `baseURL` and its own `apiKeyEnv` / key, and each route appears separately after returning valid quota windows.

#### Changes

- Subscription quota failures: a derived account without valid quota windows does not create a subscription card or fall back to a Sub2API balance; a previously successful window remains available as stale data after a failed recheck in the same process.
- Desktop installation: use DSH's **Plugins** page to add the package, matching the app-managed desktop profile.

## [2.8.2] - 2026-12-21

### 中文

#### 修改

- 远程入口访问：通过 DSH 远程入口（tailnet 域名 / 反向代理 / PWA）打开看板时，已通过宿主登录的请求不再被误判为 403，输入框 Pill、浮层、看板与侧栏额度块恢复正常取数；本机访问与旧版宿主行为不变。

### English

#### Changes

- Remote entry access: requests already authenticated by the host through DSH's remote entry (tailnet hostname / reverse proxy / PWA) are no longer rejected with 403, so the composer Pill, panel, dashboard and sidebar quota block load data again; local access and older hosts keep their previous behavior.

## [2.8.1] - 2026-12-19

### 中文

#### 修改

- 侧栏订阅块「显示控制」浮层：去掉「内容」文字标签，内容筛选（全部 / 仅订阅 / 仅 API）与下方开关行同宽对齐；「全量看板」改为与主面板一致的蓝色小按钮，右对齐、去掉箭头。
- README 支持速览：新增「订阅与 API 支持」两张表，在「页面预览」前快速列出能抓取订阅窗口的 5 家供应商，以及余额 / 用量抓取的 API 供应商。
- 文档与截图：README 四个入口说明、设计文档、预览稿与中英文截图对齐当前界面。

### English

#### Changes

- Sidebar subscription block "Display controls" popover: removed the visible "Content" label, and aligned the content filter (All / Subscriptions only / API only) to the same width as the switch rows below; the "Full dashboard" link is now the same compact blue button as in the main panel, right-aligned and without the arrow.
- README support overview: two new tables under "Subscription & API support (at a glance)" before the preview section list the five providers with subscription windows and the API providers with balance / usage fetches.
- Docs and screenshots: README entry descriptions, design docs, previews and zh/en screenshots updated to the current UI.

## [2.8.0] - 2026-12-19

### 中文

#### 新增

- 侧栏订阅额度块（P4）：左侧栏底部、Remote 行上方新增常驻块，每家订阅供应商一行显示短名与 1–3 个订阅窗口的环和已用 %，按量供应商行显示今日消耗与余额。点一下会在上方弹出「显示控制」浮层，可切换显示内容（全部 / 仅订阅 / 仅 API）、开关输入框 Pill 与侧栏额度块，或跳到「Token 看板」整页；侧栏收起或两块都关闭时不显示。多 agent 用不同模型跑子代理时，常驻侧栏能边跑边快速观察各家额度变化。
- 「显示」设置行：看板底部设置新增一行，集中输入框 Pill、侧栏额度块、账户余额三个开关；Pill 与侧栏额度块至少保留一个，一个关闭时另一个置灰并提示「至少保留一个」。
- 按量供应商行：侧栏额度块新增按量供应商行，显示今日消耗与账户余额；没有余额显示「余额 —」，查询失败显示「余额 查询失败」，关闭「账户余额」开关时整段不显示。

#### 修改

- 统一取数与刷新节奏：输入框 Pill、浮层、看板、侧栏额度块共享同一份数据，自动更新只按看板「刷新间隔」（30 秒 / 1 分钟 / 5 分钟）；打开面板 / 看板 / 浮层、切换时间范围、保存设置不再额外请求数据；保存显示开关、内容模式、预算后四处立即生效，切换当前供应商仍立即更新当前卡。
- 启动刷新与失败保护：DSH 启动后立即全量刷新一次供应商探测，之后也按刷新间隔到期探测（修复固定 5 秒判定导致 30 秒设置也拿不到新数据的问题）；刷新失败时保留上次数据，同一数据源连续 3 次失败才显示「数据获取失败」与重试，成功一次即恢复；浮层不再「失败即清空」。
- GLM Coding 订阅配额：支持 v3 `CREDIT_LIMIT` 额度桶，按 `unit` / `number` 识别 5 小时与周窗口，credit 字段算已用比例，`percentage` 兜底；数组乱序不再串位。
- Command Code 订阅配额：Credits 改为 USD；5 小时 / 周窗口支持 `{ used, cap, resetAt }`（含位于 `credits` 内的源），账户余额合并 monthly / purchased / free 三池。
- OpenRouter 用量与余额：新增 `/api/v1/key` 读取 Key 级用量与消费上限；可选 `OPENROUTER_MANAGEMENT_API_KEY` 用于 `/api/v1/credits`；普通 Key 的 403 只隐藏余额，不影响 Key 明细，透支余额保留为负数。
- 侧栏额度块排版：订阅行更紧凑（环 10 / 1.5、间距收紧），过长名称的三家缩写为 OC / CC / OR（悬停与读屏仍用全名）；内容过多时块内滚动；每行名称靠左、额度靠右；右侧常驻滑杆图标已删除。

### English

#### Added

- Sidebar subscription quota block (P4): a new always-visible block at the bottom of the left sidebar above the Remote row. Each subscription provider gets one line with its short name and its 1–3 subscription windows (ring + used %), and API providers get a line with today's spend and balance. Clicking it opens a "Display controls" popover above the block to switch the content (All / Subscriptions only / API only), toggle the composer Pill and the sidebar quota block, or jump to the full "Token dashboard"; hidden when the sidebar is collapsed or both entries are off. Because it stays in the sidebar, you can watch each provider's quota change while multiple agents run subagents on different models.
- Display settings row: a new row in the dashboard settings groups three toggles — composer Pill, sidebar quota block and account balance. The Pill and the sidebar quota block keep at least one enabled: when one is off, the other's toggle is disabled with an "At least one" hint.
- API provider rows: the sidebar block now lists API providers with today's spend and account balance; when no balance is available it shows "Balance —", a failed query shows "Balance Query failed", and turning "Account balance" off hides the column entirely.

#### Changes

- Unified data fetching and refresh cadence: the composer Pill, panel, dashboard and sidebar quota block share one data source, and automatic updates follow only the dashboard "refresh interval" (30 seconds / 1 minute / 5 minutes); opening the panel / dashboard / popover, switching the time range, or saving settings no longer requests extra data. Saving display switches, content mode or budgets takes effect immediately in all four entries; switching the current provider still updates the current card immediately.
- Startup refresh and failure protection: DSH triggers one full provider refresh on startup and then probes on the refresh interval (fixing the fixed 5-second gate that prevented even a 30-second setting from receiving new data). A failed refresh keeps the last data; only after three consecutive failures for the same data source does it show "Failed to fetch data" with a retry, and one success restores it. The panel no longer clears its table on failure.
- GLM Coding subscription quota: accepts v3 `CREDIT_LIMIT` buckets, classifies 5-hour / weekly windows by `unit` / `number`, and derives used percent from the credit fields with a `percentage` fallback; reordered buckets no longer swap windows.
- Command Code subscription quota: Credits are now USD; 5-hour / weekly windows accept `{ used, cap, resetAt }` (including sources nested under `credits`), and the account balance sums the monthly, purchased and free pools.
- OpenRouter usage and balance: `/api/v1/key` now provides key-level usage and its spend cap; optional `OPENROUTER_MANAGEMENT_API_KEY` is used for `/api/v1/credits`; a regular key's 403 hides only the balance, key details remain, and overdrawn balances stay negative.
- Sidebar block layout: subscription rows are more compact (rings 10 / 1.5, tighter spacing), the three longest names are shortened to OC / CC / OR (full names on hover and for screen readers); the block scrolls internally when it has too many rows; names align left and quota values right; the always-on sliders icon on the right edge is removed.

## [2.7.1] - 2026-12-15

### 中文

#### 修改

- 第三方 API 余额：通过 `llm-pi-ai` 的 `providers` 字典或 `llm-pi-ai/provider` 独立配置的第三方 API，现在都支持显示 Sub2API 余额。

### English

#### Changes

- Third-party API balances: third-party APIs configured through the `llm-pi-ai` `providers` dictionary or a standalone `llm-pi-ai/provider` entry now show their Sub2API balance.

## [2.7.0] - 2026-12-14

### 中文

#### 新增

- DSH 自定义 API 余额：自动读取 Sub2API `GET /v1/usage` 的 USD 余额并显示在现有 API 卡上，不需要在 token-dash 重复填写 URL / Key；非 Sub2API、非 USD 或失效时静默不显示，本地用量与费用估算不变。

#### 修改

- 余额币种显示：金额按 `balance.currency` 显示；CNY 计价的 provider 卡上 USD 余额显示 `$` 而不是 `¥`；P1 / P2 / P3 布局不变。

### English

#### Added

- Custom DSH API balance: automatically reads the USD balance from Sub2API `GET /v1/usage` and shows it on the existing API card, with no extra URL / key entry in token-dash; non-Sub2API, non-USD or invalid keys stay silent, and local usage / cost estimates are unchanged.

#### Changes

- Balance currency display: amounts use `balance.currency`, so a USD balance on a CNY-priced provider card shows `$` instead of `¥`; P1 / P2 / P3 layouts are unchanged.

## [2.6.2] - 2026-12-08

### 中文

#### 新增

- 插件图标：在 DSH「已安装插件」列表中显示自己的图标（与 README 头图同一张），不再与其他插件共用默认图标。

#### 修改

- GLM 订阅归卡：按 DSH 内置 `zai` 供应商 id 配置后，用量归入 GLM 订阅卡；看板不再多出一张按 API 计费的 GLM 卡，输入框旁的胶囊显示 5 小时 / 周订阅窗口而不是预算环，GLM 的 Tokens 只计订阅用量、不再折算成费用。

### English

#### Added

- Plugin icon: shows its own icon (the same image as the README header) in DSH's "Installed plugins" list instead of sharing the default icon.

#### Changes

- GLM subscription routing: when GLM is configured under DSH's built-in `zai` provider id, usage lands on the GLM subscription card; the dashboard no longer shows an extra API-billed GLM card, the composer Pill shows the 5-hour / weekly subscription windows instead of the budget ring, and GLM tokens count as subscription usage without being converted to cost.

## [2.6.1] - 2026-12-06

### 中文

#### 新增

- 价目表离线可用：成功拉取过的社区价目表与美元价目表会保存在本地，下次启动即使没有网络也继续用上一次成功的价格估算，不会一夜之间全变成「未定价」；只有全新安装且首次启动就断网时才退回内置目录。设置区「价格表」行会标明当前用的是哪一份：正常联网时不显示额外标注，离线时显示「离线缓存」与拉取时间，退回内置目录时显示「内置目录」。

#### 修改

- 订阅估算币种：美元结算的订阅（OpenCode Go，以及 GLM / Kimi 的海外区）在缺少同币种价目时，明细费用列显示「未定价」，四格总费用与趋势的美元柱不再把人民币数值当成美元汇总，订阅卡不再显示「本月估算」；配置了美元单价（`priceOverrides`）或命中美元价目时照旧显示美元估算。
- 混合计价：人民币结算的供应商在社区价目表查不到某模型时，可以直接用美元价目表定价，OpenCode Go / MiniMax 这类美元结算的订阅因此能正常显示美元估算，而不是一直「未定价」；同一张卡、同一行明细的金额与币种保持一致，不再出现「人民币金额配 $ 符号」的混合读数。

### English

#### Added

- Offline catalogs: the community and USD price tables are cached locally after a successful fetch, so the next start-up keeps estimating with the last good copy even without a network, instead of turning everything into "Unpriced"; only a brand-new install whose very first start is offline falls back to the built-in catalog. The "Price table" row in Settings says which copy is in use: nothing extra when online, "Offline cache" plus the fetch time when offline, and "Built-in catalog" when it fell back.

#### Changes

- Subscription estimate currency: dollar-billed subscriptions (OpenCode Go, plus GLM / Kimi in the global region) show "Unpriced" in the detail cost column when no same-currency price exists; the total-cost tile and USD trend bars no longer sum CNY numbers as USD, and subscription cards no longer show "Est. this month". A USD price (catalog hit or `priceOverrides`) still produces USD estimates.
- Mixed pricing: a CNY-billed provider with no community entry can be priced from the USD table, so dollar-billed subscriptions such as OpenCode Go / MiniMax show dollar estimates instead of staying "Unpriced"; amounts and currencies now agree within the same card and row, with no more CNY amount under a "$" sign.

## [2.6.0] - 2026-12-05

### 中文

#### 新增

- MiniMax 订阅配额（Token Plan / M Plan）：订阅卡显示 5 小时与周窗口；只填 Key 即可自动识别国内站 / 国际站并使用对应币种，没有可计窗口的存量套餐显示「不限量」。国内与国际两个 Key 都配置时，卡顶区域控件可切换显示哪个区域，只有一把 Key 时另一区置灰；按量 Key（`sk-api-` 开头）自动查询账户余额。供应商从 8 家增加到 9 家，订阅账号用量按订阅口径记账、不计入 API 费用。
- 供应商区域切换（GLM / Kimi / Qwen）：卡片顶部新增「中国 / 海外」两段切换，默认区由 Key 名决定（`ZAI_CODING_CN_API_KEY` → 中国、`ZAI_API_KEY` → 海外、`DASHSCOPE_INTL_API_KEY` → 海外），选择写入本地设置、重启保持、切换后立即重查。GLM 支持按宿主 `zai-coding-cn` 槽位保存的 `ZAI_CODING_CN_API_KEY`（此前该名字的 Key 不会被识别）；Qwen 首次显示区域切换，按量卡与订阅卡共用同一个控件，没有区域能力的卡片不出现。

#### 修改

- 区域决定币种口径：切换区域后，预算、已用、明细与四格合计只统计当前区域币种的行；另一币种的历史行仍在本地账本里，切回即恢复显示。看板卡片右上角不再重复标注「[ 订阅 ]」「[ API 用量 ]」。
- GLM 域名与错误分类：国内主域改为 `open.bigmodel.cn`，`bigmodel.cn` 作为同区备域；查询失败不再笼统归为「解析失败」，Key / 区域不匹配与响应结构变化分开记录。
- Kimi Coding 配额：请求缺少官方 CLI 身份头会返回 404；现在携带身份头并按 snake_case / camelCase 双命名解析，5 小时 / 周 / 月窗口恢复显示，重置时间兼容 ISO 字符串。
- 双币趋势悬停：费用趋势同时含人民币与美元时，虚线、圆点与浮层跟随鼠标所指的那根柱（柱间 gap、短柱上方、零高柱列同样按最近柱命中），不再固定停在日期槽中心。
- P2 订阅浮层间距：窗口行到范围选择、范围选择到表格统一为 8 / 12 的间距节奏，去掉窗口行贴顶与下方历史空白。

### English

#### Added

- MiniMax subscription quota (Token Plan / M Plan): subscription cards show 5-hour and weekly windows; a key alone is enough, the plugin detects the China or global site and uses the matching currency, and legacy plans with no measurable window show "Unlimited". With both regional keys configured, the card's region control switches which site is shown; with a single key the other segment is greyed out. Pay-as-you-go keys (starting with `sk-api-`) query the account balance automatically. Supported providers grow from 8 to 9, and subscription usage is billed as subscription instead of API cost.
- Provider region switch (GLM / Kimi / Qwen): cards gain a "China / global" two-segment switch; the default comes from the key name (`ZAI_CODING_CN_API_KEY` → China, `ZAI_API_KEY` → global, `DASHSCOPE_INTL_API_KEY` → global), the choice is stored in local settings, survives restarts and refreshes immediately. GLM reads `ZAI_CODING_CN_API_KEY` saved under DSH's `zai-coding-cn` slot (previously keys under that name were not recognized); Qwen shows the region switch for the first time, API and subscription cards share the same control, and cards without region support do not show it.

#### Changes

- Region currency basis: after switching, budgets, used amounts, the detail table and the four summary cells count only rows in that currency; history in the other currency stays in the local ledger and returns when you switch back. Card headers no longer repeat the "[ Subscription ]" / "[ API usage ]" labels.
- GLM hosts and error classification: China's primary host is now `open.bigmodel.cn`, with `bigmodel.cn` as a same-region fallback; failures distinguish key / region mismatch from response structure changes instead of reporting a parse error.
- Kimi Coding quota: quota requests without the official CLI user-agent could return 404; requests now send it and accept both snake_case and camelCase fields, so 5-hour / weekly / monthly windows render again and reset times may be ISO strings.
- Dual-currency trend hover: when the cost trend has both CNY and USD, the guide line, dot and tooltip follow the bar under the pointer (including the gap between bars, above a short bar and zero-height columns) instead of snapping to the category center.
- P2 subscription panel spacing: the window row → range selector and range selector → table gaps now share the 8 / 12 rhythm, removing the legacy blank spaces.

## [2.5.1] - 2026-11-30

### 中文

#### 修改

- 订阅卡「本月估算」恢复显示：订阅供应商卡片重新显示「本月估算」金额；卡片估算与模型明细、趋势统一口径（按当日目录价折算、缺价行不计入），OpenCode Go 卡片的估算合计与明细表逐位一致。
- 切换模型后的用量归属：会话内切换模型后，缺少来源信息的用量按「最近一次请求头 → 最近的模型选择」两级信号归属，不再只认请求头；归属走回退时写入诊断记录，启动回填时汇总回退次数。

### English

#### Changes

- Subscription card estimate restored: subscription provider cards show the "estimated this month" amount again; the estimate now uses the same basis as the detail table and trend (daily catalog prices, unpriced rows excluded), so the OpenCode Go card total matches the detail table to the cent.
- Usage attribution after switching models: usage without a source falls back from the latest request header to the latest model selection instead of relying on a single signal; fallback attribution is recorded in diagnostics, and startup backfill reports the count.

## [2.5.0] - 2026-11-24

### 中文

#### 新增

- 供应商切换即时生效：切换后 P1 / P2 立即按当前选择重绘，不再等下一次消息记账；同为 API 形态的两家互切（如 DeepSeek 官方与第三方中转）效果相同。选卡直接采用服务端归一化后的当前供应商，宿主上报名与内部标识不一致时也能正确识别。
- 探测失败保留旧值：保留上一次结果并标记「数据待更新」，余额卡片不再突然消失。
- 诊断日志：补充前端上报的供应商与实际选中的供应商，并新增慢探测归因（最慢的供应商）、探测模式与用量缓存命中标记。

#### 修改

- 打开与切换范围：打开面板或切换时间范围先显示已有数据、再静默更新，不再长时间停在「加载中」；P2 用量明细在面板展开期间自动刷新。
- 探测与缓存：单次供应商探测最长 5 秒，超时按失败处理并继续；看板收起时刷新间隔收紧，重复的时间范围请求复用已有结果。
- Pill 字号：底栏 Pill 字号统一为 12px（预算百分比、今日花费、余额、周期标签与分隔符同级），文字落在同一条基线上，高度回到设计值 24px。
- 订阅窗口控件：周期标签、圆环与百分比对齐到同一条视觉中线，倒计时不再随标签长短偏移；P1 分隔符改用位置更居中的中点符号，窗口间距收紧成一整体。
- 浮层主区：当前模型浮层主区改为左中右三栏——环与百分比贴左、已用 / 预算居中、真实余额贴右。
- 用量表分隔线：表头分隔线与数据行分隔线等长对齐，不再右端提前收尾。
- 失败态：加载失败时刷新按钮变为红色「重试」，表体清空不留旧数字，也不再额外弹出错误提示；移除「当前模型」浮层右上角无实际作用的提示按钮。

### English

#### Added

- Immediate provider switch: P1 / P2 redraw for the new selection right away instead of waiting for the next recorded message; switching between two API-form providers (for example the DeepSeek official API and a third-party relay) behaves the same. Cards render the provider normalized by the host, so a reported name that differs from the internal identifier still resolves.
- Kept data on probe failure: a failed probe keeps the previous result marked "Data may be stale"; balance cards no longer disappear abruptly.
- Better diagnostics: logs now record both the reported and the resolved provider, plus slow-probe attribution (slowest provider), probe mode and usage-cache hit markers.

#### Changes

- Opening and range switching: opening the panel or changing the time range shows existing data first and updates silently instead of sitting on "Loading"; P2 usage details refresh while the panel is open.
- Probe and cache: a single provider probe is capped at 5 seconds and treated as a failure afterwards; the collapsed dashboard refreshes more often, and repeated time-range requests reuse existing results.
- Pill typography: the composer Pill uses a single 12px size throughout (budget percentage, today's spend, balance, window labels and separator), so all text shares one baseline and the height returns to the designed 24px.
- Subscription window control: period label, ring and percent align on one visual centre, and the countdown no longer shifts with label length; P1 uses a more optically centered middle dot and tighter window spacing.
- Panel main area: the current-model panel main area uses three columns — ring and percentage left, used / budget centered, real balance right.
- Usage table dividers: the header divider now matches the row dividers instead of stopping short on the right.
- Failure states: on failure the refresh button becomes a red "Retry", the table clears instead of showing stale numbers, and no extra error message is shown; the non-functional info button is removed from the current-model panel.

## [2.4.0] - 2026-11-20

### 中文

#### 新增

- 订阅用量估算：模型明细里订阅制供应商的行，在费用列给出「这些 token 若按 API 单价计大约多少钱」（例如 `≈¥12.40`）；订阅本身不按 token 计费，所以这是参考值。目录里查不到价格的模型显示「未定价」，历史数据没有估算值时仍显示 `—`；订阅卡底部在有估算时显示「本月估算」。
- 成本趋势双币种：费用指标在多币种下以前整块不可用，现在并排画两根柱——人民币走左轴、美元走右轴，各自按自身最大值缩放，标题行给出色块图例；左右轴使用同一套刻度算法，只是货币符号不同，超过两种币种仍提示不可用。

#### 修改

- OpenCode Go 配额：只要配好 `OPENCODE_API_KEY`（与模型路由同名）即可显示订阅窗口，不必另存一份 `OPENCODE_GO_API_KEY`（旧名字仍可用）；5 小时窗口此前因接口字段改名缺失，现在 5h / 周 / 月三窗齐全。
- 卡片与费用展示：卡片底部不再显示「normal · 26.2%」与「3 窗」这类状态文字，余额周期、限流中、渠道用量与本月估算保留，都没有时整行不出现；明细表费用列统一以 `≈` 标注本地估算，去掉「预估」前缀；四格「总费用」并入订阅估算，副行写明「{n} 个币种 · 含估算」；长说明行会换行，不再把卡片内容顶出看板。
- 订阅卡布局：不再在只有一家时铺满整行；家数变多按行换行，7–8 家也不会横向滚动。
- 加载与排障：数据未就绪时显示「数据加载中」而非空白；请求 10 秒未返回转为可重试的失败态；看板渲染异常时显示「数据渲染失败 + 重试」并写入本机日志；缺凭据时日志会写明查找过的凭据名，且不再每轮探测刷屏。
- 日志保留：收紧为 14 天 / 20 MB / 单文件 2 MB 两份，启动时清理旧目录；清理动作每次留痕。
- 更新提示：与 npm 同版本号的本地包不再提示「可更新」，避免点一下就被正式版覆盖本地新代码；真正发布新版本时照常提示。

### English

#### Added

- Subscription usage estimates: subscription providers' rows in the model breakdown show what those tokens would cost at API rates in the cost column (e.g. `≈¥12.40`); subscriptions are not billed per token, so this is a reference value. Models without a catalog price show "Unpriced", rows recorded before this feature still show `—`, and subscription cards show "Est. this month" when an estimate exists.
- Two-currency cost trend: the cost metric with multiple currencies used to be unavailable; it now draws two bars per day — CNY on the left axis and USD on the right, each scaled to its own maximum, with a colour legend in the header. Both axes share one tick algorithm, differing only in the currency symbol; more than two currencies still reports unavailable.

#### Changes

- OpenCode Go quota: `OPENCODE_API_KEY` (the same name the model route uses) is enough to show the card's windows; no second `OPENCODE_GO_API_KEY` entry is needed (the old name still works). The 5-hour window, missing after an endpoint field rename, is back, so 5h / weekly / monthly windows all appear.
- Cards and cost display: cards no longer print status lines such as "normal · 26.2%" or a window count; billing cycle, rate limiting, channel usage and the monthly estimate stay, and the line disappears when empty. The cost column marks every amount as a local estimate with `≈` and drops the "Est." prefix; the total-cost tile includes subscription estimates, captioned "{n} currencies · incl. estimates"; long caption lines wrap instead of pushing content outside the dashboard.
- Subscription card layout: no longer stretches to the full row with a single provider; cards wrap as providers grow, and seven or eight still fit without horizontal scrolling.
- Loading and troubleshooting: a pending first response shows "Loading data" instead of a blank area; requests that take over 10 seconds become a retryable failure; a render failure shows "Data render failed" with a retry and records the error to the local log; missing credentials name the references that were looked for and no longer flood the log on every probe.
- Log retention: capped at 14 days / 20 MB / 2 MB per file kept twice, with startup pruning that is always recorded.
- Update prompt: a local build with the same base version as npm no longer offers an update that would replace newer code with the released build; genuinely newer releases still prompt.

## [2.3.1] - 2026-11-19

### 中文

#### 修改

- 趋势图纵坐标：整页看板的「使用趋势」恢复纵坐标，刻度从柱状图内部移到图外侧独立一列，宽度按最长文字自适应（`1.6千万` 这类长数字不再挤断），并恢复上 / 中 / 下三条横向网格线与刻度对齐。
- 命中率刻度：顶部固定为 100%，不再显示 99.6% 这类数据最大值；单个 0% 的日期不再把整条轴拉回 0，中间刻度不再出现 49.8% 这种无参考价值的值。
- 模型明细分区：柱状图与明细表之间新增「模型明细」区块标题（含范围说明），两块边界一眼可辨。
- 插件描述与英文：描述补全订阅配额范围（GLM / Kimi / OpenCode Go / Command Code 共四家）；修复趋势图为空时英文界面显示中文提示的问题。

### English

#### Changes

- Trend chart vertical axis: the dashboard trend chart shows axis labels again; ticks moved out of the bar area into their own column, the axis width adapts to the longest label (long values such as `1.6千万` are no longer clipped), and the three horizontal grid lines are restored and aligned with the ticks.
- Hit-rate ticks: pinned to 100% at the top instead of an incidental data maximum such as 99.6%; a single 0% day no longer drags the axis back to zero, so the midpoint stops landing on meaningless values such as 49.8%.
- Model breakdown heading: a "Model breakdown" section heading (with a range note) now separates the chart from the table.
- Market listing and English: the plugin description names all four subscription-quota providers (GLM / Kimi / OpenCode Go / Command Code); the empty trend chart in the English UI no longer shows a Chinese label.

## [2.3.0] - 2026-11-16

### 中文

#### 新增

- 自动更新检测：每次启动 DSH 都会检查一次新版本，运行期间每 4 小时再检查一次；发现新版本时更新按钮整体高亮并直接显示版本号；点击按钮即开始下载安装，无需二次确认，安装的正是按钮上显示的版本；更新结果（已更新、检查失败）会被读屏软件播报。
- 后台检查失败提示：后台检查出错时在按钮旁显示「更新检查失败」，5 秒后自动消失，不影响当前操作；检查失败的原因写入日志。
- 趋势柱悬停指示线：鼠标移到趋势柱上显示垂直虚线，标出当前指向的是哪一天；对应数值提示跟随鼠标立即出现，取代原先需要等待约一秒的浏览器默认提示。

#### 修改

- 更新失败原因：显示具体原因（版本号不合法 / 该版本未发布 / 版本未变化 / 找不到 dsh 命令），不再只显示笼统的未知错误。
- 顺序统一：P3 范围摘要的四张卡片顺序与趋势图右侧的指标切换按钮统一为「真实 Tokens → 总费用 → 缓存命中率 → 总请求数」。

### English

#### Added

- Automatic update checks: a new-version check runs on every DSH start and every 4 hours while running; when an update exists the update button highlights and shows the version number; clicking starts the download and install with no second confirmation and installs exactly the displayed version; update results (updated, check failed) are announced by screen readers.
- Background check failure notice: a failed background check shows "Update check failed" next to the button for 5 seconds without interrupting your work; the failure reason is written to the log.
- Trend bar hover guide: hovering a trend bar draws a vertical dashed line marking the day, and the value tooltip follows the cursor immediately, replacing the browser tooltip that took about a second.

#### Changes

- Update failure reasons: failed updates show a concrete reason (invalid version, not published, version unchanged, dsh command not found) instead of a generic unknown error.
- Order unified: the four P3 range summary cells and the trend metric switcher now agree on real tokens → total cost → cache hit rate → total requests.

## [2.2.0] - 2026-11-16

### 中文

#### 新增

- 用量趋势柱状图：整页看板按天展示所选时间段的用量走势，可在「真实 Tokens / 请求 / 费用 / 缓存命中率」四项之间切换，悬停显示当天精确数值；范围超过 60 天时按月汇总。
- 范围摘要四格：总费用、真实 Tokens、总请求数、缓存命中率四张卡片一屏看全，点击卡片切换下方趋势图指标。

#### 修改

- 趋势图刻度单位：跟随语言切换，中文显示「万 / 亿」，英文显示 K / M / B。
- 多币种「费用」：提示不可用并引导切换其他指标，不再显示混合币种的柱子。

### English

#### Added

- Usage trend chart: the full dashboard shows daily usage bars for the selected range, switchable between real tokens, requests, cost and cache hit rate, with exact values on hover; ranges over 60 days aggregate by month.
- Four-cell range summary: total cost, real tokens, total requests and cache hit rate fit in one row, and clicking a cell switches the chart metric below.

#### Changes

- Trend axis units follow the language: 万 / 亿 in Chinese, K / M / B in English.
- Multi-currency cost: with multiple currencies the cost metric is disabled with a hint instead of drawing mixed-currency bars.

## [2.1.0] - 2026-11-10

### 中文

#### 新增

- Ollama 支持：显示套餐剩余 + 购买余额、套餐已用、额度周期与渠道 30 天用量；限流时保留上次数值并提示「限流中」。
- 第三方 API：自建、中转、本地模型等任意供应商都能记录并估算费用；没有价目的模型标「未定价」，不会静默按 0 元计算。

#### 修改

- 币种不再混用：美元结算的供应商遇到人民币价目表时显示「未定价」并说明原因，不再把人民币数字当成美元；OpenRouter 与 Qwen 国际站一起修正，历史金额按新规则重算一次。
- 刷新更快：展开面板立即刷新，面板与整页看板每 10 秒更新，费用与模型明细同步。

### English

#### Added

- Ollama support: plan + purchased credits, plan usage, quota cycle and 30-day channel usage; when rate limited the last values stay with a "Rate limited" note.
- Third-party APIs: self-hosted, relay and local providers can be recorded and priced; models without a price are marked "Unpriced" instead of silently counting as zero.

#### Changes

- No more mixed currencies: a USD-billed provider matched only by the CNY table shows "Unpriced" with a reason instead of CNY numbers as USD; OpenRouter and Qwen international keys are fixed too, and historical amounts are recalculated once.
- Faster refresh: the panel refreshes when opened, and both the panel and dashboard update every 10 seconds so cost and model details stay in sync.

## [2.0.2] - 2026-11-06

### 中文

#### 修改

- P3「时间范围」：由固定 300px 改为按内容自适应，英文 `Last 7 days` / `Last 30 days` 不再换行。
- 模式标签：由「按量 API / Pay-as-you-go」改为「API 用量 / API usage」，P3 区块标题同步。
- 英文界面：补齐 5 个缺失词条；英文 README 使用英文界面截图。

### English

#### Changes

- P3 time range: the control sizes to its content instead of a fixed 300px, so `Last 7 days` / `Last 30 days` no longer wrap.
- Mode labels: "按量 API / Pay-as-you-go" is now "API 用量 / API usage", and the P3 section title matches.
- English UI: five missing strings are added; README.en uses English UI screenshots.

## [2.0.1] - 2026-11-05

### 中文

#### 修改

- 语言说明：P3 设置标题右侧新增「语言跟随 DSH，当前仅中文 / English，其他语言回退英文」的说明。
- provider 显示名：统一为 `Zhipu AI`、`Qwen`；provider ID、模型 ID、币种与模型映射不变。
- 文档：README / UI 文档补充语言覆盖范围与英文回退说明。

### English

#### Changes

- Language note: beside the P3 settings title, a note says the language follows DSH, with Chinese / English only and other languages falling back to English.
- Provider display names: unified as `Zhipu AI` and `Qwen`; provider IDs, model IDs, currencies and model mappings are unchanged.
- Docs: README and UI docs describe the language coverage and English fallback.

## [2.0.0] - 2026-11-05

### 中文

#### 修改

- P2 按量摘要：由四组改为三组（移除「本月已花」）；真实余额跨第 3–4 列并右对齐到面板右缘，前三组位置不变。
- P1 位置：Pill 移入输入框底栏右侧，恢复官方 Agent 模式按钮（移除 hero 槽位注入）。
- P3 设置标题：设置区新增画框外「设置与数据管理」区块标题（13px / 600），胶囊内三行功能不变。

### English

#### Changes

- P2 API summary: four groups become three (the "Spent this month" group is removed); the real balance spans columns 3–4 and is right-aligned to the panel edge, while the first three groups keep their positions.
- P1 placement: the Pill moves to the right side of the composer footer, and the official Agent mode button is restored by removing the hero slot injection.
- P3 settings title: a new "Settings and data" section title (13px / 600) sits outside the frame above the settings capsule; the three rows inside are unchanged.

## [1.3.0] - 2026-11-05

### 中文

#### 新增

- 七家供应商卡片：全量看板展示 DeepSeek、GLM、Kimi、OpenRouter、Qwen、OpenCode Go、Command Code；按量与订阅分开展示，订阅窗口支持 5h / 周 / 月。新增 OpenCode Go 与 Command Code 接入（订阅配额、余额 / credits、窗口倒计时，Command Code 支持 `orgId` 预检）。
- 「Token 看板」整页：从侧栏入口或浮层「全量看板」进入，包含供应商卡片、摘要带、8 列模型明细与设置胶囊；页头新增「★ / ⟳」入口，明细模型列追加供应商后缀，模型名过长时省略。
- 日志体系：JSONL 每行带 `[TD:<module>]` 前缀，新增供应商失败、路由拒绝与缓存状态事件，日志头动态记录 DSH 版本。

#### 修改

- P2 布局：固定 380，摘要单行四组（环 / 已用·预算 / 真实余额 / 本月已花），范围条撑满，订阅窗口固定三槽位（两窗占前两槽），模型列上限 150。
- P3 布局：页头只留两枚 44×26 蓝色按钮；设置胶囊移除「立即刷新」，刷新间隔左对齐、账户余额右对齐；页面自持滚动，滚动条贴窗口右缘；明细模型列上限 240，7 个数值列等宽、字号 13，除模型列外全部右对齐。
- 间距与 P1：P2 / P3 间距统一到 4 / 8 / 12 / 16 / 24 / 32（卡片与底框 padding 16、区块间距 24、卡片间距 12、胶囊底部留白 32）；P1 的预算与订阅窗口改用内联环，浮层不再承载设置项，设置集中到整页底部胶囊。
- 取数与安全：供应商取数改为按源表迭代（每源成功缓存 60s / 失败 10s + 并发合并），订阅重查覆盖 GLM、Kimi、OpenCode Go、Command Code；7 家 provider registry 与价格链接同步；非回环请求走安全门；错误分类补 `upstream` 标记。

### English

#### Added

- Seven provider cards: the full dashboard shows DeepSeek, GLM, Kimi, OpenRouter, Qwen, OpenCode Go and Command Code, with API usage and subscription cards separated and subscription windows supporting 5h / weekly / monthly. OpenCode Go and Command Code are new, with subscription quotas, balance / credits and window countdowns; Command Code supports an `orgId` preflight check.
- Full "Token dashboard" page: reachable from the sidebar entry or the panel's "Full dashboard" action; includes provider cards, a summary strip, an eight-column model table and a settings capsule. The header gains "★ / ⟳" actions, model rows get a provider suffix, and long model names are truncated.
- Logging: JSONL lines carry a `[TD:<module>]` prefix, new events cover provider failures, route rejections and cache state, and the log header records the DSH version dynamically.

#### Changes

- P2 layout: fixed at 380px; the summary is one row with four groups (ring / used-budget / real balance / spent this month), the range control fills the row, subscription windows use three fixed slots (two windows use the first two), and model names are capped at 150px.
- P3 layout: the header keeps only two 44×26 blue buttons; the settings capsule no longer has "Refresh now", the refresh interval is left-aligned and the balance toggle right-aligned; the page scrolls internally; the model column is capped at 240px, the seven numeric columns share equal width at 13px, and all but the model column are right-aligned.
- Spacing and P1: P2 / P3 spacing follows 4 / 8 / 12 / 16 / 24 / 32 (card and frame padding 16, section gap 24, card gap 12, 32px under the capsule); P1 budget and subscription windows use inline rings, and the panel no longer carries settings, which move to the capsule at the bottom of the full page.
- Fetching and security: provider fetching iterates over the source table (per source: success cache 60s / failure 10s + request coalescing), subscription rescans cover GLM, Kimi, OpenCode Go and Command Code; the seven-provider registry and pricing links are synced; non-loopback requests pass the security gate; the error classification adds `upstream`.

## [1.1.2] - 2026-11-03

### 中文

#### 修改

- 浮层宽度：用量 / 设置浮层宽度由 320 改为 360 CSS px，M 级 Tokens、请求、命中可在同一行完整显示；窄视口仍按 `100vw - 16px` 收缩。

### English

#### Changes

- Panel width: the usage / settings panel width grows from 320 to 360 CSS px, so M-level tokens, requests and hits fit on one line; narrow viewports still shrink to `100vw - 16px`.

## [1.1.1] - 2026-11-02

### 中文

#### 修改

- 用量页预算行：改为「名称行四列（名称 / 百分比 / 已用总额 / 余额）+ 满宽迷你条」，数值列跨 provider 左缘对齐。
- 设置页订阅行：只保留供应商名与重置时间，去掉「账户套餐」与配额百分比。
- 重置时间：抽为统一组件，格式为 `x 分钟后 / 小时后 / 天后 · MM-DD HH:mm 重置`。
- 订阅窗口：5h 与周按固定宽度成列，右侧迷你条贴分区右边界。
- 两格卡：删除「按币种」，金额改用主题蓝，真实 Tokens 副行只保留三个数字。
- 分区标题：去掉四处标题里的「（已检测 N）」。

### English

#### Changes

- Usage page budget row: now "name row with four columns (name / percentage / used total / balance) + a full-width mini bar"; numeric columns align to the same left edge across providers.
- Settings subscription row: keeps only the provider name and reset time; "Account plan" and the quota percentage are removed.
- Reset time: a shared component, formatted as `x min / x h / x d · reset at MM-DD HH:mm`.
- Subscription windows: 5h and weekly use fixed-width columns; the mini bars align to the right edge of each section.
- Two-cell cards: "by currency" is removed, amounts use the theme blue, and the real Tokens sub-row keeps only three numbers.
- Section titles: the "(detected N)" suffix is removed from four section titles.

## [1.1.0] - 2026-11-02

### 中文

#### 新增

- P2 时间范围：当天 / 近 7 天 / 近 30 天 / 全部，独立 `/usage` 接口与范围切换。
- P2 固定区（本月预算、订阅套餐）、两格统计卡与按 provider / 模型的行卡片明细；两格卡取统一聚合：总费用按币种，真实 Tokens 含缓存读写，订阅模型计入 Tokens、不计费用。
- 「数据与日志」：导出设置与当月使用数据为单个 JSON，导入覆盖当月并自动备份；P3 预算未填写时默认 100，清空记为未设置。
- 范围 tooltip、检查更新、订阅配额局部刷新。

#### 修改

- 计费形态固化：配额查询失败不再让同一份历史数据在订阅 / 按量口径间跳动。
- 明细 Tokens：括号改为输入 / 缓存（读+写）/ 输出，三数之和等于总数；近似价补 `≈`。
- 首屏与范围切换：不再闪现 `¥0.00`，旧响应不会覆盖新范围；供应商探测为空时立即重试，探测失败与未配置分开提示并提供重试。
- 设置：配置收敛为预算 / 计费模式 / 刷新间隔 / 余额开关，非法刷新间隔自动回落；分区收敛为五区，日志与备份恢复合并为「数据与日志」；P3 刷新间隔胶囊收窄。
- 界面与明细：跟随 DSH locale 并补齐中英词条；P2 明细单行展示，只保留一个说明图标。

### English

#### Added

- P2 time ranges: today / last 7 days / last 30 days / all, backed by a dedicated `/usage` endpoint and range switching.
- P2 fixed section (monthly budget, subscription plan), two statistic cards, and row cards by provider / model; the two cards use one aggregation: cost by currency, real Tokens include cache reads/writes, and subscription models count toward Tokens but not cost.
- "Data & logs": export settings and the current month's usage as one JSON file, import replaces the current month with an automatic backup; the P3 budget defaults to 100 when empty and records "not set" when cleared.
- Range tooltips, update checks and partial refresh for subscription quotas.

#### Changes

- Stable billing mode: a failed quota query no longer makes the same history jump between subscription and API usage views.
- Tokens brackets: now input / cache (read+write) / output, and the three numbers add up to the total; approximate prices are marked with `≈`.
- First screen and range switching: no more brief `¥0.00` flash, and stale responses cannot overwrite a newer range; when no provider is detected the plugin retries immediately, and probe failures and missing configuration show separate messages with retry.
- Settings: reduced to budget / billing mode / refresh interval / balance toggle, with invalid refresh intervals falling back automatically; sections are consolidated into five, merging logs and backup/restore into "Data & logs"; the P3 refresh-interval capsule is narrower.
- UI and details: the UI follows the DSH locale with complete Chinese and English strings; P2 details use a single row with only one info icon.

## [1.0.7] - 2026-11-02

### 中文

#### 修改

- 预算进度条：恢复可见填充，颜色与主题按钮蓝一致。
- provider 展示名：`DeepSeek 官方` 收短为 `DeepSeek`。
- 内置更新：按目标版本安装并校验实际版本，不再出现「提示已更新但版本未变」。
- 更新检查：按 SemVer 比较版本，本地预发布包可直接升级到同版本正式版。

### English

#### Changes

- Budget progress bar: the visible fill is restored with the same blue as theme buttons.
- Provider display name: "DeepSeek 官方" is shortened to "DeepSeek".
- Built-in updates: install the target version and verify the actual version, so "updated" no longer appears while the version stays the same.
- Update checks: compare SemVer versions, so a local pre-release can upgrade directly to the same version's stable release.

## [1.0.6] - 2026-11-02

### 中文

#### 修改

- provider / VM / UI 边界：provider 元数据集中到 registry，UI 价格链接统一由 VM 提供，适配器输出统一为 `windows` / `error`；界面与计价结果不变。

### English

#### Changes

- provider / VM / UI boundaries: provider metadata is centralized in the registry, pricing links come from the VM, and adapter output is unified as `windows` / `error`; UI and pricing results are unchanged.

## [1.0.5] - 2026-11-02

### 中文

#### 新增

- 月度账本：`$DSH_HOME/dsh-token-dash/months/YYYY-MM.json` 独立记录每月的日级消费 / 用量；`daily.json` 缺失或被重置时自动读回。
- 迁移备份自动恢复：启动时并回 `daily.json.pre-v2-*.bak`，再按日级 token 重算旧成本。
- 社区价目峰谷价：`dailySlots` 映射为峰谷价；周末全天按闲时计价。

#### 修改

- 社区价目修复：修复二次归一化把单价清空、今日与本月费用恒为 ¥0.00 的问题（今日 / 费用 / 占比 / 预算全部恢复）。
- 重复明细行：修复已配置供应商有真实模型行时仍补默认 0 值行、导致两张明细表出现同名重复行的问题。
- 历史迁移修复：旧版迁移清空历史、会话 backfill 取不到数据导致统计「消失」；改为备份并回 + 就地重算，不删聚合。
- DeepSeek Flash 内置价修正（闲 1 / 0.02 / 4、峰 2 / 0.04 / 8）；重算前等待社区价格表（≤ 5s），`costVersion` 升到 3 重算历史。

### English

#### Added

- Monthly ledger: `$DSH_HOME/dsh-token-dash/months/YYYY-MM.json` records daily spend / usage for each month; it is read back automatically when `daily.json` is missing or reset.
- Migration backups: startup merges back `daily.json.pre-v2-*.bak` files and recalculates historical costs from daily tokens.
- Peak / off-peak pricing: community `dailySlots` map to peak / off-peak rates; weekends use off-peak rates all day.

#### Changes

- Community pricing fix: a second normalization pass cleared unit prices and made today / monthly costs always ¥0.00 (today / cost / share / budget are restored).
- Duplicate rows: default zero rows are no longer added when a configured provider has real model rows, so the two detail tables no longer show duplicate rows for the same model.
- Migration fix: old-version migration used to clear history and session backfill returned no data, making statistics disappear; it now backs up and merges data, recalculates in place and keeps aggregates.
- DeepSeek Flash built-in prices corrected (off-peak 1 / 0.02 / 4, peak 2 / 0.04 / 8); recalculation waits up to 5 seconds for the community table, and `costVersion` is 3 with history recalculated.

## [1.0.2] - 2026-11-01

### 中文

#### 新增

- npm 发布切换 Trusted Publishing（OIDC 直发）：推 tag 全自动上线，免 token、含 provenance 溯源。

### English

#### Added

- npm publishing switched to Trusted Publishing (direct OIDC): pushing a tag publishes automatically, without a token and with provenance.

## [1.0.1] - 2026-11-01

### 中文

#### 新增

- npm 分发通道：`dsh plugin --profile desktop add dsh-token-dash`（README 安装段三种方式）。
- 英文版 `README.en.md`（中英互链）。

#### 修改

- 日志排查：新增 `npm run logs` 查看工具。

### English

#### Added

- npm distribution: `dsh plugin --profile desktop add dsh-token-dash` (three installation methods in README).
- `README.en.md` with cross-links between Chinese and English.

#### Changes

- Log troubleshooting: a new `npm run logs` viewer.

## [1.0.0] - 2026-11-01

### 中文

首个正式版。

#### 新增

- 底栏 Pill：预算 %（状态色）、今日消耗、账户余额；订阅显示 5h / 周窗口与重置时间。
- 浮层看板：API 卡（独立预算 + 进度条）、订阅卡、按币种分组费用明细（/ 本月）、模型用量明细（/ 本月）。
- 设置：月度预算（按供应商 + 币种）、刷新间隔三档、账户余额开关、日志查看 / 导出、检查更新（确认 → 自动执行 → 重启提示）。
- 自动侦测五家供应商：DeepSeek（DS 账号 / API Key）、GLM Coding、Kimi Coding、OpenRouter、Qwen——配置即可见。
- 三层模型归属：`message.source` → `request/header` → 模型名前缀，老数据也能正确归属。
- 错误链路日志（`errorKind` / `httpStatus` 分类）与 `npm run logs` 排查工具。
- GitHub Release 产物安装（tarball 离线安装）。

#### 修改

- 余额语义修正：显示账户余额而非预算剩余。
- P2 费用 / 用量明细严格本月口径；空表保留表格结构（数值 0）。
- 模型行跟随供应商配置：无消耗时补默认模型行（OpenRouter 显示 `-` 占位）。
- P3 删除计费模式下拉（自动侦测）与「本月 Token」开关。
- 浮层锚定 Pill 正上方弹出，支持点击浮层外收起；Pill 精简为 `[API] 预算% · 今日 · 余额`。
- 日志模块 `adapter.*` / `slot` 落地；损坏数据文件与写盘失败不再静默。

### English

First stable release.

#### Added

- Bottom-bar Pill: budget % (with status colour), today's spend and account balance; subscriptions show 5h / weekly windows and reset times.
- Floating dashboard: API cards (separate budget + progress bar), subscription cards, cost details by currency (/ this month) and model usage details (/ this month).
- Settings: monthly budget (by provider + currency), three refresh intervals, account balance toggle, log viewing / export and update checks (confirm → run → restart prompt).
- Auto-detects five providers: DeepSeek (DS account / API key), GLM Coding, Kimi Coding, OpenRouter and Qwen — configure and they appear.
- Three-level model ownership: `message.source` → `request/header` → model-name prefix, so older data is attributed correctly.
- Error-path logs (`errorKind` / `httpStatus` classification) and the `npm run logs` troubleshooting tool.
- GitHub Release artifact installation (offline tarball installation).

#### Changes

- Corrected balance semantics: show account balance instead of remaining budget.
- P2 cost / usage details strictly use the current month; empty tables keep their structure with zero values.
- Model rows follow provider configuration: a default model row is added when there is no usage (OpenRouter shows `-`).
- P3 removes the billing-mode dropdown (auto-detected) and the "this month's Tokens" toggle.
- The panel opens directly above the Pill and closes on outside click; the Pill is simplified to `[API] budget% · today · balance`.
- Log modules `adapter.*` / `slot` land; corrupted data files and write failures are no longer silent.
