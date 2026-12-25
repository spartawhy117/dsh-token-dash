import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')

/** client.js 是宿主加载的 bundle，内部函数不导出；按源码切片重建纯函数（同 trend-axis.test.mjs 的做法）。 */
function loadPure(name, deps = {}) {
  const start = source.indexOf(`function ${name}(`)
  assert.notEqual(start, -1, `${name} must exist in client.js`)
  const end = source.indexOf('\n    }', start)
  const body = source.slice(start, end + 6)
  const names = Object.keys(deps)
  const factory = new Function(...names, `${body}\nreturn ${name}`)
  return factory(...names.map((key) => deps[key]))
}

const subscriptionDisplayName = loadPure('subscriptionDisplayName')
// 多账号（REQ-07 / CHG-06）：family / accountIndex 是 VM 冻结字段；短名按 family 查表。
const familyOf = loadPure('familyOf')
const accountIndexOf = loadPure('accountIndexOf')
const groupByFamily = loadPure('groupByFamily', { familyOf, accountIndexOf })
const subscriptionProviders = loadPure('subscriptionProviders', { groupByFamily })
// v2（CHG-19）：三家缩写码靠 provider.family 查 PROVIDER_SHORT，未命中回退 subscriptionDisplayName；
// 纯函数测试把表注入（与 client.js 中 PROVIDER_SHORT 同值），并另行断言源码里的字面表。
const quotaDisplayName = loadPure('quotaDisplayName', { subscriptionDisplayName, familyOf, accountIndexOf })
const quotaModeOf = loadPure('quotaModeOf', { QUOTA_MODES: ['all', 'subscription', 'api'] })
const quotaModeRows = loadPure('quotaModeRows', { quotaModeOf })
const apiRows = loadPure('apiRows')

const blockOf = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start !== -1 && end > start, `${startMarker} block must exist`)
  return source.slice(start, end)
}

test('P4 短名：去掉末尾 Coding，其余 provider 原样', () => {
  assert.equal(subscriptionDisplayName({ name: 'GLM Coding' }), 'GLM')
  assert.equal(subscriptionDisplayName({ name: 'Kimi Coding' }), 'Kimi')
  assert.equal(subscriptionDisplayName({ name: 'OpenCode Go' }), 'OpenCode Go')
  assert.equal(subscriptionDisplayName({ name: 'Command Code' }), 'Command Code')
  assert.equal(subscriptionDisplayName({ name: 'MiniMax' }), 'MiniMax')
  assert.equal(subscriptionDisplayName({ name: 'Coding' }), 'Coding', 'only-Coding name must fall back to the original')
  assert.equal(subscriptionDisplayName({ name: 'glm coding' }), 'glm', 'suffix match is case-insensitive')
  assert.equal(subscriptionDisplayName({ id: 'zhipu' }), 'zhipu', 'name missing falls back to id')
  assert.equal(subscriptionDisplayName({}), '')
})

test('P4 三家缩写码（REQ-22）：按 provider.family 命中 OC / CC / OR，未命中回退短名', () => {
  // 源码字面表：只含三家，不做全量缩写表
  assert.ok(source.includes("const PROVIDER_SHORT = { 'opencode-go': 'OC', 'command-code': 'CC', openrouter: 'OR' }"))
  const table = { 'opencode-go': 'OC', 'command-code': 'CC', openrouter: 'OR' }
  assert.equal(quotaDisplayName({ id: 'opencode-go', name: 'OpenCode Go' }, table), 'OC')
  assert.equal(quotaDisplayName({ id: 'command-code', name: 'Command Code' }, table), 'CC')
  assert.equal(quotaDisplayName({ id: 'openrouter', name: 'OpenRouter' }, table), 'OR')
  // 额外账号：id 是路由名，family 命中缩写表 → 短码 + 稳定序号
  assert.equal(quotaDisplayName({ id: 'opencode-go2', family: 'opencode-go', name: 'OpenCode Go 2', accountIndex: 2 }, table), 'OC2')
  assert.equal(quotaDisplayName({ id: 'command-code-2', family: 'command-code', name: 'Command Code 2', accountIndex: 2 }, table), 'CC2')
  assert.equal(quotaDisplayName({ id: 'opencode-go3', family: 'opencode-go', name: 'OpenCode Go 3', accountIndex: 3 }, table), 'OC3')
  // 未命中回退 subscriptionDisplayName：GLM / Kimi 去 Coding，其余保留短名；第三方回退原名
  assert.equal(quotaDisplayName({ id: 'zhipu', name: 'GLM Coding' }, table), 'GLM')
  assert.equal(quotaDisplayName({ id: 'moonshot', name: 'Kimi Coding' }, table), 'Kimi')
  assert.equal(quotaDisplayName({ id: 'minimax', name: 'MiniMax' }, table), 'MiniMax')
  assert.equal(quotaDisplayName({ id: 'siliconflow', name: 'siliconflow' }, table), 'siliconflow')
  assert.equal(quotaDisplayName({ id: 'my-relay', name: 'My Relay API' }, table), 'My Relay API')
  assert.equal(quotaDisplayName({ name: 'OpenCode Go' }, table), 'OpenCode Go', 'no id → no short code')
  // 订阅行与 API 行共用同一个查表函数（两边都调 quotaDisplayName，不各写一份）
  const block = blockOf('function SubscriptionFooter(', 'function LocaleRoot(')
  const apiBlock = blockOf('function SubscriptionFooterApiRow(', '/** P4 块级无障碍概述')
  assert.ok(block.includes('quotaDisplayName(provider)'), 'subscription rows use the shared lookup')
  assert.ok(apiBlock.includes('quotaDisplayName(provider)'), 'API rows use the shared lookup')
  // title 与块级 aria-label 仍用 VM 全名
  assert.ok(apiBlock.includes("title: fullName"), 'API row title keeps the full VM name')
  assert.ok(source.includes("const name = String(provider?.name ?? provider?.id ?? '').trim() || subscriptionDisplayName(provider)"), 'aria label uses the full VM name')
})

test('P4 只列订阅 provider，按 family 相邻分组且组内主账号在前、其余按 accountIndex', () => {
  const providers = [
    { id: 'deepseek-official', kind: 'api' },
    { id: 'zhipu', kind: 'subscription' },
    { id: 'openrouter', kind: 'api' },
    { id: 'moonshot', kind: 'subscription' },
    { id: 'minimax-legacy', kind: 'subscription' },
  ]
  assert.deepEqual(subscriptionProviders(providers).map((p) => p.id), ['zhipu', 'moonshot', 'minimax-legacy'])
  // 空值 / 无 kind 都不该抛错
  assert.deepEqual(subscriptionProviders(undefined), [])
  assert.deepEqual(subscriptionProviders([{ id: 'x' }]), [])
})

test('多账号短名：family 查表 + accountIndex 追加稳定序号（OC/OC2、CC/CC2、Kimi 2）', () => {
  const table = { 'opencode-go': 'OC', 'command-code': 'CC', openrouter: 'OR' }
  // 主账号 accountIndex=1：沿用现状短码
  assert.equal(quotaDisplayName({ id: 'opencode-go', family: 'opencode-go', name: 'OpenCode Go', accountIndex: 1 }, table), 'OC')
  // 额外账号（id 非 family）：按 family 查表并追加序号
  assert.equal(quotaDisplayName({ id: 'opencode-go2', family: 'opencode-go', name: 'OpenCode Go', accountIndex: 2 }, table), 'OC2')
  assert.equal(quotaDisplayName({ id: 'command-code-2', family: 'command-code', name: 'Command Code', accountIndex: 2 }, table), 'CC2')
  // 未命中缩写表：去 Coding 显示名 + 序号（Kimi 2）；带数字的短名不重复追加
  assert.equal(quotaDisplayName({ id: 'moonshot2', family: 'moonshot', name: 'Kimi Coding', accountIndex: 2 }, table), 'Kimi2')
  assert.equal(quotaDisplayName({ id: 'moonshot2', family: 'moonshot', name: 'Kimi 2', accountIndex: 2 }, table), 'Kimi 2')
  // 去尾 Coding 后已带数字（Kimi 2）→ 不再追加序号
  assert.equal(quotaDisplayName({ id: 'moonshot2', family: 'moonshot', name: 'Kimi Coding 2', accountIndex: 2 }, table), 'Kimi2')
  assert.equal(quotaDisplayName({ id: 'kimi-3', family: 'moonshot', name: 'Kimi 3', accountIndex: 3 }, table), 'Kimi 3')
  // 非法 / 缺省 accountIndex 按 1（不加序号）
  assert.equal(quotaDisplayName({ id: 'opencode-go2', family: 'opencode-go', name: 'OpenCode Go 2' }, table), 'OC')
  assert.equal(quotaDisplayName({ id: 'opencode-go2', family: 'opencode-go', name: 'OpenCode Go 2', accountIndex: 'x' }, table), 'OC')
  // 缺省 family 回退 id（主账号 / 旧 VM 兼容）
  assert.equal(quotaDisplayName({ id: 'opencode-go', name: 'OpenCode Go', accountIndex: 1 }, table), 'OC')
})

test('多账号相邻分组：family 顺序取首个出现位置，组内主账号在前、其余按 accountIndex', () => {
  const providers = [
    { id: 'opencode-go', family: 'opencode-go', accountIndex: 1, kind: 'subscription' },
    { id: 'zhipu', family: 'zhipu', accountIndex: 1, kind: 'subscription' },
    { id: 'opencode-go2', family: 'opencode-go', accountIndex: 2, kind: 'subscription' },
    { id: 'opencode-go3', family: 'opencode-go', accountIndex: 3, kind: 'subscription' },
    { id: 'moonshot', family: 'moonshot', accountIndex: 1, kind: 'subscription' },
  ]
  assert.deepEqual(groupByFamily(providers).map((p) => p.id), ['opencode-go', 'opencode-go2', 'opencode-go3', 'zhipu', 'moonshot'])
  // VM 顺序里主账号不在组首时，组内仍主账号在前
  const shuffled = [
    { id: 'opencode-go2', family: 'opencode-go', accountIndex: 2, kind: 'subscription' },
    { id: 'opencode-go', family: 'opencode-go', accountIndex: 1, kind: 'subscription' },
    { id: 'zhipu', family: 'zhipu', accountIndex: 1, kind: 'subscription' },
  ]
  assert.deepEqual(groupByFamily(shuffled).map((p) => p.id), ['opencode-go', 'opencode-go2', 'zhipu'])
  // 同 family 无 family 字段（旧 VM）时按 id 各自成组，保持原顺序
  assert.deepEqual(groupByFamily([{ id: 'a' }, { id: 'b' }, { id: 'a' }]).map((p) => p.id), ['a', 'a', 'b'])
})

test('选卡变化不改变序号与相邻分组（序号来自 VM accountIndex，不依赖 active）', () => {
  const table = { 'opencode-go': 'OC', 'command-code': 'CC', openrouter: 'OR' }
  const accounts = [
    { id: 'opencode-go', family: 'opencode-go', accountIndex: 1, name: 'OpenCode Go', kind: 'subscription' },
    { id: 'opencode-go2', family: 'opencode-go', accountIndex: 2, name: 'OpenCode Go', kind: 'subscription' },
  ]
  const namesFor = (active) => {
    // 模拟 VM 在当前选卡下重排（当前卡置首）：分组与短名应保持不变
    const reordered = active === 'opencode-go2' ? [accounts[1], accounts[0]] : accounts
    return groupByFamily(reordered).map((p) => `${quotaDisplayName(p, table)}:${p.id}`)
  }
  assert.deepEqual(namesFor('opencode-go'), ['OC:opencode-go', 'OC2:opencode-go2'])
  assert.deepEqual(namesFor('opencode-go2'), ['OC:opencode-go', 'OC2:opencode-go2'])
})

test('P3 订阅卡 QuotaTable 同 family 相邻分组（CHG-06）', () => {
  const block = blockOf('function QuotaTable(', 'const openBoardPage =')
  assert.ok(block.includes('groupByFamily(providers)'), 'P3 cards are grouped by family')
  assert.ok(block.includes('title: provider.name'), 'P3 card title keeps the full VM name')
  // P4 订阅行用分组结果；API 行仍按 VM 顺序
  const footer = blockOf('function SubscriptionFooter(', 'function LocaleRoot(')
  assert.ok(footer.includes("subscriptionProviders(rows.providers)"), 'P4 subscription rows go through the grouped filter')
})

test('P4 内容模式过滤（REQ-20 / CHG-18）：all 两类都留 / subscription 只留订阅 / api 只留 API / 非法值回落 all', () => {
  const providers = [
    { id: 'deepseek-official', kind: 'api' },
    { id: 'zhipu', kind: 'subscription' },
    { id: 'openrouter', kind: 'api' },
    { id: 'moonshot', kind: 'subscription' },
    { id: 'weird', kind: 'other' },
  ]
  const ids = (mode) => quotaModeRows(providers, mode).providers.map((p) => p.id)
  assert.deepEqual(ids('all'), ['deepseek-official', 'zhipu', 'openrouter', 'moonshot'])
  assert.deepEqual(ids('subscription'), ['zhipu', 'moonshot'])
  assert.deepEqual(ids('api'), ['deepseek-official', 'openrouter'])
  assert.deepEqual(ids('bogus'), ids('all'), 'illegal mode falls back to all')
  assert.equal(quotaModeRows(providers, 'bogus').mode, 'all')
  assert.equal(quotaModeOf(undefined), 'all')
  // 被过滤的一类整类不渲染：模式为 api 时 subscriptionProviders 为空，subscription 时 apiRows 为空
  assert.deepEqual(subscriptionProviders(quotaModeRows(providers, 'api').providers), [])
  assert.deepEqual(apiRows(quotaModeRows(providers, 'subscription').providers), [])
  // 过滤后再判「行数 > 0」：只有订阅时选 api → 0 行 → 整块不渲染
  const subsOnly = [{ id: 'zhipu', kind: 'subscription' }]
  assert.equal(subscriptionProviders(quotaModeRows(subsOnly, 'api').providers).length + apiRows(quotaModeRows(subsOnly, 'api').providers).length, 0)
  // 订阅行与 API 行同时渲染时中间有分隔；只有一类时不渲染分隔
  const block = blockOf('function SubscriptionFooter(', 'function LocaleRoot(')
  assert.ok(block.includes("providers.length > 0 && apiProviders.length > 0"), 'separator only when both kinds render')
})

const subscriptionFooterLabel = loadPure('subscriptionFooterLabel', {
  subscriptionDisplayName,
  windowLabel: (key) => ({ '5h': '5h', week: '周', month: '月' }[key] ?? key),
  fmtPercent: (value) => `${String((Number(value) || 0).toFixed(1)).replace(/\.0$/, '')}%`,
  subscriptionEmptyText: (provider) => (provider.quotaError?.kind === 'unlimited' ? '不限量' : '套餐查询失败'),
})

test('P4 块级 aria 文本：VM 全名 + 每家全部窗口，用分号分隔', () => {
  const text = subscriptionFooterLabel([
    { id: 'zhipu', name: 'GLM Coding', windows: [{ key: '5h', usedPercent: 42.5 }, { key: 'week', usedPercent: 18.2 }] },
    { id: 'moonshot', name: 'Kimi Coding', windows: [] },
    { id: 'minimax-legacy', name: 'MiniMax Legacy', windows: [], quotaError: { kind: 'unlimited' } },
  ])
  assert.equal(text, 'GLM Coding 5h 42.5%、周 18.2%；Kimi Coding 套餐查询失败；MiniMax Legacy 不限量')
})

test('P4 v2 注册与数据面：sidebar.footer.action / order 20 / 只订阅 vmStore，浮层写入走 putPrefs（Issue #1）', () => {
  assert.ok(source.includes("slots.inject('sidebar.footer.action'"))
  assert.ok(source.includes("name: 'sidebar.footer.action', id: 'token-dash-subscriptions', order: 20"))
  assert.ok(source.includes("reportMount('sidebar.footer.action')"))
  const block = blockOf('function SubscriptionFooter(', 'function LocaleRoot(')
  // 数据层（Issue #1）：P4 只订阅模块级 vmStore；挂载 / 展开浮层 / 保存 prefs 均不自取数据、不自建定时器
  assert.ok(block.includes('useVmStore()'), 'P4 subscribes to the shared vm store')
  assert.ok(block.includes('store.summary') && block.includes('store.prefs'), 'P4 reads summary view and prefs from the store')
  assert.ok(!block.includes('usePolling('), 'P4 must not own a second polling timer')
  assert.ok(!block.includes('useSharedSummary'), 'old shared summary hook is gone')
  assert.ok(!block.includes("getJson('/summary')"), 'P4 must not fetch /summary on its own')
  assert.ok(!block.includes("getJson('/prefs')"), 'P4 must not fetch /prefs on its own')
  assert.ok(!block.includes('subscribePrefs('), 'prefs changes no longer trigger a P4 data request')
  assert.ok(!block.includes('loadSharedSummary'), 'P4 no longer triggers summary loads')
  // v2（REQ-14）：浮层开关写 prefs 走 putPrefs，读写同一套 prefs 键（BND-07）；成功后由 store 广播给 P1–P4
  assert.ok(block.includes('putPrefs({'), 'popover saves prefs through putPrefs')
  // summary 失败 3 次：块显示单行「数据获取失败」，仍保留入口与浮层开关，即使无旧数据也保留块
  assert.ok(block.includes("storeFailed(store.failures, 'summary')"))
  assert.ok(block.includes("'token-dash-subfoot-failed'"))
  assert.ok(block.includes('failedBlock && count === 0'), 'a failed block renders even without data (entry + popover stay reachable)')
})

test('P4 v2 触发器 + 浮层（REQ-14 / CHG-15）：role=button / tabIndex / aria-expanded / Enter 与 Space', () => {
  const block = blockOf('function SubscriptionFooter(', 'function LocaleRoot(')
  assert.ok(block.includes("role: 'button'"))
  assert.ok(block.includes('tabIndex: 0'))
  assert.ok(block.includes("'aria-expanded': open"))
  assert.ok(block.includes("event.key === 'Enter' || event.key === ' '"), 'Enter / Space trigger the popover')
  assert.ok(block.includes('onClick: () => toggleOpen()'), 'click toggles; second click closes')
  assert.ok(block.includes("if (open) { setOpen(false); return }"), 'click while open = close')
  // 收起态 / 关闭开关 / 无行时整块不渲染；summary 失败 3 次时即使无行也保留块（入口与浮层开关）且 showSidebarQuota 读 store.prefs 合成视图
  assert.ok(block.includes('if (wide !== true || showSidebarQuota === false) return null'), 'entry gate: wide and showSidebarQuota first')
  assert.ok(block.includes('const showSidebarQuota = summary?.showSidebarQuota !== false'), 'showSidebarQuota comes from the prefs-composed summary view')
  assert.ok(block.includes('if (!failedBlock && count === 0) return null'), 'entry gate order: wide → showSidebarQuota → filtered row count')
  assert.ok(block.includes('(count === 0 && summaryFailed !== true)'), 'popover closes when the block is not rendered (failed block stays reachable)')
  assert.ok(block.includes('h(DisplayControlPopover, {'), 'popover is rendered outside the block (same marker)')
  // 常驻滑杆图标已删除（Issue #1）：块左右内边距对称 9px，行容器不再 padding-right
  assert.ok(source.includes("padding: '6px 9px 4px'"))
  assert.ok(!source.includes('subFootHint'), 'no hint icon style left')
  assert.ok(!source.includes('token-dash-subfoot-hint'), 'no hint icon node left')
  assert.ok(!blockOf('function SubscriptionFooterWindows(', '/**\n     * P4 API 行').includes('paddingRight'), 'P4 row containers no longer reserve padding-right')
  assert.ok(!source.includes('subFootRow: { display: \'flex\', flexWrap: \'wrap\', alignItems: \'center\', columnGap: 3, rowGap: 2, paddingRight'), 'subFootRow carries no padding-right')
  // 高度守卫 + hover 底色
  assert.ok(source.includes("maxHeight: '45vh', overflowY: 'auto'"))
  assert.ok(source.includes("subFootHover: { background: 'color-mix(in srgb, currentColor 6%"))
})

test('P4 v2 浮层（REQ-14）：内容分段 / 两个开关 / 提示 / 全量看板 / 外部点击与 Escape 关闭', () => {
  const pop = blockOf('function DisplayControlPopover(', '/**\n     * P4 侧栏底部订阅块')
  assert.ok(pop.includes("role: 'dialog'"), 'popover is a dialog')
  assert.ok(pop.includes("tr('显示控制')"), 'title')
  assert.ok(pop.includes("role: 'radiogroup'"), 'content segmented control')
  assert.ok(!pop.includes("style: { ...styles.muted, fontSize: 11 } }, tr('内容')"), 'content label text removed')
  assert.ok(pop.includes("'aria-label': tr('内容')"), 'content group keeps its accessible label')
  assert.ok(pop.includes('style: styles.subFootPopContent'), 'content row fills the popover row width')
  assert.ok(source.includes("subFootPopContent: {\n        display: 'flex', alignItems: 'center', minHeight: 34, padding: 0"), 'content row has no horizontal padding')
  assert.ok(pop.includes("tr('输入框 Pill')"), 'pill switch row')
  assert.ok(pop.includes("tr('侧栏额度块')"), 'sidebar quota switch row')
  assert.ok(pop.includes("tr('至少保留一个')"), 'mutex hint')
  assert.ok(pop.includes("tr('全量看板')"), 'open board button')
  assert.ok(pop.includes('style: styles.button'), 'open board uses the P2 compact button style')
  assert.ok(!pop.includes("Icon, { name: 'arrow'"), 'open board has no trailing arrow')
  assert.ok(!pop.includes('subFootPopLink'), 'the old full-width link style is gone')
  assert.ok(pop.includes("onClick: () => onOpenBoard?.()"), 'open board jumps to P3')
  assert.ok(pop.includes("document.addEventListener('mousedown', onDown)"), 'outside mousedown closes')
  assert.ok(pop.includes("document.addEventListener('keydown', onKey)"), 'Escape closes')
  assert.ok(pop.includes("if (event.key === 'Escape') onClose?.()"))
  assert.ok(pop.includes('blockRef?.current?.contains?.(target)'), 'clicks inside the block are not outside')
  assert.ok(pop.includes('popRefLocal.current?.contains?.(target)'), 'clicks inside the popover are not outside')
  // 分段选中态：P2 按钮同款浅蓝；未选段透明 + muted；分段永不禁用（无 disabled 传参）
  assert.ok(source.includes("subFootPopSegOn: {\n        background: 'color-mix(in srgb, var(--td-accent) 16%, transparent)',\n        color: 'var(--td-accent)', fontWeight: 600"))
  assert.ok(pop.includes('selected ? styles.subFootPopSegOn : null'), 'selected segment uses the accent tint style')
  assert.ok(source.includes("subFootPop: {\n        '--td-accent': T.accent"), 'popover defines --td-accent like P2 buttons')
  assert.ok(!pop.includes('segmentDisabled'), 'the content segment is never disabled')
  // 浮层定位：底边 = 块顶 − 8px（innerHeight - rect.top + 8），width = min(236, rect.width)
  assert.ok(pop.includes('window.innerHeight - rect.top + 8'))
  assert.ok(pop.includes('Math.min(236, Math.max(160, rect.width))'))
})

test('P4 v2 互斥（REQ-12）：另一个入口已关时当前开关禁用（半透明 + not-allowed + aria-disabled）并提示', () => {
  const pop = blockOf('function DisplayControlPopover(', '/**\n     * P4 侧栏底部订阅块')
  assert.ok(pop.includes('const pillDisabled = !showSidebarQuota'))
  assert.ok(pop.includes('const quotaDisabled = !showPill'))
  assert.ok(pop.includes('const hintVisible = pillDisabled || quotaDisabled'))
  // 禁用态传进 Toggle（aria-disabled / opacity .38 / cursor not-allowed 在 Toggle 里）
  assert.ok(pop.includes('disabled: pillDisabled'))
  assert.ok(pop.includes('disabled: quotaDisabled'))
  const toggle = blockOf('function Toggle(', 'function Segmented(')
  assert.ok(toggle.includes("'aria-disabled': disabled ? true : undefined"))
  assert.ok(toggle.includes("cursor: disabled ? 'not-allowed' : 'pointer'"))
  assert.ok(toggle.includes('opacity: disabled ? 0.38 : 1'))
  assert.ok(toggle.includes('if (!disabled) onChange(!checked)'))
  // P3「显示」行同一套互斥：showPill / showSidebarQuota 至少一个
  const settings = blockOf('function SettingsRows(', '/** P3 API 用量卡')
  assert.ok(settings.includes('const showPill = prefs.showPill !== false'))
  assert.ok(settings.includes('const showSidebarQuota = prefs.showSidebarQuota !== false'))
  assert.ok(settings.includes('disabled: !showSidebarQuota'))
  assert.ok(settings.includes('disabled: !showPill'))
  assert.ok(settings.includes("'token-dash-settings-display-hint'"), 'P3 displays the keep-one hint')
})

test('P4 紧凑规格（REQ-19 / CHG-17 / CHG-20）：环 10/1.5、gap 2、分隔符 margin 1px、名称 maxWidth 64；gap 默认 4', () => {
  const windowsBlock = blockOf('function SubscriptionFooterWindows(', '/**\n     * P4 API 行')
  assert.ok(windowsBlock.includes('h(SubWindow, { plan, showTime: false, ringSize: 10, ringStroke: 1.5, labelFontSize: 12, gap: 2'))
  assert.ok(windowsBlock.includes("margin: '0 1px'"), 'separator margin 1px each side')
  assert.ok(!windowsBlock.includes('ProgressRing'), 'P4 must not draw its own ring')
  // SubWindow / InlineRing 各加可选 gap，默认 4（P1 / P2 / P3 不传即保持原样）
  assert.ok(source.includes('labelFontSize, gap = 4 })'), 'SubWindow gap defaults to 4')
  assert.ok(source.includes('percentTestid, gap = 4 })'), 'InlineRing gap defaults to 4')
  assert.ok(source.includes('style: { display: \'inline-flex\', alignItems: \'center\', gap, minWidth: 0 }'), 'InlineRing uses the gap param')
  assert.ok(source.includes('style: { display: \'inline-flex\', alignItems: \'center\', gap }'), 'SubWindow first row uses the gap param')
  // P1 订阅段保持 14/2 且不传 gap（SubWindow 默认 gap 4）
  const nodes = blockOf('function subscriptionNodes(', '/** P4：全部订阅 provider')
  assert.ok(nodes.includes('ringSize: 14, ringStroke: 2, labelFontSize: 12'))
  assert.ok(!nodes.includes('gap: 2') && !nodes.includes('gap: 3'), 'P1 keeps the default gap 4, not the compact gap 2')
  // 名称列 64px 上限 + 省略；行 columnGap 3；窗口组 gap 2
  assert.ok(source.includes("subFootName: {"))
  assert.ok(source.includes("flex: '0 1 auto', minWidth: 0, maxWidth: 64"), 'name column capped at 64px')
  assert.ok(source.includes("columnGap: 3, rowGap: 2"), 'row column-gap 3')
  assert.ok(source.includes("subFootGroup: { display: 'inline-flex', alignItems: 'center', gap: 2,"), 'window group gap 2')
})

test('P4 阈值与数据口径：复用 SUB_CRITICAL，不显示剩余 %', () => {
  const windowsBlock = blockOf('function SubscriptionFooterWindows(', '/**\n     * P4 API 行')
  // SubWindow 内部已用 stateOf(percent, SUB_CRITICAL)；P4 不再自算阈值或颜色
  assert.ok(!windowsBlock.includes('usedPercent'), 'P4 passes the plan through; SubWindow owns used% formatting')
  assert.ok(!windowsBlock.includes('remaining'), 'P4 shows used %, not remaining')
  assert.ok(/const SUB_CRITICAL = 90/.test(source))
})

const balanceTextPure = loadPure('balanceText', {
  fmtMoney: (value, currency = 'CNY') => `${currency === 'USD' ? '$' : '¥'}${(Number(value ?? 0) || 0).toFixed(2)}`,
  tr: (key) => key,
})
const fmtMoneyPure = (value, currency = 'CNY') => `${currency === 'USD' ? '$' : '¥'}${(Number(value ?? 0) || 0).toFixed(2)}`
const trPure = (key, params) => {
  if (!params) return key
  return key.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
}
const SubscriptionFooterApiRow = loadPure('SubscriptionFooterApiRow', {
  balanceText: balanceTextPure,
  fmtMoney: fmtMoneyPure,
  tr: trPure,
  quotaDisplayName: (provider) => quotaDisplayName(provider, { 'opencode-go': 'OC', 'command-code': 'CC', openrouter: 'OR' }),
  h: (type, props, ...children) => ({ type, props, children: children.flat() }),
  styles: { apiRow: {}, apiName: {}, apiAmts: {}, apiSeg: {}, apiLabel: {}, num: {} },
})
const flatten = (node) => node === null || node === undefined ? [] : Array.isArray(node) ? node.flatMap(flatten) : typeof node === 'object' && node.type !== undefined ? [node, ...flatten(node.children)] : []
const texts = (node) => flatten(node).map((item) => item.children.filter((child) => typeof child === 'string').join(' ')).filter((text) => text !== '')

test('P4 API 行（REQ-15 / CHG-14）：短名 + 今日 + 余额；余额关闭时不渲染余额段；无余额 / 未配置 / 不支持显示「—」；不画环', () => {
  const withBalance = { id: 'deepseek-official', name: 'DeepSeek', kind: 'api', currency: 'CNY', usage: { todayCost: 0.04 }, balance: { status: 'ok', amount: 49.86, currency: 'CNY' } }
  const row = SubscriptionFooterApiRow({ provider: withBalance, showBalance: true })
  assert.deepEqual(texts(row), ['DeepSeek', '今日', '¥0.04', '余额', '¥49.86'])
  assert.ok(flatten(row).some((item) => item.props['data-testid'] === 'token-dash-subfoot-api-deepseek-official'))
  // 账户余额开关关闭 → 只画今日
  const hidden = SubscriptionFooterApiRow({ provider: withBalance, showBalance: false })
  assert.deepEqual(texts(hidden), ['DeepSeek', '今日', '¥0.04'])
  // 无余额 / 未配置 / 不支持 → 渲染余额段并显示「—」（占位，不留空）
  for (const balance of [undefined, null, { status: 'unconfigured' }, { status: 'unsupported' }]) {
    const bare = SubscriptionFooterApiRow({ provider: { ...withBalance, balance }, showBalance: true })
    assert.deepEqual(texts(bare), ['DeepSeek', '今日', '¥0.04', '余额', '—'], `balance=${JSON.stringify(balance)} must render a — placeholder`)
  }
  // 查询失败原样显示
  const failed = SubscriptionFooterApiRow({ provider: { ...withBalance, balance: { status: 'error' } }, showBalance: true })
  assert.deepEqual(texts(failed), ['DeepSeek', '今日', '¥0.04', '余额', '查询失败'])
  // 缩写码：OpenRouter → OR，title 仍为全名
  const orRow = SubscriptionFooterApiRow({ provider: { ...withBalance, id: 'openrouter', name: 'OpenRouter', currency: 'USD' }, showBalance: true })
  assert.ok(texts(orRow).includes('OR'))
  const nameNode = flatten(orRow).find((item) => item.props.title === 'OpenRouter')
  assert.ok(nameNode !== undefined, 'API row title keeps the full VM name')
  // 不画环：API 行里没有 ProgressRing / InlineRing / svg
  assert.ok(!flatten(row).some((item) => item.type === 'svg'), 'API rows draw no ring')
  const apiBlock = blockOf('function SubscriptionFooterApiRow(', '/** P4 块级无障碍概述')
  assert.ok(!apiBlock.includes('InlineRing') && !apiBlock.includes('ProgressRing') && !apiBlock.includes('svg'))
})

test('P4 名称：title 保留 VM 全名，aria 文本用 VM 全名', () => {
  const block = blockOf('function SubscriptionFooter(', 'function LocaleRoot(')
  assert.ok(block.includes('title: typeof provider.name'), 'rows keep the full VM name as tooltip')
  assert.ok(block.includes('quotaDisplayName(provider)'), 'visible text uses the short/abbreviation name')
})
