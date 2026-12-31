import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addRecord,
  buildSummary,
  buildUsage,
  costOf,
  displayModel,
  emptyState,
  localDayKey,
  normalizeModel,
  normalizeProvider,
  providerLabel,
  reattributeUnknown,
  repriceState,
  repriceUnpriced,
  resolvePrice,
  resolveProviderKind,
  stampProviderKinds,
} from '../../src/core.js'
import { configurePricing, resetPricingForTests } from '../../src/pricing.js'

test('normalizeModel 去掉渠道前缀与后缀', () => {
  assert.equal(normalizeModel('deepseek/deepseek-v4.1-flash-free'), 'deepseek-v4.1-flash')
  assert.equal(normalizeModel('glm-5.3-ioa@2026-10-01'), 'glm-5.3-ioa')
})

test('峰谷价：Flash 高峰 1M 未命中 + 1M 输出 = 10', () => {
  const ts = Date.UTC(2026, 9, 30, 2, 0, 0) // 北京时间 10:00
  const price = resolvePrice('deepseek-v4-flash', 'deepseek-account', ts)
  assert.equal(price.input, 2)
  assert.equal(price.output, 8)
  const cost = costOf({ ts, provider: 'deepseek-account', model: 'deepseek-v4-flash', input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 1_000_000 })
  assert.ok(Math.abs(cost - 10) < 1e-9)
})

test('闲时 Flash 1M + 1M = 5', () => {
  const ts = Date.UTC(2026, 9, 30, 13, 0, 0) // 北京时间 21:00
  const cost = costOf({ ts, provider: 'deepseek-account', model: 'deepseek-v4-flash', input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 1_000_000 })
  assert.ok(Math.abs(cost - 5) < 1e-9)
})

test('纯模型名计价：第三方 provider 也能出价，币种仍取社区表', () => {
  const ts = Date.UTC(2026, 9, 30, 2, 0, 0)
  assert.equal(resolvePrice('glm-5.3', 'zhipu', ts).input, 8)
  // provider 不再是准入门槛（REQ-01）：未收录 provider 同样出价，币种按社区表 CNY
  const relay = resolvePrice('deepseek-flash', 'openrouter', ts)
  assert.notEqual(relay, null)
  assert.equal(relay.currency, 'CNY')
  assert.ok(costOf({ ts, provider: 'openrouter', model: 'deepseek-flash', input: 1_000_000, output: 0 }) > 0)
})

test('费用占比不超过 100%', () => {
  const state = emptyState()
  const now = Date.UTC(2026, 9, 30, 2, 0, 0) // 北京时间 10:00，高峰
  addRecord(state, { ts: now, provider: 'deepseek-account', model: 'deepseek-v4-flash', input: 10_000, cacheRead: 0, cacheWrite: 0, output: 1_000 })
  const summary = buildSummary(state, { budget: { amount: 0 }, showBalance: false }, now, {
    provider: 'unknown',
    amount: null,
    currency: 'CNY',
    status: 'unsupported',
    updatedAt: now,
  })
  const row = summary.breakdown.models[0]
  assert.equal(row.cost, 0.03)
  assert.ok(row.share <= 1, `share=${row.share}`)
})

test('切区后按币种分视图：预算与明细只统计当前币种的行（Issue #3 方案 B）', () => {
  const now = Date.UTC(2026, 11, 5, 2, 0, 0)
  const dayKey = localDayKey(now)
  const build = (currency) => {
    const state = emptyState()
    state.days[dayKey] = { providers: { qwen: { models: {
      'model-cny': { input: 1_000, output: 0, requests: 1, cost: 2, priced: true, currency: 'CNY' },
      'model-usd': { input: 1_000, output: 0, requests: 1, cost: 0.3, priced: true, currency: 'USD' },
    } } } }
    return buildSummary(state, { budgets: { qwen: { amount: 5, currency } } }, now, [{ id: 'qwen', kind: 'api', currency }])
  }
  const usdSummary = build('USD')
  const usd = usdSummary.providers.find((item) => item.id === 'qwen')
  assert.equal(usd.usage.monthCost, 0.3)
  assert.equal(usd.budget.used, 0.3)
  assert.equal(usd.budget.remaining, 4.7)
  assert.equal(usd.usage.requests, 1)
  assert.deepEqual(usdSummary.breakdown.models.filter((row) => row.providerId === 'qwen').map((row) => row.modelId), ['model-usd'])
  const cnySummary = build('CNY')
  const cny = cnySummary.providers.find((item) => item.id === 'qwen')
  assert.equal(cny.usage.monthCost, 2)
  assert.deepEqual(cnySummary.breakdown.models.filter((row) => row.providerId === 'qwen').map((row) => row.modelId), ['model-cny'])
})
test('模型展示名映射到宿主标签', () => {
  const state = emptyState()
  const now = new Date(2026, 9, 31, 12, 0, 0).getTime()
  addRecord(state, { ts: now, provider: 'deepseek-account', model: 'deepseek-flash', input: 10_000, cacheRead: 0, cacheWrite: 0, output: 1_000 })
  const summary = buildSummary(state, { budget: { amount: 0 }, showBalance: true }, now, {
    provider: 'unknown',
    amount: null,
    currency: 'CNY',
    status: 'unsupported',
    updatedAt: now,
  })
  assert.equal(summary.breakdown.models[0].name, 'deepseek-flash')
  assert.equal(summary.breakdown.models[0].displayName, 'DeepSeek-V4.1-Flash')
  assert.equal(summary.breakdown.models[0].providerId, 'deepseek-official')
  assert.equal(summary.breakdown.models[0].providerName, 'DeepSeek')
  assert.equal(summary.showBalance, true)
  assert.equal('showMonthTokens' in summary, false)
})

test('同模型不同 provider 分行；表里没有的模型标未定价并带 reason', () => {
  const state = emptyState()
  const now = Date.UTC(2026, 9, 30, 2, 0, 0)
  addRecord(state, { ts: now, provider: 'deepseek-account', model: 'deepseek-flash', input: 10_000, output: 1_000 })
  addRecord(state, { ts: now, provider: 'openrouter', model: 'my-private-model', input: 10_000, output: 1_000 })
  const summary = buildSummary(state, { budget: { amount: 0 }, showBalance: false }, now, {
    provider: 'unknown',
    amount: null,
    currency: 'CNY',
    status: 'unsupported',
    updatedAt: now,
  })
  assert.equal(summary.breakdown.models.length, 2)
  const official = summary.breakdown.models.find((row) => row.providerId === 'deepseek-official')
  const relay = summary.breakdown.models.find((row) => row.providerId === 'openrouter')
  assert.equal(official.priced, true)
  assert.equal(relay.priced, false)
  assert.equal(relay.cost, 0)
  assert.equal(relay.reason, 'no-model-price')
  assert.deepEqual(summary.cost.unpricedModels, ['openrouter:my-private-model'])
  assert.deepEqual(summary.cost.unpriced, [{
    modelId: 'my-private-model',
    providerId: 'openrouter',
    tokens: 11_000,
    requests: 1,
    reason: 'no-model-price',
  }])
})

test('旧 unknown 行在 provider 唯一时归因', () => {
  const state = emptyState()
  const now = Date.UTC(2026, 9, 30, 2, 0, 0)
  addRecord(state, { ts: now, provider: 'unknown', model: 'deepseek-flash', input: 10_000, output: 1_000 })
  const row = state.days['2026-10-30'].providers.unknown.models['deepseek-flash']
  row.cost = 0.04
  row.priced = true
  reattributeUnknown(
    state,
    new Map([['deepseek-flash', new Set(['deepseek-account'])]]),
  )
  assert.equal(state.days['2026-10-30'].providers.unknown, undefined)
  assert.equal(state.days['2026-10-30'].providers['deepseek-official'].models['deepseek-flash'].cost, 0.04)
})

test('选卡三级回退：active → recent → 记账 → 首卡', () => {
  const now = new Date(2026, 10, 1, 12, 0, 0).getTime()
  const state = emptyState()
  state.currentProvider = 'deepseek-official'
  const providers = [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
    { id: 'opencode-go', kind: 'subscription', currency: 'USD' },
    { id: 'zhipu', kind: 'api', currency: 'CNY' },
  ]
  // active 命中 → 用它
  assert.equal(buildSummary(state, { budgets: {} }, now, providers, 'opencode-go').currentProviderId, 'opencode-go')
  // active 缺失 → 用最近观测
  assert.equal(buildSummary(state, { budgets: {} }, now, providers, null, 'zhipu').currentProviderId, 'zhipu')
  // 两者都缺失 → 记账口径
  assert.equal(buildSummary(state, { budgets: {} }, now, providers).currentProviderId, 'deepseek-official')
  // 非法 id 逐级跳过，不抛错
  assert.equal(buildSummary(state, { budgets: {} }, now, providers, 'nope', 'nope2').currentProviderId, 'deepseek-official')
})

test('VM 回显归一化 activeProviderId，供 UI 直接选卡', () => {
  const now = new Date(2026, 10, 1, 12, 0, 0).getTime()
  const state = emptyState()
  state.currentProvider = 'tencent'
  const providers = [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
    { id: 'tencent', kind: 'api', currency: 'CNY' },
  ]
  // 宿主路由名 -> VM 回显归一化后的内部 id
  const summary = buildSummary(state, { budgets: {} }, now, providers, 'deepseek-account')
  assert.equal(summary.activeProviderId, 'deepseek-official')
  assert.equal(summary.currentProviderId, 'deepseek-official')
  // 未上报时回显 null，UI 自行兜底
  const bare = buildSummary(state, { budgets: {} }, now, providers)
  assert.equal(bare.activeProviderId, null)
  // 非法 id 同样回显 null
  const bad = buildSummary(state, { budgets: {} }, now, providers, 'not-a-provider')
  assert.equal(bad.activeProviderId, null)
})

test('选卡：宿主路由名与快照 id 不同字面时仍能命中（归一化回归）', () => {
  const now = new Date(2026, 10, 1, 12, 0, 0).getTime()
  const state = emptyState()
  state.currentProvider = 'tencent'
  const providers = [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
    { id: 'tencent', kind: 'api', currency: 'CNY' },
  ]
  // 宿主 modelSelection 报的是路由名 deepseek-account，快照归一化后是 deepseek-official
  const summary = buildSummary(state, { budgets: {} }, now, providers, 'deepseek-account')
  assert.equal(summary.currentProviderId, 'deepseek-official')
  assert.equal(summary.providers[0].id, 'deepseek-official')
  // deepseek / deepseek-official 两种写法都应命中
  assert.equal(buildSummary(state, { budgets: {} }, now, providers, 'deepseek').currentProviderId, 'deepseek-official')
  assert.equal(buildSummary(state, { budgets: {} }, now, providers, 'deepseek-official').currentProviderId, 'deepseek-official')
})

test('选卡：DSH 内置路由名 zai 归一到 zhipu，账本行并入订阅卡而非单独出 API 卡', () => {
  const now = new Date(2026, 10, 1, 12, 0, 0).getTime()
  const state = emptyState()
  addRecord(state, { ts: now, provider: 'zai', model: 'glm-5.4', input: 1000, cacheRead: 0, cacheWrite: 0, output: 100 })
  const providers = [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
    { id: 'zhipu', kind: 'subscription', currency: 'CNY' },
  ]
  const summary = buildSummary(state, { budgets: {} }, now, providers, 'zai')
  assert.equal(summary.activeProviderId, 'zhipu')
  assert.equal(summary.currentProviderId, 'zhipu')
  assert.equal(summary.providers.some((item) => item.id === 'zai'), false)
  const zhipu = summary.providers.find((item) => item.id === 'zhipu')
  assert.equal(zhipu.kind, 'subscription')
  assert.equal(zhipu.usage.todayTokens, 1100)
})

test('选卡三级回退：全空时回落首卡', () => {
  const now = new Date(2026, 10, 1, 12, 0, 0).getTime()
  const state = emptyState()
  state.currentProvider = 'not-exist'
  const summary = buildSummary(state, { budgets: {} }, now, [{ id: 'zhipu', kind: 'api', currency: 'CNY' }])
  assert.equal(summary.currentProviderId, 'zhipu')
})

test('首卡排序与选卡同源', () => {
  const now = new Date(2026, 10, 1, 12, 0, 0).getTime()
  const state = emptyState()
  state.currentProvider = 'deepseek-official'
  addRecord(state, { ts: now, provider: 'zhipu', model: 'glm-5.3', input: 1000, cacheRead: 0, cacheWrite: 0, output: 100 })
  const providers = [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
    { id: 'zhipu', kind: 'api', currency: 'CNY' },
  ]
  // 记账口径是 deepseek，但 active 指 zhipu → 首卡应是 zhipu
  const summary = buildSummary(state, { budgets: {} }, now, providers, 'zhipu')
  assert.equal(summary.currentProviderId, 'zhipu')
  assert.equal(summary.providers[0].id, 'zhipu')
})

test('_stale 剥离后以只读 stale 进 VM', () => {
  const now = new Date(2026, 10, 1, 12, 0, 0).getTime()
  const summary = buildSummary(emptyState(), { budgets: {} }, now, [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY', _stale: true },
    { id: 'zhipu', kind: 'api', currency: 'CNY' },
  ])
  const ds = summary.providers.find((p) => p.id === 'deepseek-official')
  const glm = summary.providers.find((p) => p.id === 'zhipu')
  assert.equal(ds.stale, true)
  assert.equal(glm.stale, false)
  // 内部字段不得泄漏到 VM
  assert.equal(ds._stale, undefined)
})

test('provider 归一化与展示名', () => {
  assert.equal(normalizeProvider('deepseek-account'), 'deepseek-official')
  assert.equal(normalizeProvider('glm'), 'zhipu')
  assert.equal(providerLabel('zhipu'), 'Zhipu AI')
  assert.equal(displayModel('glm-5.3'), 'GLM-5.3')
})

test('#44 已配置 provider 无消耗时补默认模型行（配置即可见）', () => {
  const now = new Date(2026, 10, 1, 12, 0, 0).getTime()
  // 已配置 DeepSeek（providerInfo），本月零消耗 → 补 deepseek-v4.1-flash 0 值行
  const summary = buildSummary(emptyState(), { budgets: {} }, now, [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
  ])
  const row = summary.breakdown.models.find((item) => item.modelId === 'deepseek-v4.1-flash')
  assert.notEqual(row, undefined)
  assert.equal(row.providerId, 'deepseek-official')
  assert.equal(row.cost, 0)
  assert.equal(row.requests, 0)
  // 有真实消耗行时不重复补（同模型去重）
  const state = emptyState()
  addRecord(state, { ts: now, provider: 'deepseek-account', model: 'deepseek-v4.1-flash', input: 100, cacheRead: 0, cacheWrite: 0, output: 1 })
  const summary2 = buildSummary(state, { budgets: {} }, now, [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
  ])
  assert.equal(summary2.breakdown.models.filter((item) => item.modelId === 'deepseek-v4.1-flash').length, 1)
  assert.equal(summary2.breakdown.models[0].requests, 1)
  // 未配置（providerInfo 空）→ 无补行
  const summary3 = buildSummary(emptyState(), { budgets: {} }, now, [])
  assert.deepEqual(summary3.breakdown.models, [])
})

test('repriceState 用日级 token 重算旧成本', () => {
  const state = emptyState()
  state.costVersion = 1
  state.days['2026-11-02'] = {
    providers: {
      'deepseek-official': { models: { 'deepseek-flash': { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 0, priced: true } } },
      unknown: { models: { 'deepseek-flash': { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 0, priced: true } } },
    },
  }
  const result = repriceState(state)
  assert.equal(result.repriced, true)
  assert.equal(state.costVersion, 4)
  // 00:00 走 DeepSeek 闲时价：1M 输入 = 1
  assert.equal(state.days['2026-11-02'].providers['deepseek-official'].models['deepseek-flash'].cost, 1)
  // unknown 行按模型前缀归因后同样可计价
  assert.equal(state.days['2026-11-02'].providers.unknown.models['deepseek-flash'].cost, 1)
  assert.equal(repriceState(state).repriced, false)
})

test('#49 已有真实模型行时不再补默认行（不同 id、同展示名）', () => {
  const now = new Date(2026, 10, 2, 10, 0, 0).getTime()
  const state = emptyState()
  addRecord(state, { ts: now, provider: 'deepseek-account', model: 'deepseek-flash', input: 128_000, cacheRead: 1_000_000, cacheWrite: 0, output: 8_000 })
  const summary = buildSummary(state, { budgets: {} }, now, [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
  ])
  const rows = summary.breakdown.models.filter((item) => item.providerId === 'deepseek-official')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].modelId, 'deepseek-flash')
  assert.equal(rows[0].requests, 1)
  assert.equal(rows[0].displayName, 'DeepSeek-V4.1-Flash')
})

test('月汇总：预算、剩余、按模型请求数', () => {
  const state = emptyState()
  const now = new Date(2026, 9, 31, 12, 0, 0).getTime()
  addRecord(state, { ts: now, provider: 'zhipu', model: 'glm-5.3', input: 300_000, cacheRead: 600_000, cacheWrite: 0, output: 44_000 })
  addRecord(state, { ts: now, provider: 'deepseek-account', model: 'deepseek-v4.1-flash', input: 108_000, cacheRead: 200_000, cacheWrite: 0, output: 16_000 })
  const summary = buildSummary(state, { budget: { amount: 3500 }, showBalance: true }, now, {
    provider: 'unknown',
    amount: null,
    currency: 'CNY',
    status: 'unsupported',
    updatedAt: now,
  })
  assert.equal(summary.month, '2026-10')
  assert.equal(summary.requests.month, 2)
  assert.equal(summary.breakdown.models.length, 2)
  assert.equal(summary.breakdown.models[0].requests, 1)
  // 无单 budget/balance 字段；legacy prefs.budget 不参与计算，未配置时统一按默认 100
  assert.equal(summary.budget, undefined)
  assert.equal(summary.balance, undefined)
  const deepseek = summary.providers.find((item) => item.id === 'deepseek-official')
  assert.equal(deepseek.budget.amount, 100)
  assert.ok(deepseek.budget.used > 0)
  assert.ok(deepseek.budget.remaining < 100)
  const zhipu = summary.providers.find((item) => item.id === 'zhipu')
  // registry 声明为订阅：不计价、不出预算（REQ-12）
  assert.equal(zhipu.kind, 'subscription')
  assert.equal(zhipu.budget, undefined)
  assert.equal(zhipu.usage.monthCost, 0)
  assert.equal(zhipu.canSubscribe, true)
  assert.equal(deepseek.canSubscribe, false)
  assert.equal(summary.tokens.total, 1_268_000)
  assert.equal(localDayKey(now), '2026-10-31')
})

test('订阅卡 monthEstimate 按当日目录价现算，与明细估算同口径（Issue #3）', () => {
  const state = emptyState()
  // 2026-11-24（周二）白天的两条订阅记录；日级估算固定按当日 00:00 闲时价
  const day = new Date(2026, 10, 24, 10, 0, 0).getTime()
  addRecord(state, { ts: day, provider: 'opencode-go', model: 'deepseek-v4.1-flash', input: 1_000_000, cacheRead: 2_000_000, cacheWrite: 0, output: 500_000 })
  addRecord(state, { ts: day, provider: 'zhipu', model: 'glm-5.3', input: 1_000_000, cacheRead: 2_000_000, cacheWrite: 0, output: 500_000 })
  // now 取工作日高峰时段：若误用 now 取价，deepseek 会按峰价翻倍成 6.08
  const now = new Date(2026, 10, 25, 10, 0, 0).getTime()
  const info = [
    { id: 'opencode-go', kind: 'subscription', currency: 'USD', windows: [] },
    { id: 'zhipu', kind: 'subscription', currency: 'CNY', windows: [] },
  ]
  const summary = buildSummary(state, { budgets: {} }, now, info)
  const oc = summary.providers.find((item) => item.id === 'opencode-go')
  const zhipu = summary.providers.find((item) => item.id === 'zhipu')
  // REQ-12 主口径不变：订阅行仍不计入 cost / 预算
  assert.equal(oc.usage.monthCost, 0)
  assert.equal(zhipu.usage.monthCost, 0)
  // opencode-go 声明 USD，而 deepseek 价目是 CNY（quote.mismatch）：不换算 → 不出估算（Issue #4）
  // glm-5.3 归属 zhipu / CNY，与 zhipu 自己的 8/2/28 价目一致 → 仍出 26
  assert.equal(oc.usage.monthEstimate, 0)
  assert.equal(zhipu.usage.monthEstimate, 26)
  // 与 /usage 明细估算完全同口径
  const usage = buildUsage(state, {}, 'all', now, info)
  assert.equal(usage.models.find((m) => m.providerId === 'opencode-go').estimatedCost, null)
  assert.equal(usage.models.find((m) => m.providerId === 'opencode-go').estimatedPriced, false)
  assert.equal(usage.totals.USD.cost, 0)
  assert.equal(usage.models.find((m) => m.providerId === 'zhipu').estimatedCost, 26)
})

test('币种不匹配的目录价不进订阅估算，USD 桶保持为空（Issue #4）', () => {
  const state = emptyState()
  const day = new Date(2026, 10, 24, 10, 0, 0).getTime()
  // glm-5.3 的价目是 CNY（zhipu 8/2/28），但 provider 是 USD 订阅：报价 mismatch，不可用
  addRecord(state, { ts: day, provider: 'opencode-go', model: 'glm-5.3', input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0 })
  const info = [{ id: 'opencode-go', kind: 'subscription', currency: 'USD', windows: [] }]
  const now = new Date(2026, 10, 25, 10, 0, 0).getTime()
  const usage = buildUsage(state, {}, 'all', now, info)
  const row = usage.models.find((m) => m.providerId === 'opencode-go')
  assert.equal(row.estimatedPriced, false)
  assert.equal(row.estimatedCost, null)
  // CNY 数字不得冒充 USD：桶里没有金额
  assert.equal(usage.totals.USD.cost, 0)
  assert.equal(usage.totals.USD.estimated, 0)
  assert.equal(buildSummary(state, {}, now, info).providers.find((item) => item.id === 'opencode-go').usage.monthEstimate, 0)
})

test('USD 订阅命中 USD 价目才出估算，且只进 USD 桶（Issue #4）', () => {
  const state = emptyState()
  const day = new Date(2026, 10, 24, 10, 0, 0).getTime()
  addRecord(state, { ts: day, provider: 'opencode-go', model: 'deepseek-v4.1-flash', input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0 })
  configurePricing({ overrides: { 'opencode-go:deepseek-v4.1-flash': { input: 2, output: 8, currency: 'USD' } } })
  try {
    const info = [{ id: 'opencode-go', kind: 'subscription', currency: 'USD', windows: [] }]
    const now = new Date(2026, 10, 25, 10, 0, 0).getTime()
    const usage = buildUsage(state, {}, 'all', now, info)
    const row = usage.models.find((m) => m.providerId === 'opencode-go')
    assert.equal(row.estimatedPriced, true)
    assert.equal(row.estimatedCost, 2)
    assert.equal(row.currency, 'USD')
    assert.equal(usage.totals.USD.cost, 2)
    assert.equal(usage.totals.CNY, undefined)
    assert.equal(buildSummary(state, {}, now, info).providers.find((item) => item.id === 'opencode-go').usage.monthEstimate, 2)
  } finally {
    resetPricingForTests()
  }
})

test('hide 模式：provider 与模型行整体不出现在 VM', () => {
  const state = emptyState()
  const now = new Date(2026, 9, 31, 12, 0, 0).getTime()
  addRecord(state, { ts: now, provider: 'zhipu', model: 'glm-5.3', input: 300_000, cacheRead: 0, cacheWrite: 0, output: 44_000 })
  addRecord(state, { ts: now, provider: 'deepseek-account', model: 'deepseek-v4.1-flash', input: 108_000, cacheRead: 0, cacheWrite: 0, output: 16_000 })
  const providers = [
    { id: 'zhipu', kind: 'subscription', currency: 'CNY', windows: [{ key: '5h', usedPercent: 10 }] },
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
  ]
  const summary = buildSummary(state, { billingModes: { zhipu: 'hide' } }, now, providers)
  assert.equal(summary.providers.some((item) => item.id === 'zhipu'), false)
  assert.equal(summary.breakdown.models.some((item) => item.providerId === 'zhipu'), false)
  assert.equal(summary.providers.length, 1)
})

test('provider 排序：当前 provider 置顶，其余按今日消耗降序', () => {
  const state = emptyState()
  const now = new Date(2026, 9, 31, 12, 0, 0).getTime()
  addRecord(state, { ts: now, provider: 'zhipu', model: 'glm-5.3', input: 900_000, cacheRead: 0, cacheWrite: 0, output: 44_000 })
  addRecord(state, { ts: now, provider: 'deepseek-account', model: 'deepseek-v4.1-flash', input: 100_000, cacheRead: 0, cacheWrite: 0, output: 16_000 })
  const summary = buildSummary(state, { budgets: {} }, now, [
    { id: 'zhipu', kind: 'subscription', currency: 'CNY', windows: [] },
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
  ])
  // 最后一条消息 provider 是 deepseek-account（当前 provider），置顶；zhipu 今日消耗更高排第二
  assert.equal(summary.providers[0].id, 'deepseek-official')
  assert.equal(summary.providers[1].id, 'zhipu')
})

test('#41 unknown 行按模型名前缀归因（#42 本月口径：上月不显示）', () => {
  const state = emptyState()
  // 上月（10 月）unknown 数据：本月看板不显示（#42）
  const lastMonth = new Date(2026, 9, 30, 12, 0, 0).getTime()
  addRecord(state, { ts: lastMonth, provider: 'unknown', model: 'deepseek-flash', input: 500_000, cacheRead: 0, cacheWrite: 0, output: 10_000 })
  // 本月（11 月 1 日）unknown 数据：归因到 deepseek-official 后显示
  const now = new Date(2026, 10, 1, 12, 0, 0).getTime()
  addRecord(state, { ts: now, provider: 'unknown', model: 'deepseek-flash', input: 100_000, cacheRead: 0, cacheWrite: 0, output: 1_000 })
  const summary = buildSummary(state, { budgets: {} }, now, [])
  const rows = summary.breakdown.models.filter((item) => item.modelId === 'deepseek-flash')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].providerId, 'deepseek-official')
  assert.equal(rows[0].input, 100_000)
  const deepseek = summary.providers.find((item) => item.id === 'deepseek-official')
  assert.equal(deepseek.usage.todayTokens, 101_000)
  // 无前缀的 unknown 模型保持不可见
  addRecord(state, { ts: now, provider: 'unknown', model: 'mystery-model', input: 1000, cacheRead: 0, cacheWrite: 0, output: 1 })
  const summary2 = buildSummary(state, { budgets: {} }, now, [])
  assert.equal(summary2.breakdown.models.some((item) => item.modelId === 'mystery-model'), false)
})

test('预算：未配置默认 100，显式 0 才是未设置', () => {
  const now = new Date(2026, 10, 2, 12, 0, 0).getTime()
  const providers = [{ id: 'deepseek-official', kind: 'api', currency: 'CNY' }]
  const empty = buildSummary(emptyState(), { budgets: {} }, now, providers)
  assert.equal(empty.providers[0].budget.amount, 100)
  assert.equal(empty.providers[0].budget.state, 'ok')

  const explicit = buildSummary(emptyState(), { budgets: { 'deepseek-official': { amount: 0, currency: 'CNY' } } }, now, providers)
  assert.equal(explicit.providers[0].budget.amount, 0)
  assert.equal(explicit.providers[0].budget.state, 'unset')

  const configured = buildSummary(emptyState(), { budgets: { 'deepseek-official': { amount: 50, currency: 'CNY' } } }, now, providers)
  assert.equal(configured.providers[0].budget.amount, 50)
})

test('预算：legacy prefs.budget 不再参与计算', () => {
  const now = new Date(2026, 10, 2, 12, 0, 0).getTime()
  const summary = buildSummary(emptyState(), { budget: { amount: 3500, currency: 'CNY' } }, now, [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY' },
  ])
  assert.equal(summary.providers[0].budget.amount, 100)
})

test('预算：币种以 provider 当前币种为准', () => {
  const now = new Date(2026, 10, 2, 12, 0, 0).getTime()
  const summary = buildSummary(emptyState(), { budgets: { openrouter: { amount: 20, currency: 'USD' } } }, now, [
    { id: 'openrouter', kind: 'api', currency: 'CNY' },
  ])
  assert.equal(summary.providers[0].budget.currency, 'CNY')
})

test('kind 判定优先级：prefs > 快照 mode > providerKinds > 快照 kind', () => {
  const state = { providerKinds: { zhipu: 'subscription' } }
  const prefs = { billingModes: {} }
  assert.equal(resolveProviderKind(state, prefs, 'zhipu', { kind: 'api', mode: 'api' }), 'api')
  assert.equal(resolveProviderKind(state, { billingModes: { zhipu: 'api' } }, 'zhipu', { kind: 'subscription', mode: 'subscription' }), 'api')
  assert.equal(resolveProviderKind(state, prefs, 'zhipu', { kind: 'api', mode: 'unknown' }), 'subscription')
  assert.equal(resolveProviderKind({ providerKinds: {} }, prefs, 'zhipu', { kind: 'subscription', mode: 'unknown' }), 'subscription')
  assert.equal(resolveProviderKind({ providerKinds: {} }, prefs, 'deepseek-official', { kind: 'api', mode: 'unknown' }), 'api')
})

test('stampProviderKinds 只固化确定形态，unknown 不覆盖', () => {
  const state = emptyState()
  assert.equal(stampProviderKinds(state, [{ id: 'zhipu', mode: 'unknown' }]), false)
  assert.equal(state.providerKinds.zhipu, undefined)
  assert.equal(stampProviderKinds(state, [{ id: 'zhipu', mode: 'subscription' }]), true)
  assert.equal(state.providerKinds.zhipu, 'subscription')
  assert.equal(stampProviderKinds(state, [{ id: 'zhipu', mode: 'subscription' }]), false)
})

test('订阅 provider 不进计价链：cost=0、priced=subscription', () => {
  const state = emptyState()
  const now = Date.UTC(2026, 9, 30, 2, 0, 0)
  addRecord(state, { ts: now, provider: 'zhipu', model: 'glm-5.3', input: 1_000_000, output: 1_000_000 })
  const row = state.days['2026-10-30'].providers.zhipu.models['glm-5.3']
  assert.equal(row.priced, 'subscription')
  assert.equal(row.cost, 0)
  // 显式声明为按量后再来一条同模型记录：进入计价链（形态判定优先于历史值）
  addRecord(state, { ts: now + 1000, provider: 'zhipu', model: 'glm-5.3', input: 1_000_000, output: 0 }, () => 'api')
  assert.equal(row.priced, true)
  assert.ok(row.cost > 0)
})

test('零消耗行标 empty，UI 才能显示 —（与真缺价区分）', () => {
  const state = emptyState()
  const now = Date.UTC(2026, 9, 30, 2, 0, 0)
  addRecord(state, { ts: now, provider: 'deepseek-account', model: 'deepseek-flash', input: 0, output: 0 })
  const row = state.days['2026-10-30'].providers['deepseek-official'].models['deepseek-flash']
  assert.equal(row.priced, 'empty')
  const summary = buildSummary(state, { budgets: {} }, now, [])
  assert.equal(summary.breakdown.models[0].priced, 'empty')
})

test('kind 兜底走 registry：无快照时 zhipu=subscription、tencent=api', () => {
  const state = emptyState()
  const prefs = { billingModes: {} }
  assert.equal(resolveProviderKind(state, prefs, 'zhipu', undefined), 'subscription')
  assert.equal(resolveProviderKind(state, prefs, 'tencent', undefined), 'api')
  assert.equal(resolveProviderKind(state, prefs, 'ollama', undefined), 'api')
  // meta.kind 不再作为证据；只有 mode 生效
  assert.equal(resolveProviderKind(state, prefs, 'tencent', { kind: 'subscription', mode: 'unknown' }), 'api')
  assert.equal(resolveProviderKind(state, prefs, 'tencent', { kind: 'api', mode: 'subscription' }), 'subscription')
  // prefs 显式覆盖最高优先
  assert.equal(resolveProviderKind(state, { billingModes: { zhipu: 'api' } }, 'zhipu', { mode: 'subscription' }), 'api')
})

test('repriceUnpriced 只补 priced=false，unknown 按 owner 归因', () => {
  const state = emptyState()
  const buckets = {
    providers: {
      tencent: {
        models: {
          'deepseek-flash': { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 0, priced: false, reason: 'no-model-price' },
          'my-private-model': { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 0, priced: false, reason: 'no-model-price' },
          'deepseek-v4-pro': { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 99, priced: true },
        },
      },
      unknown: {
        models: {
          'glm-5.3': { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, requests: 0, cost: 0, priced: 'empty' },
        },
      },
      zhipu: {
        models: {
          'glm-5.3': { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 0, priced: false },
        },
      },
    },
  }
  state.days['2026-11-02'] = buckets
  const result = repriceUnpriced(state, {})
  assert.equal(result.rows, 1)
  assert.equal(result.skipped['no-price'], 1)
  assert.equal(result.skipped.kind, 1)
  const models = state.days['2026-11-02'].providers.tencent.models
  assert.equal(models['deepseek-flash'].priced, true)
  assert.equal(models['deepseek-flash'].reason, undefined)
  assert.ok(models['deepseek-flash'].cost > 0)
  // 已计价行不被改写
  assert.equal(models['deepseek-v4-pro'].cost, 99)
  // 订阅行保持 false（kind 跳过），不会被补成按量费用
  assert.equal(state.days['2026-11-02'].providers.zhipu.models['glm-5.3'].priced, false)
  // 幂等：再跑一次没有可补的
  assert.equal(repriceUnpriced(state, {}).rows, 0)
})

test('币种不匹配：USD provider 命中 CNY 价目时判未定价', () => {
  const now = new Date(2026, 10, 2, 10, 0, 0).getTime()
  const state = emptyState()
  addRecord(state, { ts: now, provider: 'openrouter', model: 'deepseek-flash', input: 1_000_000, output: 0 })
  const row = state.days[localDayKey(now)].providers.openrouter.models['deepseek-flash']
  assert.equal(row.priced, false)
  assert.equal(row.cost, 0)
  assert.equal(row.reason, 'currency-mismatch')
})

test('repriceUnpriced 遇到币种不符：保持未定价并计入 skipped.currency', () => {
  const state = emptyState()
  state.days['2026-11-02'] = {
    providers: {
      openrouter: { models: { 'deepseek-flash': { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 3, priced: false } } },
    },
  }
  const result = repriceUnpriced(state, {})
  assert.equal(result.rows, 0)
  assert.equal(result.skipped.currency, 1)
  const row = state.days['2026-11-02'].providers.openrouter.models['deepseek-flash']
  assert.equal(row.priced, false)
  assert.equal(row.cost, 3)
  assert.equal(row.reason, 'currency-mismatch')
})

test('repriceState 保留订阅行与零消耗行，币种不符判未定价', () => {
  const state = emptyState()
  state.costVersion = 1
  state.days['2026-11-02'] = {
    providers: {
      zhipu: { models: { 'glm-5.3': { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 0, priced: 'subscription' } } },
      openrouter: { models: { 'deepseek-flash': { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 12, priced: true } } },
      'deepseek-official': { models: { 'deepseek-flash': { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1, cost: 0, priced: 'empty' } } },
    },
  }
  const result = repriceState(state)
  assert.equal(result.repriced, true)
  const zhipu = state.days['2026-11-02'].providers.zhipu.models['glm-5.3']
  assert.equal(zhipu.priced, 'subscription')
  assert.equal(zhipu.cost, 0)
  const openrouter = state.days['2026-11-02'].providers.openrouter.models['deepseek-flash']
  assert.equal(openrouter.priced, false)
  assert.equal(openrouter.cost, 0)
  assert.equal(openrouter.reason, 'currency-mismatch')
  const empty = state.days['2026-11-02'].providers['deepseek-official'].models['deepseek-flash']
  assert.equal(empty.priced, 'empty')
  assert.equal(empty.cost, 0)
})

test('Qwen 国际站（USD 快照）：命中央行价目同样判未定价', () => {
  configurePricing({ currencyOf: (id) => (id === 'qwen' ? 'USD' : 'CNY') })
  try {
    const now = new Date(2026, 10, 2, 10, 0, 0).getTime()
    const state = emptyState()
    addRecord(state, { ts: now, provider: 'qwen', model: 'glm-5.3', input: 1_000_000, output: 0 })
    const row = state.days[localDayKey(now)].providers.qwen.models['glm-5.3']
    assert.equal(row.priced, false)
    assert.equal(row.cost, 0)
    assert.equal(row.reason, 'currency-mismatch')
  } finally {
    resetPricingForTests()
  }
})

test('自定义 provider：本地 CNY 用量保留，余额 USD 用 balance.currency 显示', () => {
  const now = new Date(2026, 11, 14, 10, 0, 0).getTime()
  const state = emptyState()
  addRecord(state, { ts: now, provider: 'acme-gateway', model: 'deepseek-flash', input: 1_000_000, output: 0 })
  const summary = buildSummary(state, {}, now, [{
    id: 'acme-gateway',
    name: 'Acme Gateway',
    kind: 'api',
    currency: 'CNY',
    balance: { amount: 6.57, currency: 'USD', status: 'ok', updatedAt: now },
  }])
  const acme = summary.providers.find((item) => item.id === 'acme-gateway')
  assert.equal(acme.currency, 'CNY')
  assert.equal(acme.balance.currency, 'USD')
  assert.equal(acme.balance.amount, 6.57)
  assert.ok(acme.usage.monthTokens > 0)
  assert.ok(acme.usage.monthCost > 0)
})

test('自定义 provider：配置已删除（activeIds 不含）后历史行不建卡、不汇总', () => {
  const now = new Date(2026, 11, 31, 10, 0, 0).getTime()
  const state = emptyState()
  addRecord(state, { ts: now, provider: 'toto', model: 'gpt-6.3-astra', input: 1_000_000, output: 0 })
  const registry = { accounts: [], byId: {}, derivedIds: [], skips: [], activeIds: ['tencent', 'apinode'], ok: true }
  const summary = buildSummary(state, {}, now, [], null, null, registry)
  assert.equal(summary.providers.some((item) => item.id === 'toto'), false)
  assert.equal(summary.breakdown.models.some((row) => row.providerId === 'toto'), false)
  const usage = buildUsage(state, {}, 'all', now, [], registry)
  assert.equal(usage.models.some((row) => row.providerId === 'toto'), false)
  // 同名路由恢复配置后，历史行重新可见
  const restored = buildSummary(state, {}, now, [], null, null, { ...registry, activeIds: ['tencent', 'apinode', 'toto'] })
  assert.equal(restored.providers.some((item) => item.id === 'toto'), true)
})

test('自定义 provider：活跃但无快照仍建卡；内置 family 无 activeIds 也保持可见', () => {
  const now = new Date(2026, 11, 31, 10, 0, 0).getTime()
  const state = emptyState()
  addRecord(state, { ts: now, provider: 'tencent', model: 'deepseek-v4.1-flash', input: 1_000_000, output: 0 })
  addRecord(state, { ts: now, provider: 'zhipu', model: 'glm-5.3', input: 1_000_000, output: 0 })
  const registry = { accounts: [], byId: {}, derivedIds: [], skips: [], activeIds: ['tencent'], ok: true }
  const summary = buildSummary(state, {}, now, [], null, null, registry)
  assert.equal(summary.providers.some((item) => item.id === 'tencent'), true)
  assert.equal(summary.providers.some((item) => item.id === 'zhipu'), true)
})

test('自定义 provider：registry 无 activeIds / ok=false 时保持兼容展示', () => {
  const now = new Date(2026, 11, 31, 10, 0, 0).getTime()
  const state = emptyState()
  addRecord(state, { ts: now, provider: 'toto', model: 'gpt-6.3-astra', input: 1_000_000, output: 0 })
  const legacy = { accounts: [], byId: {}, derivedIds: [], skips: [], ok: false }
  assert.equal(buildSummary(state, {}, now, [], null, null, legacy).providers.some((item) => item.id === 'toto'), true)
})

test('SummaryVM 透传 showPill / showSidebarQuota / sidebarQuotaMode，缺省为 true / true / all', () => {
  const now = new Date(2026, 11, 14, 10, 0, 0).getTime()
  const state = emptyState()
  const build = (prefs) => buildSummary(state, prefs, now, [])
  const fallback = build(undefined)
  assert.equal(fallback.showPill, true)
  assert.equal(fallback.showSidebarQuota, true)
  assert.equal(fallback.sidebarQuotaMode, 'all')
  assert.equal(fallback.showBalance, true)

  const custom = build({ showBalance: false, showPill: false, showSidebarQuota: true, sidebarQuotaMode: 'api' })
  assert.equal(custom.showBalance, false)
  assert.equal(custom.showPill, false)
  assert.equal(custom.showSidebarQuota, true)
  assert.equal(custom.sidebarQuotaMode, 'api')

  const subscription = build({ showPill: true, showSidebarQuota: false, sidebarQuotaMode: 'subscription' })
  assert.equal(subscription.showPill, true)
  assert.equal(subscription.showSidebarQuota, false)
  assert.equal(subscription.sidebarQuotaMode, 'subscription')
})

test('SummaryVM 兜底：两者皆 false 归一 showPill = true；非法 sidebarQuotaMode 回落 all', () => {
  const now = new Date(2026, 11, 14, 10, 0, 0).getTime()
  const state = emptyState()
  const summary = buildSummary(state, { showPill: false, showSidebarQuota: false, sidebarQuotaMode: 'bogus' }, now, [])
  assert.equal(summary.showPill, true)
  assert.equal(summary.showSidebarQuota, false)
  assert.equal(summary.sidebarQuotaMode, 'all')
})

// ---------------------------------------------------------------------------
// 多账号：AccountRegistry 契约（与 src/accounts.js 同形，测试内手写避免依赖）
// ---------------------------------------------------------------------------
const accountRegistry = (accounts) => {
  const byId = Object.fromEntries(accounts.map((account) => [account.id, account]))
  return Object.freeze({
    accounts: Object.freeze(accounts.map((account) => Object.freeze(account))),
    byId: Object.freeze(byId),
    derivedIds: Object.freeze(accounts.filter((account) => account.primary === false).map((account) => account.id)),
    skips: Object.freeze([]),
  })
}
const DERIVED = accountRegistry([
  { id: 'opencode-go', family: 'opencode-go', primary: true },
  { id: 'opencode-go2', family: 'opencode-go', primary: false },
  { id: 'zhipu', family: 'zhipu', primary: true },
])
// opencode-go 家族默认订阅（canBeSubscription=true）；显式 api 才能产出预算 / 计费行
const API_MODE = { billingModes: { 'opencode-go': 'api' } }

test('resolveProviderKind 多账号：显式 billingModes 账号键优先于 family 键，派生无证据落 api', () => {
  const state = { providerKinds: {} }
  // 账号键 > family 键
  assert.equal(
    resolveProviderKind(state, { billingModes: { 'opencode-go2': 'api', 'opencode-go': 'subscription' } }, 'opencode-go2', undefined, DERIVED),
    'api',
  )
  // 只有 family 键时派生账号继承
  assert.equal(
    resolveProviderKind(state, { billingModes: { 'opencode-go': 'api' } }, 'opencode-go2', { mode: 'subscription' }, DERIVED),
    'api',
  )
  // 派生账号：当前快照 mode（含同进程 stale 保留的正向证据）优先于「落 api」
  assert.equal(
    resolveProviderKind(state, { billingModes: {} }, 'opencode-go2', { mode: 'subscription', _stale: true }, DERIVED),
    'subscription',
  )
  assert.equal(
    resolveProviderKind(state, { billingModes: {} }, 'opencode-go2', { mode: 'unknown' }, DERIVED),
    'api',
  )
})

test('resolveProviderKind 多账号：派生账号忽略持久化 providerKinds，主账号保留原 stamp 链', () => {
  const state = { providerKinds: { 'opencode-go2': 'subscription', zhipu: 'api' } }
  // 历史遗留的派生 stamp 不参与判定 → 无快照证据落 api
  assert.equal(resolveProviderKind(state, { billingModes: {} }, 'opencode-go2', undefined, DERIVED), 'api')
  assert.equal(resolveProviderKind(state, { billingModes: {} }, 'opencode-go2', { mode: 'unknown' }, DERIVED), 'api')
  // 主账号继续沿用 stamp
  assert.equal(resolveProviderKind(state, { billingModes: {} }, 'zhipu', undefined, DERIVED), 'api')
  // 主账号无 stamp 时走 registry family 兜底
  assert.equal(resolveProviderKind({ providerKinds: {} }, { billingModes: {} }, 'zhipu', undefined, DERIVED), 'subscription')
  // 非派生 unknown id 的 registry 兜底仍按 family（未知 → api）
  assert.equal(resolveProviderKind({ providerKinds: {} }, { billingModes: {} }, 'tencent', undefined, DERIVED), 'api')
  // 派生账号显式 api 可覆盖快照的 subscription
  assert.equal(
    resolveProviderKind(state, { billingModes: { 'opencode-go2': 'api' } }, 'opencode-go2', { mode: 'subscription' }, DERIVED),
    'api',
  )
})

test('stampProviderKinds 跳过 registry.derivedIds，主账号照常固化', () => {
  const state = emptyState()
  const changed = stampProviderKinds(state, [
    { id: 'opencode-go2', mode: 'subscription' },
    { id: 'opencode-go', mode: 'subscription' },
    { id: 'zhipu', mode: 'api' },
  ], DERIVED)
  assert.equal(changed, true)
  assert.equal(state.providerKinds['opencode-go2'], undefined)
  assert.equal(state.providerKinds['opencode-go'], 'subscription')
  assert.equal(state.providerKinds.zhipu, 'api')
  assert.equal(stampProviderKinds(state, [{ id: 'opencode-go2', mode: 'subscription' }], DERIVED), false)
})

test('SummaryVM 多账号：family / accountIndex 只读编号稳定，主账号为 1', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0).getTime()
  const state = emptyState()
  const info = [
    { id: 'opencode-go', name: 'OpenCode Go', kind: 'subscription', currency: 'USD' },
    { id: 'opencode-go2', family: 'opencode-go', name: 'OpenCode Go 2', kind: 'subscription', currency: 'USD' },
    { id: 'zhipu', kind: 'subscription', currency: 'CNY' },
  ]
  const summary = buildSummary(state, { budgets: {} }, now, info, 'opencode-go2', null, DERIVED)
  const byId = Object.fromEntries(summary.providers.map((item) => [item.id, item]))
  assert.equal(byId['opencode-go'].family, 'opencode-go')
  assert.equal(byId['opencode-go'].accountIndex, 1)
  assert.equal(byId['opencode-go2'].family, 'opencode-go')
  assert.equal(byId['opencode-go2'].accountIndex, 2)
  assert.equal(byId.zhipu.family, 'zhipu')
  assert.equal(byId.zhipu.accountIndex, 1)
  assert.equal(summary.currentProviderId, 'opencode-go2')
  assert.equal(summary.activeProviderId, 'opencode-go2')
  // 无 registry 时仍给出 family = id、accountIndex = 1（主账号零回归）
  const plain = buildSummary(emptyState(), { budgets: {} }, now, [{ id: 'zhipu', kind: 'subscription', currency: 'CNY' }])
  assert.equal(plain.providers[0].family, 'zhipu')
  assert.equal(plain.providers[0].accountIndex, 1)
})

test('SummaryVM 多账号：派生 id 字典序早于 family 时主账号仍为 1，派生从 2 稳定编号', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0).getTime()
  // 'opencode-go-alt' < 'opencode-go2' < 'opencode-go' 的字典序对照：
  // 'opencode-go' 是 family id，任意用户路由 id（如 'opencode-go-alt'）可排在它前面。
  const registry = accountRegistry([
    { id: 'opencode-go', family: 'opencode-go', primary: true },
    { id: 'opencode-go-alt', family: 'opencode-go', primary: false },
    { id: 'opencode-go2', family: 'opencode-go', primary: false },
  ])
  const info = [
    { id: 'opencode-go', kind: 'subscription', currency: 'USD' },
    { id: 'opencode-go-alt', family: 'opencode-go', kind: 'subscription', currency: 'USD' },
    { id: 'opencode-go2', family: 'opencode-go', kind: 'subscription', currency: 'USD' },
  ]
  const summary = buildSummary(emptyState(), { budgets: {} }, now, info, null, null, registry)
  const byId = Object.fromEntries(summary.providers.map((item) => [item.id, item]))
  // 主账号固定 1（不受 'opencode-go-alt' 字典序影响）
  assert.equal(byId['opencode-go'].accountIndex, 1)
  // 其余派生账号按 id 稳定排序，从 2 开始
  assert.equal(byId['opencode-go-alt'].accountIndex, 2)
  assert.equal(byId['opencode-go2'].accountIndex, 3)
  // 主账号切到选卡也不改变序号
  const activeDerived = buildSummary(emptyState(), { budgets: {} }, now, info, 'opencode-go-alt', null, registry)
  const activeById = Object.fromEntries(activeDerived.providers.map((item) => [item.id, item]))
  assert.equal(activeById['opencode-go'].accountIndex, 1)
  assert.equal(activeById['opencode-go-alt'].accountIndex, 2)
})

test('SummaryVM 多账号：billingModes hide 账号键与 family 键均生效', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0).getTime()
  const info = [
    { id: 'opencode-go', kind: 'subscription', currency: 'USD' },
    { id: 'opencode-go2', family: 'opencode-go', kind: 'subscription', currency: 'USD' },
    { id: 'zhipu', kind: 'subscription', currency: 'CNY' },
  ]
  const hideAccount = buildSummary(emptyState(), { billingModes: { 'opencode-go2': 'hide' }, budgets: {} }, now, info, null, null, DERIVED)
  assert.deepEqual(hideAccount.providers.map((p) => p.id).sort(), ['opencode-go', 'zhipu'])
  // family 键 hide 覆盖同 family 全部账号（含主账号）
  const hideFamily = buildSummary(emptyState(), { billingModes: { 'opencode-go': 'hide' }, budgets: {} }, now, info, null, null, DERIVED)
  assert.deepEqual(hideFamily.providers.map((p) => p.id), ['zhipu'])
  // usage 通道同口径
  const state = emptyState()
  const day = new Date(2026, 11, 14, 10, 0, 0).getTime()
  addRecord(state, { ts: day, provider: 'opencode-go2', model: 'deepseek-v4.1-flash', input: 1_000_000, output: 0 })
  const usage = buildUsage(state, { billingModes: { 'opencode-go': 'hide' } }, 'all', now, info, DERIVED)
  assert.equal(usage.models.some((m) => m.providerId === 'opencode-go2'), false)
})

test('SummaryVM 多账号：providerCurrency / budgets 账号键优先，family 键回退', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0).getTime()
  const info = [
    { id: 'opencode-go', kind: 'subscription', currency: 'USD' },
    { id: 'opencode-go2', family: 'opencode-go', kind: 'subscription', currency: 'USD' },
    { id: 'zhipu', kind: 'api', currency: 'CNY' },
  ]
  // 账号键 > family 键：派生账号自行声明 CNY，主账号仍 USD
  const perAccount = buildSummary(emptyState(), {
    providerCurrency: { 'opencode-go2': 'CNY', 'opencode-go': 'USD' },
    budgets: {},
  }, now, info, null, null, DERIVED)
  const byId = Object.fromEntries(perAccount.providers.map((item) => [item.id, item]))
  assert.equal(byId['opencode-go2'].currency, 'CNY')
  assert.equal(byId['opencode-go2'].currencySource, 'prefs')
  assert.equal(byId['opencode-go'].currency, 'USD')
  // 只写 family 键：派生账号回退
  const byFamily = buildSummary(emptyState(), {
    providerCurrency: { 'opencode-go': 'CNY' },
    budgets: {},
  }, now, info, null, null, DERIVED)
  assert.equal(byFamily.providers.find((item) => item.id === 'opencode-go2').currency, 'CNY')
  assert.equal(byFamily.providers.find((item) => item.id === 'opencode-go').currency, 'CNY')
  // 无声明时回退到 family 的 registry 币种（opencode-go = USD）
  const registryDefault = buildSummary(emptyState(), { budgets: {} }, now, info, null, null, DERIVED)
  assert.equal(registryDefault.providers.find((item) => item.id === 'opencode-go2').currency, 'USD')
})

test('SummaryVM 多账号：budgets 账号键 > family 键，且仅 api 生成', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0).getTime()
  const registry = accountRegistry([
    { id: 'opencode-go', family: 'opencode-go', primary: true },
    { id: 'opencode-go2', family: 'opencode-go', primary: false },
  ])
  const info = [
    { id: 'opencode-go', kind: 'api', currency: 'USD' },
    { id: 'opencode-go2', family: 'opencode-go', kind: 'api', currency: 'USD' },
  ]
  // 账号键独立预算；未写的派生账号回退 family 键；主账号用 family 键
  const summary = buildSummary(emptyState(), {
    ...API_MODE,
    budgets: { 'opencode-go': { amount: 100 }, 'opencode-go2': { amount: 25 } },
  }, now, info, null, null, registry)
  const byId = Object.fromEntries(summary.providers.map((item) => [item.id, item]))
  assert.equal(byId['opencode-go'].budget.amount, 100)
  assert.equal(byId['opencode-go2'].budget.amount, 25)

  // 只写 family 键：派生账号回退 family 键
  const fallback = buildSummary(emptyState(), { ...API_MODE, budgets: { 'opencode-go': { amount: 100 } } }, now, info, null, null, registry)
  assert.equal(fallback.providers.find((item) => item.id === 'opencode-go2').budget.amount, 100)

  // 显式 0 也是账号级声明：不被 family 键覆盖
  const zero = buildSummary(emptyState(), {
    ...API_MODE,
    budgets: { 'opencode-go': { amount: 100 }, 'opencode-go2': { amount: 0 } },
  }, now, info, null, null, registry)
  assert.equal(zero.providers.find((item) => item.id === 'opencode-go2').budget.amount, 0)
  assert.equal(zero.providers.find((item) => item.id === 'opencode-go2').budget.state, 'unset')

  // 订阅账号不出预算
  const sub = buildSummary(
    emptyState(),
    { budgets: { 'opencode-go2': { amount: 25 } } },
    now,
    [{ id: 'opencode-go2', family: 'opencode-go', kind: 'subscription', mode: 'subscription', currency: 'USD' }],
    null,
    null,
    registry,
  )
  assert.equal(sub.providers[0].kind, 'subscription')
  assert.equal(sub.providers[0].budget, undefined)
})

test('SummaryVM 多账号：派生账号不补默认模型占位行，主账号照旧', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0).getTime()
  // zhipu 主账号默认 glm-5.3；派生账号挂同 family 不应补 glm-5.3
  const registry = accountRegistry([
    { id: 'zhipu', family: 'zhipu', primary: true },
    { id: 'zhipu2', family: 'zhipu', primary: false },
  ])
  const summary = buildSummary(emptyState(), { budgets: {} }, now, [
    { id: 'zhipu', kind: 'subscription', currency: 'CNY' },
    { id: 'zhipu2', family: 'zhipu', kind: 'subscription', currency: 'CNY' },
  ], null, null, registry)
  const modelRows = summary.breakdown.models.map((row) => `${row.providerId}:${row.modelId}`)
  assert.equal(modelRows.includes('zhipu:glm-5.3'), true)
  assert.equal(modelRows.includes('zhipu2:glm-5.3'), false)
  // 派生账号按 family 归属，可订阅
  const derived = summary.providers.find((item) => item.id === 'zhipu2')
  assert.equal(derived.family, 'zhipu')
  assert.equal(derived.accountIndex, 2)
})

test('buildUsage 多账号：账号 registry 驱动 family 回退（币种 / 形态 / 隐藏）', () => {
  const state = emptyState()
  const now = new Date(2026, 11, 15, 10, 0, 0).getTime()
  const day = new Date(2026, 11, 14, 10, 0, 0).getTime()
  addRecord(state, { ts: day, provider: 'opencode-go2', model: 'deepseek-v4.1-flash', input: 1_000_000, output: 0 }, () => 'api')
  const info = [
    { id: 'opencode-go2', family: 'opencode-go', kind: 'api', currency: 'USD' },
  ]
  // 历史行带 CNY 币种：切到 USD 时不展示（同主账号口径）
  const usage = buildUsage(state, API_MODE, 'all', now, info, DERIVED)
  assert.equal(usage.models.some((item) => item.providerId === 'opencode-go2'), false)
  // 声明为 CNY 时行可见；币种来自账号键（优先于 family 键）
  const declaredAccount = buildUsage(state, { ...API_MODE, providerCurrency: { 'opencode-go2': 'CNY', 'opencode-go': 'USD' } }, 'all', now, info, DERIVED)
  const row = declaredAccount.models.find((item) => item.providerId === 'opencode-go2')
  assert.notEqual(row, undefined)
  assert.equal(row.kind, 'api')
  assert.equal(row.currency, 'CNY')
  assert.equal(row.currencySource, 'prefs')
  // 只写 family 键：派生账号回退 family 键
  const declared = buildUsage(state, { ...API_MODE, providerCurrency: { 'opencode-go': 'CNY' } }, 'all', now, info, DERIVED)
  assert.equal(declared.models.find((item) => item.providerId === 'opencode-go2').currency, 'CNY')
  // 无声明时按 family registry 币种（opencode-go = USD）
  const registryDefault = buildUsage(state, API_MODE, 'all', now, [{ id: 'opencode-go2', family: 'opencode-go', kind: 'api', currency: 'USD' }], DERIVED)
  assert.equal(registryDefault.totals.USD !== undefined, true)
  assert.equal(registryDefault.totals.CNY, undefined)
  // 持久化 stamp 不把派生账号判成订阅（即使快照/历史说 subscription）
  const stamped = buildUsage(
    { ...state, providerKinds: { 'opencode-go2': 'subscription' } },
    API_MODE, 'all', now,
    [{ id: 'opencode-go2', family: 'opencode-go', kind: 'subscription', mode: 'unknown', currency: 'CNY' }],
    DERIVED,
  )
  const stampedRow = stamped.models.find((item) => item.providerId === 'opencode-go2')
  assert.equal(stampedRow.kind, 'api')
  assert.equal(stampedRow.billable, true)
  // 但如果快照 mode=subscription（当前正向证据）仍按订阅
  const snapshot = buildUsage(
    { ...state, providerKinds: {} },
    { billingModes: {} }, 'all', now,
    [{ id: 'opencode-go2', family: 'opencode-go', kind: 'subscription', mode: 'subscription', currency: 'CNY' }],
    DERIVED,
  )
  assert.equal(snapshot.models.find((item) => item.providerId === 'opencode-go2').kind, 'subscription')
  assert.equal(snapshot.models.find((item) => item.providerId === 'opencode-go2').cost, 0)
})
