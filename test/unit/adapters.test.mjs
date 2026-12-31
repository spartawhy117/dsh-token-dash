import test from 'node:test'
import assert from 'node:assert/strict'
import { discoverAccounts, logAdapterEvents, logAdapterFailures, missSignature, parseGlmQuota, parseKimiQuota, parseOpenRouterCredits, parseOpenRouterKey, readCustomBalances, readProviders, readSubscriptions, resetRegionPins, toSnapshot } from '../../src/adapters.js'
import { parseCommandCodeCredits, parseOpenCodeUsage } from '../../src/quota-sources.js'
import { emptyState, stampProviderKinds } from '../../src/core.js'

test('withHostTimeout：永不 resolve 的 promise 超时抛 HostTimeoutError', async () => {
  const { withHostTimeout, errorDetail } = await import('../../src/adapters.js')
  const never = new Promise(() => {})
  await assert.rejects(
    () => withHostTimeout(never, 'test.never'),
    (error) => {
      assert.equal(error.name, 'HostTimeout')
      return true
    },
  )
  // 归类为 host-timeout，与普通 timeout / network 区分
  const hostError = new Error('host-timeout:test')
  hostError.name = 'HostTimeout'
  assert.equal(errorDetail(hostError).kind, 'host-timeout')
})

test('withHostTimeout：正常 resolve 不受影响', async () => {
  const { withHostTimeout } = await import('../../src/adapters.js')
  assert.equal(await withHostTimeout(Promise.resolve('ok'), 'test.fast'), 'ok')
})

test('withHostTimeout：原始异常原样透传，不被吞掉', async () => {
  const { withHostTimeout } = await import('../../src/adapters.js')
  const boom = new Error('upstream-500')
  await assert.rejects(
    () => withHostTimeout(Promise.reject(boom), 'test.fail'),
    (error) => error === boom,
  )
})

test('toSnapshot：_stale 透出为只读 stale', () => {
  const snapshot = toSnapshot({ id: 'deepseek-official', kind: 'api', currency: 'CNY', _stale: true })
  assert.equal(snapshot.stale, true)
  const normal = toSnapshot({ id: 'zhipu', kind: 'api', currency: 'CNY' })
  assert.equal(normal.stale, false)
})

test('GLM parses TOKENS_LIMIT unit 3/6 and ignores TIME_LIMIT', () => {
  const windows = parseGlmQuota({
    success: true,
    data: {
      limits: [
        { type: 'TOKENS_LIMIT', unit: 3, percentage: 42.5, nextResetTime: 100 },
        { type: 'TOKENS_LIMIT', unit: 6, percentage: 18.2, nextResetTime: 200 },
        { type: 'TIME_LIMIT', percentage: 99 },
      ],
    },
  })
  assert.deepEqual(windows.map((item) => [item.key, item.usedPercent]), [['5h', 42.5], ['week', 18.2]])
})

test('GLM CREDIT_LIMIT：credit 字段优先，percentage 兜底；unit 6 仍按周', () => {
  const windows = parseGlmQuota({
    data: {
      limits: [
        { type: 'CREDIT_LIMIT', unit: 3, number: 5, usage: 1000, remaining: 700, currentValue: 400, nextResetTime: 100 },
        { type: 'CREDIT_LIMIT', unit: 6, number: 1, usage: 1000, remaining: 250, currentValue: 100, percentage: 99 },
        { type: 'TOKENS_LIMIT', unit: 6, number: 7, percentage: 20 },
        { type: 'TIME_LIMIT', unit: 5, number: 1, usage: 1000, remaining: 100, percentage: 12 },
      ],
    },
  })
  assert.deepEqual(windows.map((item) => [item.key, item.usedPercent]), [['5h', 40], ['week', 75]])
  // 数组乱序仍按 unit/number 判 5h 与周，不按位置；unit 6/number 7 仍是周
  const reordered = parseGlmQuota({ data: { limits: [
    { type: 'TOKENS_LIMIT', unit: 6, number: 1, percentage: 15, nextResetTime: 200 },
    { type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 42 },
  ] } })
  assert.deepEqual(reordered.map((item) => [item.key, item.usedPercent]), [['week', 15], ['5h', 42]])
  assert.deepEqual(parseGlmQuota({ data: { limits: [{ type: 'CREDIT_LIMIT', unit: 3, usage: 100, remaining: 30 }] } }).map((item) => item.usedPercent), [70])
  assert.deepEqual(parseGlmQuota({ data: { limits: [{ type: 'CREDIT_LIMIT', unit: 3 }] } }), [])
})

test('GLM empty/malformed returns no windows', () => {
  assert.deepEqual(parseGlmQuota({ data: { limits: [] } }), [])
  assert.deepEqual(parseGlmQuota({ data: { limits: [{ type: 'TOKENS_LIMIT', unit: 3 }] } }), [])
})

test('Kimi current usages and legacy limits', () => {
  const current = parseKimiQuota({ data: { usages: { limit_5h: { used_ratio: 30, reset_time: 1 }, limit_month_code: { used_ratio: 12, reset_time: 2 } }, usage: { used_ratio: 18, reset_time: 3 } } })
  assert.deepEqual(current.map((item) => [item.key, item.usedPercent]), [['5h', 30], ['week', 18], ['month', 12]])
  const legacy = parseKimiQuota({ limits: [{ detail: { limit: 100, remaining: 70, resetTime: 10 } }, { detail: { limit: 100, remaining: 60, resetTime: 20 } }], usage: { limit: 100, used: 18, resetTime: 30 } })
  assert.equal(legacy.find((item) => item.key === '5h').usedPercent, 40)
  assert.equal(legacy.find((item) => item.key === 'week').usedPercent, 18)
})

test('Kimi usages accept snake_case and camelCase, ISO reset, 5h/week/month order', () => {
  const camel = parseKimiQuota({ data: { usages: {
    limit5h: { usedRatio: 30, resetTime: '2026-12-05T12:00:00Z' },
    limit7d: { usedRatio: 18 },
    monthTotal: { usedRatio: 12 },
  } } })
  assert.deepEqual(camel.map((item) => [item.key, item.usedPercent]), [['5h', 30], ['week', 18], ['month', 12]])
  assert.equal(camel[0].resetAt, Date.parse('2026-12-05T12:00:00Z'))

  const snake = parseKimiQuota({ data: { usages: {
    limit_5h: { used_ratio: 5 },
    limit_7d: { used_ratio: 7 },
    limit_month_code: { used_ratio: 9 },
  } } })
  assert.deepEqual(snake.map((item) => [item.key, item.usedPercent]), [['5h', 5], ['week', 7], ['month', 9]])

  const monthCode = parseKimiQuota({ data: { usages: { monthCode: { usedRatio: 11 } } } })
  assert.deepEqual(monthCode.map((item) => [item.key, item.usedPercent]), [['month', 11]])
})

test('Kimi coding quota sends CLI user-agent', async () => {
  const seen = []
  const restore = mockFetch(async (url, init) => {
    seen.push({ url: String(url), headers: init?.headers ?? {} })
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: { usages: { limit_5h: { used_ratio: 30, reset_time: 1 } } } }),
    }
  })
  try {
    const providers = await readProviders(ctxWith({ KIMI_API_KEY: 'sk-test' }), { billingModes: { moonshot: 'subscription' } })
    const moonshot = providers.find((item) => item.id === 'moonshot')
    assert.deepEqual(moonshot.windows.map((item) => [item.key, item.usedPercent]), [['5h', 30]])
    const call = seen.find((item) => item.url.includes('/coding/v1/usages'))
    assert.ok(call, 'Kimi coding usage endpoint must be requested')
    assert.equal(call.headers['user-agent'], 'KimiCLI/1.6')
    assert.match(call.headers.authorization, /^Bearer sk-test$/)
  } finally {
    restore()
  }
})

test('OpenRouter credits', () => {
  const parsed = parseOpenRouterCredits({ data: { total_credits: 50, total_usage: 12.5 } })
  assert.equal(parsed.amount, 37.5)
  assert.equal(parsed.currency, 'USD')
  assert.equal(parsed.status, 'ok')
  assert.equal(parseOpenRouterCredits({ data: { total_credits: 50 } }), null)
  // 透支余额保留负数，不钳 0（参考 CodexBar：DEPLETED 仍显示负数）
  assert.equal(parseOpenRouterCredits({ data: { total_credits: 5, total_usage: 7.5 } }).amount, -2.5)
})

test('OpenRouter key：任意 key 可读的 key 级用量与 cap', () => {
  const info = parseOpenRouterKey({ data: {
    label: 'sk-or-v1-...', limit: 500, limit_remaining: 406.5, limit_reset: 'weekly',
    usage: 420, usage_daily: 93.4, usage_weekly: 93.4, usage_monthly: 420,
    is_management_key: true,
  } })
  assert.equal(info.limit, 500)
  assert.equal(info.limitRemaining, 406.5)
  assert.equal(info.limitReset, 'weekly')
  assert.equal(info.usageMonthly, 420)
  assert.equal(info.isManagementKey, true)
  assert.equal(parseOpenRouterKey({ data: {} }), null)
  assert.equal(parseOpenRouterKey(null), null)
})

test('OpenRouter 读 /key 与 /credits：普通 key 的 credits 403 不丢 /key 数据', async () => {
  const seen = []
  const restore = mockFetch(async (url, init) => {
    seen.push({ url, auth: init?.headers?.authorization })
    if (url.includes('/api/v1/key')) {
      return { ok: true, status: 200, json: async () => ({ data: { limit: 500, limit_remaining: 406.5, limit_reset: 'weekly', usage_daily: 1.2, usage_monthly: 33 } }) }
    }
    return { ok: false, status: 403, json: async () => ({ error: 'forbidden' }) }
  })
  try {
    const providers = await readProviders(ctxWith({ OPENROUTER_API_KEY: 'sk-primary' }), {})
    const openrouter = providers.find((item) => item.id === 'openrouter')
    assert.equal(openrouter.balance.status, 'unsupported')
    assert.equal(openrouter.balance.amount, null)
    assert.equal(openrouter.balance.keyLimit, 500)
    assert.equal(openrouter.balance.keyRemaining, 406.5)
    assert.equal(openrouter.balance.keyReset, 'weekly')
    assert.equal(openrouter.balance.keyUsageMonthly, 33)
    assert.equal(seen.find((item) => item.url.includes('/api/v1/key')).auth, 'Bearer sk-primary')
    assert.equal(seen.find((item) => item.url.includes('/api/v1/credits')).auth, 'Bearer sk-primary')
  } finally {
    restore()
  }
})

test('OpenRouter 管理 key：/credits 用管理 key，/key 仍用主 key；负余额保留', async () => {
  const seen = []
  const restore = mockFetch(async (url, init) => {
    seen.push({ url, auth: init?.headers?.authorization })
    if (url.includes('/api/v1/key')) {
      return { ok: true, status: 200, json: async () => ({ data: { limit: 10, limit_remaining: 1, usage_monthly: 9 } }) }
    }
    return { ok: true, status: 200, json: async () => ({ data: { total_credits: 5, total_usage: 7.5 } }) }
  })
  try {
    const providers = await readProviders(ctxWith({ OPENROUTER_API_KEY: 'sk-primary', OPENROUTER_MANAGEMENT_API_KEY: 'sk-mgmt' }), {})
    const openrouter = providers.find((item) => item.id === 'openrouter')
    assert.equal(openrouter.balance.amount, -2.5)
    assert.equal(openrouter.balance.keyLimit, 10)
    assert.equal(openrouter.balance.keyUsageMonthly, 9)
    assert.equal(seen.find((item) => item.url.includes('/api/v1/credits')).auth, 'Bearer sk-mgmt')
    assert.equal(seen.find((item) => item.url.includes('/api/v1/key')).auth, 'Bearer sk-primary')
  } finally {
    restore()
  }
})

function ctxWith(keys = {}) {
  return {
    get(name) {
      if (name === 'credentials') {
        return { resolve: async (keyName) => (keys[keyName] !== undefined ? { value: keys[keyName] } : undefined) }
      }
      return undefined
    },
  }
}

function mockFetch(handler) {
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => handler(String(url), init)
  return () => {
    globalThis.fetch = original
  }
}

test('手动订阅模式：GLM quota 401 保留订阅卡（套餐查询失败）', async () => {
  const restore = mockFetch(async () => ({ ok: false, status: 401, json: async () => null }))
  try {
    const providers = await readProviders(ctxWith({ ZHIPU_API_KEY: 'sk-test' }), { billingModes: { zhipu: 'subscription' } })
    const zhipu = providers.find((item) => item.id === 'zhipu')
    assert.equal(zhipu.kind, 'subscription')
    assert.equal(zhipu.name, 'GLM Coding')
    assert.deepEqual(zhipu.windows, [])
  } finally {
    restore()
  }
})

test('手动订阅模式：Kimi coding quota 失败保留订阅卡', async () => {
  const restore = mockFetch(async () => ({ ok: false, status: 500, json: async () => null }))
  try {
    const providers = await readProviders(ctxWith({ KIMI_API_KEY: 'sk-test' }), { billingModes: { moonshot: 'subscription' } })
    const moonshot = providers.find((item) => item.id === 'moonshot')
    assert.equal(moonshot.kind, 'subscription')
    assert.equal(moonshot.name, 'Kimi Coding')
    assert.deepEqual(moonshot.windows, [])
  } finally {
    restore()
  }
})

test('hide 模式过滤；showBalance=false 仍请求余额（#31：开关只控制 P1）', async () => {
  const fetched = []
  const restore = mockFetch(async (url) => {
    fetched.push(url)
    return { ok: false, status: 404, json: async () => null }
  })
  try {
    const providers = await readProviders(ctxWith({ DEEPSEEK_API_KEY: 'sk-test', ZHIPU_API_KEY: 'sk-test' }), {
      showBalance: false,
      billingModes: { zhipu: 'hide' },
    })
    assert.equal(providers.find((item) => item.id === 'zhipu'), undefined)
    const deepseek = providers.find((item) => item.id === 'deepseek-official')
    assert.notEqual(deepseek.balance, undefined)
    assert.equal(fetched.some((url) => url.includes('user/balance')), true)
  } finally {
    restore()
  }
})

test('readProviders 空结果附带 misses，区分未配置与隐藏', async () => {
  const none = await readProviders(ctxWith({}), {})
  assert.equal(none.length, 0)
  assert.deepEqual(none.misses, [
    'deepseek-official:none',
    'zhipu:none',
    'moonshot:none',
    'openrouter:none',
    'qwen:none',
    'opencode-go:none',
    'command-code:none',
    'ollama:none',
    'minimax:none',
  ])
  const hidden = await readProviders(ctxWith({ DASHSCOPE_API_KEY: 'sk-test' }), { billingModes: { qwen: 'hide' } })
  assert.equal(hidden.misses.includes('qwen:hidden'), true)
})

test('OpenCode 与 Command Code 解析窗口/credits', () => {
  const opencode = parseOpenCodeUsage({
    data: { usage: { fiveHour: { usedPercent: 12 }, weekly: { used_ratio: 0.34 }, monthly: { used: 58, limit: 100 } } },
  })
  assert.deepEqual(opencode.map((item) => [item.key, item.usedPercent]), [['5h', 12], ['week', 34], ['month', 58]])
  const command = parseCommandCodeCredits({
    data: { credits: 12.5, windowLimits: { fiveHour: { usedPercent: 96 }, weekly: { used: 61, limit: 100 } } },
  })
  assert.deepEqual(command.windows.map((item) => [item.key, item.usedPercent]), [['5h', 96], ['week', 61]])
  assert.equal(command.balance.amount, 12.5)
  assert.equal(command.balance.currency, 'USD')
})

test('Command Code used/cap 窗口、credits 三池与 resetAt 秒/毫秒', () => {
  const parsed = parseCommandCodeCredits({
    data: {
      credits: { monthlyCredits: 8.5, purchasedCredits: 2, freeCredits: 0.5, windowLimits: {
        fiveHour: { used: 1, cap: 4, resetAt: 1780000000 },
        weekly: { used: 2, cap: 10, resetAt: '2026-12-25T00:00:00Z' },
      } },
    },
  })
  assert.deepEqual(parsed.windows.map((item) => [item.key, item.usedPercent]), [['5h', 25], ['week', 20]])
  assert.equal(parsed.windows[0].resetAt, 1_780_000_000_000)
  assert.equal(parsed.windows[1].resetAt, Date.parse('2026-12-25T00:00:00Z'))
  assert.equal(parsed.balance.amount, 11)
  assert.equal(parsed.balance.currency, 'USD')
  // 缺少 monthlyCredits 时不能按 0 处理成“额度耗尽”：余额至少由池子里的有效项组成
  const missing = parseCommandCodeCredits({ data: { credits: { purchasedCredits: 3 } } })
  assert.equal(missing.balance.amount, 3)
  assert.equal(missing.balance.currency, 'USD')
  const empty = parseCommandCodeCredits({ data: { credits: {} } })
  assert.equal(empty.balance, null)
})

test('readProviders 接入 OpenCode 与 Command Code，并按源缓存', async () => {
  let calls = 0
  const urls = []
  const restore = mockFetch(async (url) => {
    calls += 1
    urls.push(url)
    if (url.includes('opencode.ai')) {
      return { ok: true, status: 200, json: async () => ({ data: { usage: { fiveHour: { usedPercent: 12 } } } }) }
    }
    return { ok: true, status: 200, json: async () => ({ data: { credits: 12.5, windowLimits: { fiveHour: { usedPercent: 96 } } } }) }
  })
  try {
    const cache = new Map()
    const prefs = {}
    const ctx = ctxWith({ OPENCODE_GO_API_KEY: 'sk-test', COMMAND_CODE_API_KEY: 'sk-test', COMMAND_CODE_ORG_ID: 'org-1' })
    const first = await readProviders(ctx, prefs, cache)
    const second = await readProviders(ctx, prefs, cache)
    assert.equal(calls, 2)
    const opencode = first.find((item) => item.id === 'opencode-go')
    const command = first.find((item) => item.id === 'command-code')
    assert.equal(opencode.currency, 'USD')
    assert.equal(opencode.windows[0].usedPercent, 12)
    assert.equal(command.currency, 'USD')
    assert.equal(command.windows[0].usedPercent, 96)
    assert.equal(command.balance.amount, 12.5)
    assert.equal(urls.some((url) => url.includes('orgId=org-1')), true)
    assert.deepEqual(second.map((item) => item.id), first.map((item) => item.id))
  } finally {
    restore()
  }
})

test('logAdapterFailures 把源级异常映射到 adapter.<id> detect.fail', () => {
  const events = []
  const log = { info: () => {}, warn: (module, event, meta) => events.push([module, event, meta]) }
  logAdapterFailures(log, [
    { id: 'opencode-go', error: { kind: 'network' } },
    { id: 'command-code', error: { kind: 'http', status: 503, upstream: true } },
  ])
  assert.deepEqual(events, [
    ['adapter.opencode', 'detect.fail', { errorKind: 'network' }],
    ['adapter.commandcode', 'detect.fail', { errorKind: 'http', httpStatus: 503, upstream: true }],
  ])
})

test('Qwen 国际站 Key 按 USD，国内站按 CNY', async () => {
  const intl = await readProviders(ctxWith({ DASHSCOPE_INTL_API_KEY: 'sk-test' }), {})
  assert.equal(intl.find((item) => item.id === 'qwen').currency, 'USD')
  const domestic = await readProviders(ctxWith({ DASHSCOPE_API_KEY: 'sk-test' }), {})
  assert.equal(domestic.find((item) => item.id === 'qwen').currency, 'CNY')
})

test('toSnapshot 统一 windows/error/status，不泄漏旧字段', () => {
  const snap = toSnapshot({
    id: 'zhipu',
    kind: 'subscription',
    currency: 'CNY',
    plans: [{ key: '5h' }],
    _quotaError: { kind: 'parse' },
  })
  assert.deepEqual(snap.windows, [{ key: '5h' }])
  assert.equal(snap.quotaError.kind, 'parse')
  assert.equal(snap.status, 'ok')
  assert.equal('plans' in snap, false)
  assert.equal('_quotaError' in snap, false)
  const failed = toSnapshot({ id: 'deepseek-official', kind: 'api', currency: 'CNY', _error: { kind: 'http', status: 500 }, balance: { status: 'error' } })
  assert.equal(failed.status, 'error')
  assert.deepEqual(failed.error, { kind: 'http', status: 500 })
  assert.equal('_error' in failed, false)
})

test('#46 logAdapterEvents 按 §2.5 事件表映射侦测结果', () => {
  const events = []
  const log = { info: (module, event, meta) => events.push([module, event, meta]) }
  logAdapterEvents(log, [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY', balance: { status: 'ok', amount: 49.86 } },
    { id: 'deepseek-official', kind: 'api', currency: 'CNY', balance: { status: 'unconfigured' } },
    { id: 'zhipu', kind: 'subscription', currency: 'CNY', plans: [{ key: '5h' }, { key: 'week' }] },
    { id: 'zhipu', kind: 'subscription', currency: 'CNY', plans: [] },
    { id: 'moonshot', kind: 'subscription', currency: 'CNY', plans: [{ key: '5h' }] },
    { id: 'moonshot', kind: 'api', currency: 'CNY', balance: { status: 'ok', amount: 8.5 } },
    { id: 'openrouter', kind: 'api', currency: 'USD', balance: { status: 'ok', amount: 7.66 } },
    { id: 'qwen', kind: 'api', currency: 'USD' },
  ].map(toSnapshot))
  assert.deepEqual(events.map(([m, e]) => `${m} ${e}`), [
    'adapter.deepseek balance.ok',
    'adapter.deepseek balance.auth',
    'adapter.glm quota.ok',
    'adapter.glm quota.fail',
    'adapter.kimi quota.ok',
    'adapter.kimi quota.miss',
    'adapter.kimi balance.ok',
    'adapter.openrouter credits.ok',
    'adapter.qwen currency.usd',
  ])
  assert.equal(events[2][2].windows, 2)
})

test('#47 错误链路日志：错误分类与 quota.parse 还原原因', () => {
  const events = []
  const log = { info: (module, event, meta) => events.push([module, event, meta]) }
  logAdapterEvents(log, [
    { id: 'deepseek-official', kind: 'api', currency: 'CNY', _error: { kind: 'http', status: 500 }, balance: { status: 'error' } },
    { id: 'deepseek-official', kind: 'api', currency: 'CNY', _error: { kind: 'timeout' }, balance: { status: 'unconfigured' } },
    { id: 'zhipu', kind: 'subscription', currency: 'CNY', plans: [], _quotaError: { kind: 'parse' } },
    { id: 'zhipu', kind: 'api', currency: 'CNY', _quotaError: { kind: 'http', status: 401 } },
    { id: 'moonshot', kind: 'api', currency: 'CNY', _error: { kind: 'network' }, balance: { status: 'error' } },
  ].map(toSnapshot))
  assert.deepEqual(events.map(([m, e]) => `${m} ${e}`), [
    'adapter.deepseek balance.error',
    'adapter.deepseek balance.auth',
    'adapter.glm quota.parse',
    'adapter.glm quota.fail',
    'adapter.kimi quota.miss',
    'adapter.kimi balance.error',
  ])
  assert.equal(events[0][2].errorKind, 'http')
  assert.equal(events[0][2].httpStatus, 500)
  assert.equal(events[1][2].errorKind, 'timeout')
  assert.equal(events[3][2].errorKind, 'http')
  assert.equal(events[3][2].httpStatus, 401)
  assert.equal(events[5][2].errorKind, 'network')
})

test('readSubscriptions 只重查订阅配额，不请求余额', async () => {
  const fetched = []
  const restore = mockFetch(async (url) => {
    fetched.push(url)
    return { ok: false, status: 500, json: async () => null }
  })
  try {
    const subs = await readSubscriptions(ctxWith({ ZHIPU_API_KEY: 'sk-test', KIMI_API_KEY: 'sk-test', MOONSHOT_API_KEY: 'sk-test' }), {})
    assert.deepEqual(subs.map((item) => item.id), ['zhipu', 'moonshot'])
    // Kimi 自动模式下 quota 失败：回落按量条目，但不查 moonshot 余额
    assert.equal(subs.find((item) => item.id === 'moonshot').kind, 'api')
    assert.equal(fetched.some((url) => url.includes('users/me/balance')), false)
  } finally {
    restore()
  }
})

test('Ollama：金额态快照带 purchased / channel，形态为 api', async () => {
  const restore = mockFetch(async (url) => {
    if (url.includes('/api/usage')) {
      return { ok: true, status: 200, json: async () => ({ range: '30d', totals: { request_count: 3, usage_usd: 0.17, input_tokens: 1200, cached_input_tokens: 200, output_tokens: 300 } }) }
    }
    return { ok: true, status: 200, json: async () => ({ included: { balance_usd: 72.5, allowance_usd: 100 }, purchased: { balance_usd: 25 } }) }
  })
  try {
    const providers = await readProviders(ctxWith({ OLLAMA_API_KEY: 'sk-test' }), {})
    const ollama = providers.find((item) => item.id === 'ollama')
    assert.equal(ollama.kind, 'api')
    assert.equal(ollama.mode, 'api')
    assert.equal(ollama.currency, 'USD')
    assert.equal(ollama.balance.amount, 97.5)
    assert.equal(ollama.balance.allowance, 100)
    assert.equal(ollama.balance.used, 27.5)
    assert.equal(ollama.balance.purchased, 25)
    assert.equal(ollama.channel.usageUsd, 0.17)
    assert.equal(ollama.rateLimited, false)
    // 形态不被固化成订阅：固化的只能是 api
    const state = emptyState()
    assert.equal(stampProviderKinds(state, providers), true)
    assert.equal(state.providerKinds.ollama, 'api')
  } finally {
    restore()
  }
})

test('Ollama：401 记未配置，403 / 503 记错误', async () => {
  for (const [status, expected] of [[401, 'unconfigured'], [403, 'error'], [503, 'error']]) {
    const restore = mockFetch(async () => ({ ok: false, status, json: async () => ({ error: 'x' }) }))
    try {
      const providers = await readProviders(ctxWith({ OLLAMA_API_KEY: 'sk-test' }), {})
      const ollama = providers.find((item) => item.id === 'ollama')
      assert.equal(ollama.balance.status, expected)
      assert.equal(ollama.balance.amount, null)
      assert.deepEqual(ollama.windows, [])
    } finally {
      restore()
    }
  }
})

test('Ollama：429 复用旧快照并按 Retry-After 退避', async () => {
  let calls = 0
  const restore = mockFetch(async (url) => {
    if (url.includes('/api/usage')) {
      return { ok: true, status: 200, json: async () => ({ range: '30d', totals: { usage_usd: 0.17 } }) }
    }
    calls += 1
    if (calls === 1) {
      return { ok: true, status: 200, json: async () => ({ included: { balance_usd: 72.5, allowance_usd: 100 }, purchased: { balance_usd: 25 } }) }
    }
    return {
      ok: false,
      status: 429,
      headers: { get: (name) => (String(name).toLowerCase() === 'retry-after' ? '30' : null) },
      json: async () => ({ error: 'too many requests' }),
    }
  })
  try {
    const cache = new Map()
    const ctx = ctxWith({ OLLAMA_API_KEY: 'sk-test' })
    const first = await readProviders(ctx, {}, cache)
    assert.equal(first.find((item) => item.id === 'ollama').balance.amount, 97.5)
    cache.set('ollama', { ...cache.get('ollama'), until: Date.now() - 1 })
    const second = await readProviders(ctx, {}, cache)
    const stale = second.find((item) => item.id === 'ollama')
    assert.equal(stale.rateLimited, true)
    assert.equal(stale.balance.amount, 97.5)
    assert.equal(stale.quotaError.status, 429)
    assert.equal(stale.quotaError.retryAfter, 30)
    assert.ok(cache.get('ollama').until - Date.now() > 20_000)
  } finally {
    restore()
  }
})

test('missSignature：清单不变则签名不变，用于缓存态日志去重', () => {
  const full = { misses: ['deepseek-official:none', 'ollama:none'] }
  assert.equal(missSignature(full), 'deepseek-official:none,ollama:none')
  assert.equal(missSignature(full), missSignature({ misses: [...full.misses] }))
  assert.notEqual(missSignature(full), missSignature({ misses: ['deepseek-official:none'] }))
  assert.equal(missSignature({ misses: [] }), '')
  assert.equal(missSignature({}), '')
  assert.equal(missSignature(null), '')
})

test('OpenCode 真机 schema：rolling 映射 5h，resetsAt 转时间戳', () => {
  const windows = parseOpenCodeUsage({
    usage: {
      rolling: { status: 'ok', percent: 0, resetsAt: '2026-11-20T12:55:43.000Z' },
      weekly: { status: 'ok', percent: 12.5, resetsAt: '2026-11-23T00:00:00.000Z' },
      monthly: { status: 'ok', percent: 85, resetsAt: '2026-11-28T11:50:14.000Z' },
    },
  })
  assert.deepEqual(windows.map((item) => [item.key, item.usedPercent]), [['5h', 0], ['week', 12.5], ['month', 85]])
  assert.equal(windows[0].resetAt, Date.parse('2026-11-20T12:55:43.000Z'))
  assert.equal(windows[2].resetAt, Date.parse('2026-11-28T11:50:14.000Z'))
})

test('OpenCode 旧 schema 兼容：fiveHour 仍可按 5h 解析', () => {
  const windows = parseOpenCodeUsage({ data: { usage: { fiveHour: { usedPercent: 12 } } } })
  assert.deepEqual(windows.map((item) => [item.key, item.usedPercent]), [['5h', 12]])
})

test('OpenCode 凭据双名：OPENCODE_API_KEY 命中，旧名兜底', async () => {
  const restore = mockFetch(async () => ({
    ok: true, status: 200, json: async () => ({ usage: { rolling: { percent: 0 }, monthly: { percent: 85 } } }),
  }))
  try {
    const primary = await readProviders(ctxWith({ OPENCODE_API_KEY: 'sk-main' }), {})
    assert.equal(primary.find((item) => item.id === 'opencode-go')?.windows.length, 2)
    const legacy = await readProviders(ctxWith({ OPENCODE_GO_API_KEY: 'sk-old' }), {})
    assert.equal(legacy.find((item) => item.id === 'opencode-go')?.windows.length, 2)
    const none = await readProviders(ctxWith({}), {})
    assert.equal(none.find((item) => item.id === 'opencode-go'), undefined)
  } finally {
    restore()
  }
})

test('缺凭据的声明式源进入 failures，并带尝试过的 ref 名', async () => {
  const none = await readProviders(ctxWith({}), {})
  const missing = none.failures.filter((item) => item.error?.kind === 'missing-credential')
  assert.deepEqual(missing.map((item) => item.id), ['opencode-go', 'command-code', 'ollama', 'minimax'])
  const opencode = missing.find((item) => item.id === 'opencode-go')
  assert.deepEqual(opencode.error.refs, ['OPENCODE_API_KEY', 'OPENCODE_GO_API_KEY'])
  // misses 契约不变
  assert.equal(none.misses.includes('opencode-go:none'), true)
})

test('logAdapterFailures 输出缺凭据的 ref 名', () => {
  const events = []
  const log = { info: () => {}, warn: (module, event, meta) => events.push([module, event, meta]) }
  logAdapterFailures(log, [
    { id: 'opencode-go', error: { kind: 'missing-credential', refs: ['OPENCODE_API_KEY', 'OPENCODE_GO_API_KEY'] } },
  ])
  assert.deepEqual(events, [
    ['adapter.opencode', 'detect.fail', { errorKind: 'missing-credential', refs: ['OPENCODE_API_KEY', 'OPENCODE_GO_API_KEY'] }],
  ])
})

function minimaxQuotaBody(remaining = 42.5) {
  return {
    base_resp: { status_code: 0 },
    model_remains: [{
      model_name: 'general',
      end_time: 1796400000000,
      weekly_end_time: 1796800000000,
      current_interval_status: 1,
      current_interval_remaining_percent: remaining,
      current_weekly_status: 1,
      current_weekly_remaining_percent: 82,
    }],
  }
}
const isCnUrl = (url) => url.includes('minimax.cn')
const isGlobalUrl = (url) => url.includes('minimax.io')

test('MiniMax：Key 与国际站槽位不符时自动探测到另一区', async () => {
  resetRegionPins()
  let cnCalls = 0
  let globalCalls = 0
  const restore = mockFetch(async (url) => {
    if (isCnUrl(url)) {
      cnCalls += 1
      return { ok: true, status: 200, json: async () => ({ base_resp: { status_code: 1004 } }) }
    }
    if (isGlobalUrl(url)) {
      globalCalls += 1
      return { ok: true, status: 200, json: async () => minimaxQuotaBody() }
    }
    return { ok: false, status: 404, json: async () => null }
  })
  try {
    const providers = await readProviders(ctxWith({ MINIMAX_CN_API_KEY: 'sk-cp-test' }), {})
    const minimax = providers.find((item) => item.id === 'minimax')
    assert.equal(cnCalls, 1)
    assert.equal(globalCalls, 1)
    assert.equal(minimax.region, 'global')
    assert.equal(minimax.currency, 'USD')
    assert.equal(minimax.kind, 'subscription')
    assert.deepEqual(minimax.windows.map((item) => [item.key, item.usedPercent]), [['5h', 57.5], ['week', 18]])
  } finally {
    restore()
    resetRegionPins()
  }
})

test('MiniMax：命中后 pin，第二轮只打一次请求', async () => {
  resetRegionPins()
  let calls = 0
  const restore = mockFetch(async () => {
    calls += 1
    return { ok: true, status: 200, json: async () => minimaxQuotaBody() }
  })
  try {
    const ctx = ctxWith({ MINIMAX_CN_API_KEY: 'sk-cp-test' })
    await readProviders(ctx, {}, new Map())
    assert.equal(calls, 1)
    const providers = await readProviders(ctx, {}, new Map())
    assert.equal(calls, 2)
    assert.equal(providers.find((item) => item.id === 'minimax').region, 'cn')
  } finally {
    restore()
    resetRegionPins()
  }
})

test('MiniMax：手动区域无对应 Key 时忽略并记 manualMiss', async () => {
  resetRegionPins()
  const restore = mockFetch(async () => ({ ok: true, status: 200, json: async () => minimaxQuotaBody() }))
  try {
    const providers = await readProviders(ctxWith({ MINIMAX_CN_API_KEY: 'sk-cp-test' }), { providerRegion: { minimax: 'global' } })
    const minimax = providers.find((item) => item.id === 'minimax')
    assert.equal(minimax.region, 'cn')
    assert.equal(minimax.manualMiss, true)
    assert.deepEqual(minimax.regions, ['cn'])
  } finally {
    restore()
    resetRegionPins()
  }
})

test('MiniMax：双 Key 手动切区时只查对应区域并用自己的 Key', async () => {
  resetRegionPins()
  const seen = []
  const restore = mockFetch(async (url, init) => {
    seen.push({ url: String(url), auth: init?.headers?.authorization })
    return { ok: true, status: 200, json: async () => minimaxQuotaBody() }
  })
  try {
    const ctx = ctxWith({ MINIMAX_CN_API_KEY: 'sk-cp-cn', MINIMAX_API_KEY: 'sk-cp-global' })
    const providers = await readProviders(ctx, { providerRegion: { minimax: 'global' } })
    const minimax = providers.find((item) => item.id === 'minimax')
    assert.equal(minimax.region, 'global')
    assert.deepEqual(minimax.regions, ['cn', 'global'])
    assert.equal(seen.length, 1)
    assert.equal(isGlobalUrl(seen[0].url), true)
    assert.equal(seen[0].auth, 'Bearer sk-cp-global')
  } finally {
    restore()
    resetRegionPins()
  }
})

test('MiniMax：sk-api- 按量 Key 只查余额，不出订阅卡', async () => {
  resetRegionPins()
  const urls = []
  const restore = mockFetch(async (url) => {
    urls.push(String(url))
    if (String(url).includes('query_balance')) {
      return { ok: true, status: 200, json: async () => ({ available_amount: 12.3 }) }
    }
    throw new Error('should not query token plan')
  })
  try {
    const ctx = ctxWith({ MINIMAX_CN_API_KEY: 'sk-api-test' })
    const providers = await readProviders(ctx, {})
    const minimax = providers.find((item) => item.id === 'minimax')
    assert.equal(minimax.kind, 'api')
    assert.equal(minimax.balance.amount, 12.3)
    assert.equal(minimax.balance.currency, 'CNY')
    assert.deepEqual(minimax.windows, [])
    assert.equal(urls.every((url) => url.includes('query_balance')), true)
    const subs = await readSubscriptions(ctx, {})
    assert.equal(subs.find((item) => item.id === 'minimax'), undefined)
  } finally {
    restore()
    resetRegionPins()
  }
})

test('MiniMax：网络失败不跨区（不把断网伪装成 Key 无效）', async () => {
  resetRegionPins()
  let cnCalls = 0
  let globalCalls = 0
  const restore = mockFetch(async (url) => {
    if (isCnUrl(url)) { cnCalls += 1; throw new Error('network down') }
    if (isGlobalUrl(url)) { globalCalls += 1; return { ok: true, status: 200, json: async () => minimaxQuotaBody() } }
    return { ok: false, status: 404, json: async () => null }
  })
  try {
    const providers = await readProviders(ctxWith({ MINIMAX_CN_API_KEY: 'sk-cp-test' }), {})
    const minimax = providers.find((item) => item.id === 'minimax')
    assert.equal(cnCalls, 1) // 公开 endpoint 主备同一 URL，一次请求即失败
    assert.equal(globalCalls, 0)
    assert.deepEqual(minimax.windows, [])
    assert.equal(minimax.quotaError.kind, 'network')
  } finally {
    restore()
    resetRegionPins()
  }
})

test('MiniMax：两区都 1004 → auth，tried=2', async () => {
  resetRegionPins()
  let calls = 0
  const restore = mockFetch(async () => {
    calls += 1
    return { ok: true, status: 200, json: async () => ({ base_resp: { status_code: 1004 } }) }
  })
  try {
    const providers = await readProviders(ctxWith({ MINIMAX_CN_API_KEY: 'sk-cp-test' }), {})
    const minimax = providers.find((item) => item.id === 'minimax')
    assert.equal(calls, 2)
    assert.equal(minimax.quotaError.kind, 'auth')
    assert.equal(minimax.quotaError.tried, 2)
    assert.equal(minimax.region, undefined)
  } finally {
    restore()
    resetRegionPins()
  }
})

const GLM_OK_BODY = { code: 200, success: true, data: { limits: [{ type: 'TOKENS_LIMIT', unit: 3, percentage: 42.5 }] } }

test('GLM 区域：凭据名 hint 定端点与币种，手动优先（统一路线，不探测）', async () => {
  const seen = []
  const restore = mockFetch(async (url, init) => {
    seen.push({ url: String(url), auth: init?.headers?.authorization })
    return { ok: true, status: 200, json: async () => GLM_OK_BODY }
  })
  try {
    const both = { ZAI_CODING_CN_API_KEY: 'cn-key', ZAI_API_KEY: 'global-key' }
    const auto = (await readProviders(ctxWith(both), {})).find((item) => item.id === 'zhipu')
    assert.equal(auto.region, 'cn')
    assert.equal(auto.currency, 'CNY')
    assert.equal(auto.regionSource, 'hint')
    assert.deepEqual(auto.regions, ['cn', 'global'])
    assert.equal(seen.at(-1).url, 'https://open.bigmodel.cn/api/monitor/usage/quota/limit')
    assert.equal(seen.at(-1).auth, 'cn-key')

    const manual = (await readProviders(ctxWith(both), { providerRegion: { zhipu: 'global' } })).find((item) => item.id === 'zhipu')
    assert.equal(manual.region, 'global')
    assert.equal(manual.currency, 'USD')
    assert.equal(manual.regionSource, 'manual')
    assert.equal(seen.at(-1).url, 'https://api.z.ai/api/monitor/usage/quota/limit')
    assert.equal(seen.at(-1).auth, 'global-key')

    const legacy = (await readProviders(ctxWith({ ZHIPU_API_KEY: 'legacy' }), {})).find((item) => item.id === 'zhipu')
    assert.equal(legacy.region, 'cn')
    assert.equal(legacy.regionSource, 'default')
  } finally { restore() }
})

test('GLM 恒 200：body.code 1001/401 归 auth，其它非 0 归 business，不落 parse', async () => {
  for (const [code, kind] of [[1001, 'auth'], [401, 'auth'], [1211, 'business']]) {
    const restore = mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ code, msg: 'x', success: false }) }))
    try {
      const zhipu = (await readProviders(ctxWith({ ZHIPU_API_KEY: 'k' }), { billingModes: { zhipu: 'subscription' } })).find((item) => item.id === 'zhipu')
      assert.equal(zhipu.quotaError.kind, kind)
      assert.equal(zhipu.quotaError.bodyCode, code)
    } finally { restore() }
  }
})

test('Kimi 区域：手动 global 时 quota 走国际站并按 USD', async () => {
  const urls = []
  const restore = mockFetch(async (url) => {
    urls.push(String(url))
    return { ok: true, status: 200, json: async () => ({ data: { usages: { limit_5h: { used_ratio: 30 } } } }) }
  })
  try {
    const moonshot = (await readProviders(ctxWith({ KIMI_API_KEY: 'k' }), { providerRegion: { moonshot: 'global' } })).find((item) => item.id === 'moonshot')
    assert.equal(moonshot.region, 'global')
    assert.equal(moonshot.currency, 'USD')
    assert.deepEqual(moonshot.regions, ['cn', 'global'])
    assert.deepEqual(moonshot.windows.map((item) => item.key), ['5h'])
    assert.equal(urls.includes('https://api.kimi.ai/coding/v1/usages'), true)
  } finally { restore() }
})

test('Kimi 区域：回落余额时余额 host 随区域', async () => {
  const urls = []
  const restore = mockFetch(async (url) => {
    urls.push(String(url))
    if (String(url).includes('/coding/v1/usages')) return { ok: true, status: 200, json: async () => ({ data: {} }) }
    return { ok: true, status: 200, json: async () => ({ data: { available_balance: 9.5 } }) }
  })
  try {
    const moonshot = (await readProviders(ctxWith({ KIMI_CODING_API_KEY: 'k', MOONSHOT_API_KEY: 'm' }), { providerRegion: { moonshot: 'global' } })).find((item) => item.id === 'moonshot')
    assert.equal(moonshot.kind, 'api')
    assert.equal(moonshot.region, 'global')
    assert.equal(moonshot.balance.amount, 9.5)
    assert.equal(moonshot.balance.currency, 'USD')
    assert.equal(urls.includes('https://api.moonshot.ai/v1/users/me/balance'), true)
  } finally { restore() }
})

test('Qwen 区域：凭据名产出 region/regions/currency，且不发请求', async () => {
  const urls = []
  const restore = mockFetch(async (url) => {
    urls.push(String(url))
    return { ok: false, status: 404, json: async () => null }
  })
  try {
    const intl = (await readProviders(ctxWith({ DASHSCOPE_INTL_API_KEY: 'sk' }), {})).find((item) => item.id === 'qwen')
    assert.equal(intl.region, 'global')
    assert.equal(intl.regionSource, 'hint')
    assert.deepEqual(intl.regions, ['cn', 'global'])
    assert.equal(intl.currency, 'USD')
    const domestic = (await readProviders(ctxWith({ QWEN_API_KEY: 'sk2' }), {})).find((item) => item.id === 'qwen')
    assert.equal(domestic.region, 'cn')
    assert.equal(domestic.currency, 'CNY')
    assert.equal(urls.length, 0)
  } finally { restore() }
})
test('region.pick / region.auth-fail 日志带 region / host / source / bodyCode', () => {
  const events = []
  const log = { info: (module, event, meta) => events.push([module, event, meta]), warn: () => {} }
  logAdapterEvents(log, [
    { id: 'zhipu', kind: 'subscription', currency: 'USD', region: 'global', regionSource: 'manual', plans: [{ key: '5h' }] },
    { id: 'zhipu', kind: 'subscription', currency: 'CNY', region: 'cn', regionSource: 'hint', plans: [], _quotaError: { kind: 'auth', bodyCode: 1001 } },
    { id: 'qwen', kind: 'api', currency: 'USD', region: 'global', regionSource: 'hint' },
  ].map(toSnapshot))
  const pick = events.find(([module, event]) => module === 'adapter.glm' && event === 'region.pick')
  assert.deepEqual(pick[2], { region: 'global', source: 'manual', host: 'https://api.z.ai/api/monitor/usage/quota/limit' })
  const fail = events.find(([, event]) => event === 'region.auth-fail')
  assert.equal(fail[2].region, 'cn')
  assert.equal(fail[2].host, 'https://open.bigmodel.cn/api/monitor/usage/quota/limit')
  assert.equal(fail[2].errorKind, 'auth')
  assert.equal(fail[2].bodyCode, 1001)
  const qwenPick = events.find(([module, event]) => module === 'adapter.qwen' && event === 'region.pick')
  assert.equal(qwenPick[2].region, 'global')
})

test('未声明 regions 的 provider 不产出 region / regions / regionSource', async () => {
  const restore = mockFetch(async () => ({ ok: true, status: 200, json: async () => ({ balance_infos: [] }) }))
  try {
    const deepseek = (await readProviders(ctxWith({ DEEPSEEK_API_KEY: 'k' }), {})).find((item) => item.id === 'deepseek-official')
    assert.equal('region' in deepseek, false)
    assert.equal('regions' in deepseek, false)
    assert.equal('regionSource' in deepseek, false)
  } finally { restore() }
})

function customCtx({ id = 'acme-gateway', profile = {}, key = 'sk-test', settings = true, llm = true } = {}) {
  const resolvedProfile = {
    displayName: 'Acme Gateway',
    baseURL: 'https://relay.example.com/v1',
    apiKeyEnv: 'ACME_API_KEY',
    ...profile,
  }
  const ref = resolvedProfile.apiKeyEnv ?? `${id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`
  return {
    get(name) {
      if (name === 'credentials') {
        return { resolve: async (refName) => (refName === ref && key !== null ? { value: key } : undefined) }
      }
      if (name === 'settings' && settings) {
        return { describe: () => [{ ns: 'llm-pi-ai', value: { providers: { [id]: resolvedProfile } } }] }
      }
      if (name === 'llm' && llm) {
        return { listProviders: () => [{ id, name: resolvedProfile.displayName ?? id }] }
      }
      return undefined
    },
  }
}

function customResponse(body, status = 200, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    text: async () => text,
  }
}

test('自定义 provider：独立行覆盖字典，仅请求宿主选中的活跃地址', async () => {
  const provider = 'acme-gateway'
  const base = customCtx()
  const row = { baseURL: 'https://active.example.com/v1', apiKeyEnv: 'ACME_API_KEY' }
  const dict = base.get('settings').describe()[0]
  const directory = [{ provider, settingsNs: 'route', settingsPath: [] },
    { provider: 'idle', settingsNs: 'other', settingsPath: [] }]
  const ctx = { get(name) {
    if (name === 'settings') return { describe: () => [dict, { ns: 'route', value: row },
      { ns: 'other', value: { ...row, provider: 'idle' } }] }
    if (name === 'llm') return { ...base.get(name), listConfigurableProviders: () => directory }
    return base.get(name)
  } }
  const calls = []
  const restore = mockFetch(async url => {
    calls.push(String(url))
    return customResponse({ mode: 'unrestricted', balance: 7.25 })
  })
  try {
    const items = await readProviders(ctx, {}, new Map())
    assert.equal(items.find(item => item.id === provider)?.balance?.amount, 7.25)
    assert.deepEqual(calls, ['https://active.example.com/v1/usage'])
    row.provider = 'mismatch'
    await readProviders(ctx, {}, new Map())
    assert.equal(calls.length, 1)
    directory[0] = { provider, settingsNs: dict.ns, settingsPath: ['providers', provider] }
    await readProviders(ctx, {}, new Map())
    assert.equal(calls[1], 'https://relay.example.com/v1/usage')
  } finally { restore() }
})

test('自定义 provider：读取 Sub2API 余额、挂 API 快照并按 60s 缓存', async () => {
  const calls = []
  const ctx = customCtx()
  const cache = new Map()
  const restore = mockFetch(async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers ?? {} })
    return customResponse({
      mode: 'quota_limited',
      unit: 'USD',
      quota: { limit: 10, used: 3.43, remaining: 6.57, unit: 'USD' },
      remaining: 6.57,
    })
  })
  try {
    const first = await readProviders(ctx, {}, cache)
    const acme = first.find((item) => item.id === 'acme-gateway')
    assert.equal(acme.name, 'Acme Gateway')
    assert.equal(acme.kind, 'api')
    assert.equal(acme.mode, 'api')
    assert.equal(acme.currency, 'CNY')
    assert.equal(acme.balance.amount, 6.57)
    assert.equal(acme.balance.currency, 'USD')
    assert.equal(acme.status, 'ok')
    assert.deepEqual(acme.windows, [])
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://relay.example.com/v1/usage')
    assert.equal(calls[0].headers.authorization, 'Bearer sk-test')
    assert.ok(cache.get('custom:acme-gateway'))

    await readProviders(ctx, {}, cache)
    assert.equal(calls.length, 1)
  } finally {
    restore()
  }
})

test('自定义 provider：remaining=-1 视为失效并清空旧值', async () => {
  let calls = 0
  const ctx = customCtx()
  const cache = new Map()
  const restore = mockFetch(async () => {
    calls += 1
    if (calls === 1) return customResponse({ mode: 'unrestricted', unit: 'USD', balance: 6.57, remaining: 6.57 })
    return customResponse({ mode: 'unrestricted', unit: 'USD', remaining: -1 })
  })
  try {
    const first = await readProviders(ctx, {}, cache)
    assert.equal(first.find((item) => item.id === 'acme-gateway').balance.amount, 6.57)
    cache.set('custom:acme-gateway', { ...cache.get('custom:acme-gateway'), until: 0 })
    const second = await readProviders(ctx, {}, cache)
    assert.equal(second.find((item) => item.id === 'acme-gateway'), undefined)
    assert.equal(cache.get('custom:acme-gateway').data, null)
  } finally {
    restore()
  }
})

test('自定义 provider：404 负缓存，不产生余额卡', async () => {
  const ctx = customCtx()
  const cache = new Map()
  const restore = mockFetch(async () => customResponse({ error: 'not found' }, 404))
  try {
    const providers = await readProviders(ctx, {}, cache)
    assert.equal(providers.find((item) => item.id === 'acme-gateway'), undefined)
    const entry = cache.get('custom:acme-gateway')
    assert.equal(entry.data, null)
    assert.ok(entry.until - Date.now() > 23 * 60 * 60 * 1000)
  } finally {
    restore()
  }
})

test('自定义 provider：官方 id 不探测', async () => {
  let calls = 0
  const ctx = customCtx({ id: 'openrouter' })
  const restore = mockFetch(async () => {
    calls += 1
    return customResponse({ mode: 'unrestricted', unit: 'USD', balance: 1 })
  })
  try {
    await readProviders(ctx, {}, new Map())
    assert.equal(calls, 0)
  } finally {
    restore()
  }
})

test('自定义 provider：无 settings 服务时静默降级', async () => {
  const providers = await readProviders(customCtx({ settings: false }), {}, new Map())
  assert.equal(providers.customSkip, 'no-settings')
  assert.equal(providers.find((item) => item.id === 'acme-gateway'), undefined)
})

test('自定义 provider：401 清空旧值并负缓存', async () => {
  let calls = 0
  const ctx = customCtx()
  const cache = new Map()
  const restore = mockFetch(async () => {
    calls += 1
    if (calls === 1) return customResponse({ mode: 'unrestricted', unit: 'USD', balance: 6.57 })
    return customResponse({ error: 'bad key' }, 401)
  })
  try {
    await readProviders(ctx, {}, cache)
    cache.set('custom:acme-gateway', { ...cache.get('custom:acme-gateway'), until: 0 })
    const providers = await readProviders(ctx, {}, cache)
    assert.equal(providers.find((item) => item.id === 'acme-gateway'), undefined)
    assert.equal(cache.get('custom:acme-gateway').data, null)
    assert.ok(cache.get('custom:acme-gateway').until - Date.now() > 50 * 60 * 1000)
  } finally {
    restore()
  }
})

test('自定义 provider：429 保留旧值并标 stale / rateLimited', async () => {
  let calls = 0
  const ctx = customCtx()
  const cache = new Map()
  const restore = mockFetch(async () => {
    calls += 1
    if (calls === 1) return customResponse({ mode: 'unrestricted', unit: 'USD', balance: 6.57 })
    return customResponse({ error: 'too many' }, 429, { 'retry-after': '30' })
  })
  try {
    await readProviders(ctx, {}, cache)
    cache.set('custom:acme-gateway', { ...cache.get('custom:acme-gateway'), until: 0 })
    const providers = await readProviders(ctx, {}, cache)
    const acme = providers.find((item) => item.id === 'acme-gateway')
    assert.equal(acme.balance.amount, 6.57)
    assert.equal(acme.stale, true)
    assert.equal(acme.rateLimited, true)
    assert.ok(cache.get('custom:acme-gateway').until - Date.now() > 20_000)
  } finally {
    restore()
  }
})

// —— Issue #1：force 绕过源 TTL / 自定义余额 TTL ——

// 用 Kimi Coding 单请求声明式源计数：一次探测恰好一次 fetch，便于按轮断言。
function kimiQuotaResponse(usedPercent) {
  return { ok: true, status: 200, json: async () => ({ data: { usages: { limit_5h: { used_ratio: usedPercent, reset_time: 1 } } } }) }
}
const KIMI_PREFS = { billingModes: { moonshot: 'subscription' } }

test('force：绕过成功源 60s TTL 重新请求，不带 force 仍命中缓存', async () => {
  const seq = [10, 20, 30]
  let calls = 0
  const restore = mockFetch(async () => kimiQuotaResponse(seq[Math.min(calls++, seq.length - 1)]))
  try {
    const ctx = ctxWith({ KIMI_API_KEY: 'sk-test' })
    const cache = new Map()
    const first = await readProviders(ctx, KIMI_PREFS, cache)
    assert.equal(calls, 1)
    assert.equal(first.find((item) => item.id === 'moonshot').windows[0].usedPercent, 10)
    assert.equal(cache.get('moonshot').until - Date.now() > 50000, true, '成功档 TTL 仍为 60s')
    const second = await readProviders(ctx, KIMI_PREFS, cache)
    assert.equal(calls, 1, '不带 force 仍命中成功缓存')
    assert.equal(second.find((item) => item.id === 'moonshot').windows[0].usedPercent, 10)
    const forced = await readProviders(ctx, KIMI_PREFS, cache, { force: true })
    assert.equal(calls, 2, 'force 忽略 until 重新请求')
    assert.equal(forced.find((item) => item.id === 'moonshot').windows[0].usedPercent, 20)
    assert.equal(first.find((item) => item.id === 'moonshot').windows[0].usedPercent, 10, '旧结果对象不被覆盖')
  } finally {
    restore()
  }
})

test('force：绕过失败源 10s TTL 重试，失败后仍沿用旧快照并标 stale', async () => {
  // deepseek-official 走 legacy reader：宿主 deepseekAccount.getBalance 在失败时 reject，
  // readCachedSource.catch 把旧快照标 _stale 写回缓存并按失败档 10s 重试，同时仍向调用方抛错；
  // 因此本轮 readProviders 记为 :error（misses），旧快照经 cache 继续可读。
  let calls = 0
  const balance = (total) => ({ status: 'ready', value: [{ currency: 'CNY', balance: String(total) }] })
  const makeCtx = () => ({
    get(name) {
      if (name === 'deepseekAccount') {
        return {
          getBalance: async () => {
            calls += 1
            if (calls === 1) return balance(40)
            if (calls === 2) { const error = new Error('network down'); error.name = 'error'; throw error }
            return balance(70)
          },
        }
      }
      return undefined
    },
  })
  const ctx = makeCtx()
  const cache = new Map()
  const first = await readProviders(ctx, {}, cache)
  assert.equal(first.find((item) => item.id === 'deepseek-official').balance.amount, 40)
  assert.equal(calls, 1)
  const failed = await readProviders(ctx, {}, cache, { force: true })
  assert.ok(calls >= 2, 'force 绕过 60s until 重新读取')
  assert.equal(failed.find((item) => item.id === 'deepseek-official'), undefined, '本轮失败不进结果')
  assert.ok(failed.misses.includes('deepseek-official:none'), 'stale 结果无 status，归为 :none miss')
  const entry = cache.get('deepseek-official')
  assert.equal(entry.ok, false)
  assert.equal(entry.data._stale, true, '失败保留旧快照并标 _stale')
  assert.equal(entry.data.balance.amount, 40)
  assert.equal(entry.until - Date.now() <= 10100, true, '失败档 TTL 仍为 10s')
  const callsAfterFail = calls
  // 失败档 10s 内普通读命中旧快照（不重打）；force 绕过失败 until 再试一次并恢复
  const cached = await readProviders(ctx, {}, cache)
  assert.equal(calls, callsAfterFail, '失败档内普通读不重打')
  assert.equal(cached.find((item) => item.id === 'deepseek-official').stale, true)
  assert.equal(cached.find((item) => item.id === 'deepseek-official').balance.amount, 40)
  const recovered = await readProviders(ctx, {}, cache, { force: true })
  assert.ok(calls > callsAfterFail, 'force 绕过失败 until 重试')
  const ok = recovered.find((item) => item.id === 'deepseek-official')
  assert.equal(ok.balance.amount, 70)
  assert.equal(ok.stale, false)
  assert.equal(ok.status, 'ok')
})

test('force：仍合并 in-flight 请求（并发不重复探测）', async () => {
  let calls = 0
  let release = null
  const gate = new Promise((resolve) => { release = resolve })
  const restore = mockFetch(async () => {
    calls += 1
    await gate
    return kimiQuotaResponse(55)
  })
  try {
    const ctx = ctxWith({ KIMI_API_KEY: 'sk-test' })
    const cache = new Map()
    const a = readProviders(ctx, KIMI_PREFS, cache, { force: true })
    const b = readProviders(ctx, KIMI_PREFS, cache, { force: true })
    const c = readProviders(ctx, KIMI_PREFS, cache)
    release()
    const [ra, rb, rc] = await Promise.all([a, b, c])
    assert.equal(calls, 1, 'in-flight 期间三次调用只发起一次请求')
    for (const list of [ra, rb, rc]) {
      assert.equal(list.find((entry) => entry.id === 'moonshot').windows[0].usedPercent, 55)
    }
  } finally {
    restore()
  }
})

test('force：自定义 provider 余额绕过 60s TTL，仍保留旧快照与 signature 逻辑', async () => {
  let fail = false
  let calls = 0
  const ctx = customCtx()
  const cache = new Map()
  const restore = mockFetch(async () => {
    calls += 1
    if (fail) return customResponse({ error: 'boom' }, 500)
    return customResponse({ mode: 'unrestricted', unit: 'USD', balance: 6.57, remaining: 6.57 })
  })
  try {
    await readProviders(ctx, {}, cache)
    assert.equal(calls, 1)
    await readProviders(ctx, {}, cache)
    assert.equal(calls, 1, '不带 force 命中自定义余额缓存')
    assert.equal(cache.get('custom:acme-gateway').until - Date.now() > 50000, true)
    await readProviders(ctx, {}, cache, { force: true })
    assert.equal(calls, 2, 'force 使 readCustomBalances 绕过 until')
    // 失败（500）沿用旧快照并标 stale：自定义余额 500 仍走 error 档（旧快照 + _stale）
    fail = true
    const stale = await readProviders(ctx, {}, cache, { force: true })
    assert.equal(calls, 3)
    const acme = stale.find((item) => item.id === 'acme-gateway')
    assert.equal(acme.balance.amount, 6.57)
    assert.equal(acme.stale, true)
    // 同签名且未过失败挡，普通读返回旧快照；force 再打一次
    const again = await readProviders(ctx, {}, cache)
    assert.equal(calls, 3)
    assert.equal(again.find((item) => item.id === 'acme-gateway').stale, true)
  } finally {
    restore()
  }
})
undefined
// —— 多账号派生：账号级凭据 / 缓存 / 区域 / 失败隔离 ——

function routeCtx({ routes = {}, keys = {} } = {}) {
  const providers = {}
  const activeList = []
  for (const [id, profile] of Object.entries(routes)) {
    providers[id] = {
      baseURL: profile.baseURL,
      apiKeyEnv: profile.apiKeyEnv ?? `${id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`,
      ...(profile.displayName ? { displayName: profile.displayName } : {}),
    }
    activeList.push({ id, name: profile.activeName ?? id })
  }
  return {
    get(name) {
      if (name === 'credentials') {
        return { resolve: async (keyName) => (keys[keyName] !== undefined ? { value: keys[keyName] } : undefined) }
      }
      if (name === 'settings') return { describe: () => [{ ns: 'llm-pi-ai', value: { providers } }] }
      if (name === 'llm') return { listProviders: () => activeList }
      return undefined
    },
  }
}

const OPENCODE_ROUTE = { baseURL: 'https://opencode.ai/zen/go/v1', apiKeyEnv: 'OPENCODE_API_KEY_GO2', displayName: 'OpenCode Go 2' }

test('discoverAccounts：主账号 + routeHosts 命中的派生账号，冻结且不重复', async () => {
  const { discoverAccounts } = await import('../../src/adapters.js')
  const ctx = routeCtx({ routes: { 'opencode-go2': OPENCODE_ROUTE } })
  const registry = await discoverAccounts(ctx, {})
  assert.equal(Object.isFrozen(registry), true)
  assert.equal(Object.isFrozen(registry.accounts), true)
  assert.equal(Object.isFrozen(registry.byId), true)
  assert.equal(Object.isFrozen(registry.derivedIds), true)
  assert.equal(Object.isFrozen(registry.skips), true)
  assert.equal(Object.isFrozen(registry.activeIds), true)
  assert.equal(registry.activeIds.includes('opencode-go2'), true)
  assert.equal(registry.activeIds.includes('opencode-go'), false)
  assert.equal(registry.accounts.length, 10)
  assert.equal(registry.accounts[0].primary, true)
  assert.equal(registry.accounts[0].id, 'deepseek-official')
  const derived = registry.byId['opencode-go2']
  assert.deepEqual({ id: derived.id, family: derived.family, primary: derived.primary, credentialRef: derived.credentialRef }, { id: 'opencode-go2', family: 'opencode-go', primary: false, credentialRef: 'OPENCODE_API_KEY_GO2' })
  assert.equal(derived.allowedHost, 'opencode.ai')
  assert.deepEqual(registry.derivedIds, ['opencode-go2'])
  assert.throws(() => { registry.byId['opencode-go2'].id = 'x' }, TypeError)
  assert.throws(() => { registry.derivedIds.push('x') }, TypeError)
})

test('discoverAccounts：旧宿主缺少 llm / settings 时派生整体跳过，主账号照旧', async () => {
  const { discoverAccounts } = await import('../../src/adapters.js')
  const noLlm = await discoverAccounts(ctxWith({}), {})
  assert.equal(noLlm.accounts.length, 9)
  assert.deepEqual(noLlm.derivedIds, [])
  assert.equal(noLlm.activeIds, null)
  const emptyRoutes = await discoverAccounts(routeCtx({ routes: {} }), {})
  assert.equal(emptyRoutes.accounts.length, 9)
  assert.deepEqual(emptyRoutes.derivedIds, [])
  assert.deepEqual(emptyRoutes.activeIds, [])
  const noSettings = { get: (name) => (name === 'llm' ? { listProviders: () => [{ id: 'opencode-go2', name: 'x' }] } : undefined) }
  const reg = await discoverAccounts(noSettings, {})
  assert.equal(reg.ok, false)
  assert.equal(reg.reason, 'no-settings')
  assert.deepEqual(reg.derivedIds, [])
  assert.equal(reg.activeIds, null)
})

test('discoverAccounts：opencode.ai 非 /go/ 路径与清单外主机不派生；host 别名不派生', async () => {
  const { discoverAccounts } = await import('../../src/adapters.js')
  const ctx = routeCtx({ routes: {
    'opencode-zen': { baseURL: 'https://opencode.ai/zen/v1', apiKeyEnv: 'ZEN_API_KEY' },
    'foreign-route': { baseURL: 'https://api.openai.com/v1', apiKeyEnv: 'OPENAI_API_KEY' },
    'bigmodel-alias': { baseURL: 'https://bigmodel.cn/api/coding/paas/v4', apiKeyEnv: 'BIGMODEL_API_KEY' },
    'moonshot-route': { baseURL: 'https://api.moonshot.cn/v1', apiKeyEnv: 'MOONSHOT_API_KEY' },
  } })
  const registry = await discoverAccounts(ctx, {})
  assert.deepEqual(registry.derivedIds, [])
})

test('discoverAccounts：超过 CUSTOM_MAX 按 id 升序截断并记 skips', async () => {
  const { discoverAccounts } = await import('../../src/adapters.js')
  const routes = {}
  for (let i = 1; i <= 7; i += 1) routes[`opencode-go-extra${i}`] = { baseURL: 'https://opencode.ai/zen/go/v1', apiKeyEnv: `OPENCODE_GO_EXTRA${i}_API_KEY` }
  const registry = await discoverAccounts(routeCtx({ routes }), {})
  assert.deepEqual(registry.derivedIds, ['opencode-go-extra1', 'opencode-go-extra2', 'opencode-go-extra3', 'opencode-go-extra4', 'opencode-go-extra5'])
  assert.deepEqual(registry.skips.map((item) => [item.id, item.reason]), [['opencode-go-extra6', 'over-limit'], ['opencode-go-extra7', 'over-limit']])
})

test('readProviders：OpenCode 主账号与派生账号各用各的 Key / 端点，窗口互不串', async () => {
  const calls = []
  const restore = mockFetch(async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization })
    const auth = init?.headers?.authorization
    if (auth === 'Bearer sk-main') return { ok: true, status: 200, json: async () => ({ usage: { rolling: { percent: 10 }, weekly: { percent: 20 } } }) }
    if (auth === 'Bearer sk-go2') return { ok: true, status: 200, json: async () => ({ usage: { rolling: { percent: 55 }, weekly: { percent: 66 } } }) }
    throw new Error(`unexpected auth ${auth} for ${url}`)
  })
  try {
    const ctx = routeCtx({
      routes: { 'opencode-go2': OPENCODE_ROUTE },
      keys: { OPENCODE_API_KEY: 'sk-main', OPENCODE_API_KEY_GO2: 'sk-go2' },
    })
    const cache = new Map()
    const providers = await readProviders(ctx, {}, cache)
    const main = providers.find((item) => item.id === 'opencode-go')
    const second = providers.find((item) => item.id === 'opencode-go2')
    assert.equal(main.windows[0].usedPercent, 10)
    assert.equal(second.windows[0].usedPercent, 55)
    assert.equal(second.family, 'opencode-go')
    assert.equal(second.kind, 'subscription')
    assert.equal(second.currency, 'USD')
    assert.ok(cache.has('opencode-go'))
    assert.ok(cache.has('opencode-go2'))
    assert.equal(calls.every((item) => item.url === 'https://opencode.ai/zen/go/v1/usage'), true)
    const count = calls.length
    await readProviders(ctx, {}, cache)
    assert.equal(calls.length, count)
  } finally {
    restore()
  }
})

test('readProviders：派生账号缺自己的 Key 时不回退 family Key，也不请求端点', async () => {
  const calls = []
  const restore = mockFetch(async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization })
    return { ok: true, status: 200, json: async () => ({ usage: { rolling: { percent: 10 } } }) }
  })
  try {
    const ctx = routeCtx({ routes: { 'opencode-go2': OPENCODE_ROUTE }, keys: { OPENCODE_API_KEY: 'sk-main' } })
    const providers = await readProviders(ctx, {}, new Map())
    const placeholder = providers.find((item) => item.id === 'opencode-go2')
    assert.notEqual(placeholder, undefined, '配置仍在但缺凭据时保留失败占位快照')
    assert.equal(placeholder.windows.length, 0)
    assert.equal(placeholder.kind, 'subscription')
    assert.deepEqual(placeholder.quotaError, { kind: 'missing-credential' })
    assert.equal(calls.some((item) => item.auth === 'Bearer sk-main'), true, '只有主账号使用了 family Key')
    const main = providers.find((item) => item.id === 'opencode-go')
    assert.equal(main.windows[0].usedPercent, 10)
    const failure = providers.failures.find((item) => item.id === 'opencode-go2')
    assert.deepEqual(failure.error, { kind: 'missing-credential', refs: ['OPENCODE_API_KEY_GO2'] })
  } finally {
    restore()
  }
})

test('readProviders：派生账号配额失败不回落 /v1/usage 自定义余额，也不产生新订阅快照', async () => {
  const calls = []
  const restore = mockFetch(async (url, init) => {
    const u = String(url)
    calls.push({ url: u, auth: init?.headers?.authorization })
    if (init?.headers?.authorization === 'Bearer sk-main') return { ok: true, status: 200, json: async () => ({ usage: { rolling: { percent: 10 } } }) }
    return { ok: false, status: 404, json: async () => null }
  })
  try {
    const ctx = routeCtx({
      routes: { 'opencode-go2': OPENCODE_ROUTE },
      keys: { OPENCODE_API_KEY: 'sk-main', OPENCODE_API_KEY_GO2: 'sk-go2' },
    })
    const cache = new Map()
    const providers = await readProviders(ctx, {}, cache)
    // 派生账号只请求同主机官方端点；回退到 /api/v1/usage 也算同主机官方端点，不触达自定义余额
    const failed = providers.find((item) => item.id === 'opencode-go2')
    assert.notEqual(failed, undefined, '404 时保留失败占位快照（无窗口、非 API 余额卡）')
    assert.equal(failed.windows.length, 0)
    assert.equal(failed.kind, 'subscription')
    assert.deepEqual(failed.quotaError, { kind: 'http', status: 404 })
    assert.equal(calls.every((item) => item.url === 'https://opencode.ai/zen/go/v1/usage' || item.url === 'https://opencode.ai/api/v1/usage'), true)
    assert.equal(providers.find((item) => item.id === 'opencode-go2' && item.kind === 'api'), undefined, '派生账号不得产生 Sub2API 余额卡')
    assert.equal(providers.customProbes.some((item) => item.provider === 'opencode-go2'), false, 'derived route is excluded from Sub2API balance probes')
    const subs = await readSubscriptions(ctx, {}, await discoverAccounts(ctx, {}))
    assert.equal(subs.find((item) => item.id === 'opencode-go2'), undefined)
    assert.equal(subs.failures.some((item) => item.id === 'opencode-go2' && item.error.status === 404), true)
  } finally {
    restore()
  }
})

test('readProviders：两账号同一 family 一成一败互不影响（缓存与失败隔离）', async () => {
  let mainCalls = 0
  let secondCalls = 0
  const restore = mockFetch(async (url, init) => {
    const auth = init?.headers?.authorization
    if (auth === 'Bearer sk-main') { mainCalls += 1; return { ok: true, status: 200, json: async () => ({ usage: { rolling: { percent: 10 } } }) } }
    if (auth === 'Bearer sk-go2') { secondCalls += 1; return { ok: false, status: 503, json: async () => null } }
    throw new Error('unexpected')
  })
  try {
    const ctx = routeCtx({ routes: { 'opencode-go2': OPENCODE_ROUTE }, keys: { OPENCODE_API_KEY: 'sk-main', OPENCODE_API_KEY_GO2: 'sk-go2' } })
    const cache = new Map()
    const first = await readProviders(ctx, {}, cache)
    assert.equal(first.find((item) => item.id === 'opencode-go').windows.length, 1)
    const second = first.find((item) => item.id === 'opencode-go2')
    assert.notEqual(second, undefined, '503 时保留失败占位快照')
    assert.equal(second.windows.length, 0)
    assert.equal(second.quotaError.kind, 'http')
    assert.ok(secondCalls > 0, 'derived account quota request is attempted')
    assert.equal(first.failures.some((item) => item.id === 'opencode-go2'), true)
    const mainAfterFirst = mainCalls
    const secondAfterFirst = secondCalls
    await readProviders(ctx, {}, cache)
    assert.equal(mainCalls, mainAfterFirst, '第二轮命中成功缓存')
    assert.equal(secondCalls, secondAfterFirst, 'derived quota failure uses the 10s failure cache')
    assert.equal(cache.get('opencode-go').ok, true)
    assert.equal(cache.get('opencode-go2').ok, false)
  } finally {
    restore()
  }
})

test('readProviders：派生账号失败时保留同进程旧窗口并标 stale', async () => {
  let failSecond = false
  const restore = mockFetch(async (url, init) => {
    const auth = init?.headers?.authorization
    if (auth === 'Bearer sk-main') return { ok: true, status: 200, json: async () => ({ usage: { rolling: { percent: 10 } } }) }
    if (auth === 'Bearer sk-go2' && failSecond) return { ok: false, status: 503, json: async () => null }
    if (auth === 'Bearer sk-go2') return { ok: true, status: 200, json: async () => ({ usage: { rolling: { percent: 55 } } }) }
    throw new Error('unexpected')
  })
  try {
    const ctx = routeCtx({ routes: { 'opencode-go2': OPENCODE_ROUTE }, keys: { OPENCODE_API_KEY: 'sk-main', OPENCODE_API_KEY_GO2: 'sk-go2' } })
    const cache = new Map()
    const first = await readProviders(ctx, {}, cache)
    assert.equal(first.find((item) => item.id === 'opencode-go2').windows[0].usedPercent, 55)
    failSecond = true
    const refreshed = await readProviders(ctx, {}, cache, { force: true })
    const stale = refreshed.find((item) => item.id === 'opencode-go2')
    assert.equal(stale.stale, true)
    assert.equal(stale.windows[0].usedPercent, 55)
    assert.equal(stale.quotaError.status, 503)
    assert.equal(cache.get('opencode-go2').ok, false)
  } finally {
    restore()
  }
})

test('readSubscriptions：按 registry 覆盖主账号与派生账号并返回账号 id 列表', async () => {
  const calls = []
  const restore = mockFetch(async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization })
    const auth = init?.headers?.authorization
    if (String(url).includes('opencode.ai')) return { ok: true, status: 200, json: async () => ({ usage: { rolling: { percent: auth === 'Bearer sk-go2' ? 55 : 10 } } }) }
    if (String(url).includes('open.bigmodel.cn')) return { ok: true, status: 200, json: async () => ({ code: 200, success: true, data: { limits: [{ type: 'TOKENS_LIMIT', unit: 3, percentage: 42 }] } }) }
    return { ok: false, status: 500, json: async () => null }
  })
  try {
    const ctx = routeCtx({
      routes: {
        'opencode-go2': OPENCODE_ROUTE,
        'glm2': { baseURL: 'https://open.bigmodel.cn/api/coding/paas/v4', apiKeyEnv: 'ZAI_CODING_API_KEY_2' },
      },
      keys: { OPENCODE_API_KEY: 'sk-main', OPENCODE_API_KEY_GO2: 'sk-go2', ZAI_CODING_API_KEY_2: 'sk-glm2', ZHIPU_API_KEY: 'sk-zhipu' },
    })
    const registry = await discoverAccounts(ctx, {})
    const subs = await readSubscriptions(ctx, {}, registry)
    assert.deepEqual(subs.map((item) => item.id), ['zhipu', 'opencode-go', 'glm2', 'opencode-go2'])
    assert.equal(subs.find((item) => item.id === 'opencode-go2').windows[0].usedPercent, 55)
    assert.equal(subs.find((item) => item.id === 'glm2').family, 'zhipu')
    assert.equal(subs.find((item) => item.id === 'glm2').windows[0].usedPercent, 42)
    assert.equal(calls.find((item) => item.auth === 'sk-glm2').url.includes('open.bigmodel.cn'), true)
  } finally {
    restore()
  }
})

test('派生 GLM 账号：只查 routeHost 同主机的 quota，不 fallback 到 bigmodel.cn', async () => {
  resetRegionPins()
  const calls = []
  const restore = mockFetch(async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization })
    if (String(url).startsWith('https://bigmodel.cn/')) throw new Error('cross-host request must not happen')
    return { ok: true, status: 200, json: async () => ({ code: 200, success: true, data: { limits: [{ type: 'TOKENS_LIMIT', unit: 3, percentage: 42 }] } }) }
  })
  try {
    const ctx = routeCtx({
      routes: { glm2: { baseURL: 'https://open.bigmodel.cn/api/coding/paas/v4', apiKeyEnv: 'ZAI_CODING_CN_API_KEY' } },
      keys: { ZAI_CODING_CN_API_KEY: 'sk-glm2' },
    })
    const providers = await readProviders(ctx, {}, new Map())
    const der = providers.find((item) => item.id === 'glm2')
    assert.ok(der, `valid GLM quota response should produce a derived snapshot; calls=${JSON.stringify(calls)} failures=${JSON.stringify(providers.failures)}`)
    assert.equal(calls.some((item) => item.url.startsWith('https://bigmodel.cn')), false)
    assert.equal(calls.filter((item) => item.auth === 'Bearer sk-glm2').every((item) => item.url === 'https://open.bigmodel.cn/api/monitor/usage/quota/limit'), true)
  } finally {
    restore()
    resetRegionPins()
  }
})

test('派生 GLM global 账号：区域固定 global，USD，只打 api.z.ai', async () => {
  const calls = []
  const restore = mockFetch(async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization })
    return { ok: true, status: 200, json: async () => ({ code: 200, success: true, data: { limits: [{ type: 'TOKENS_LIMIT', unit: 3, percentage: 42 }] } }) }
  })
  try {
    const ctx = routeCtx({
      routes: { 'glm-global-2': { baseURL: 'https://api.z.ai/api/coding/paas/v4', apiKeyEnv: 'GLM_GLOBAL_KEY_2' } },
      keys: { GLM_GLOBAL_KEY_2: 'sk-z-global' },
    })
    const providers = await readProviders(ctx, {}, new Map())
    const der = providers.find((item) => item.id === 'glm-global-2')
    assert.equal(der.currency, 'USD')
    assert.equal(der.region, 'global')
    assert.equal(calls.every((item) => item.url === 'https://api.z.ai/api/monitor/usage/quota/limit'), true)
  } finally {
    restore()
  }
})

test('派生 Kimi 账号：跳过 MOONSHOT_API_KEY 余额回退，只查 api.kimi.* Coding 配额', async () => {
  const calls = []
  const restore = mockFetch(async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization })
    if (String(url).includes('/coding/v1/usages')) return { ok: true, status: 200, json: async () => ({ data: { usages: { limit_5h: { used_ratio: 30 } } } }) }
    return { ok: true, status: 200, json: async () => ({ data: { available_balance: 9.5 } }) }
  })
  try {
    const ctx = routeCtx({
      routes: { kimi2: { baseURL: 'https://api.kimi.com/coding/v1', apiKeyEnv: 'KIMI_CODING_KEY_2' } },
      keys: { KIMI_CODING_KEY_2: 'sk-kimi2', MOONSHOT_API_KEY: 'sk-moonshot' },
    })
    const providers = await readProviders(ctx, {}, new Map())
    const der = providers.find((item) => item.id === 'kimi2')
    assert.equal(der.kind, 'subscription')
    assert.equal(der.region, 'cn')
    assert.equal(der.currency, 'CNY')
    assert.equal(der.windows[0].usedPercent, 30)
    // 主账号 moonshot 仍走 Moonshot 余额回退；派生账号 kimi2 只用自身 Key 查 Coding 配额。
    const kimi2Calls = calls.filter((item) => item.auth === 'Bearer sk-kimi2')
    assert.equal(kimi2Calls.length, 1)
    assert.equal(kimi2Calls.every((item) => item.url === 'https://api.kimi.com/coding/v1/usages'), true)
    assert.equal(kimi2Calls.some((item) => item.url.includes('api.moonshot')), false)
  } finally {
    restore()
  }
})

test('派生 MiniMax 账号：单区化只查 routeHost 同主机（不跨区）', async () => {
  resetRegionPins()
  const calls = []
  const restore = mockFetch(async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization })
    if (String(url).includes('api.minimax.io')) return { ok: true, status: 200, json: async () => ({
      base_resp: { status_code: 0 },
      model_remains: [{ model_name: 'general', end_time: 1796400000, current_interval_status: 1, current_interval_used_percent: 30, current_weekly_status: 1, current_weekly_used_percent: 12 }],
    }) }
    return { ok: false, status: 404, json: async () => null }
  })
  try {
    const ctx = routeCtx({
      routes: { minimax2: { baseURL: 'https://api.minimax.io/v1', apiKeyEnv: 'MINIMAX_GLOBAL_KEY_2' } },
      keys: { MINIMAX_GLOBAL_KEY_2: 'sk-cp-mm2' },
    })
    const providers = await readProviders(ctx, {}, new Map())
    const der = providers.find((item) => item.id === 'minimax2')
    assert.equal(der.region, 'global')
    assert.equal(der.currency, 'USD')
    assert.deepEqual(der.windows.map((item) => [item.key, item.usedPercent]), [['5h', 30], ['week', 12]])
    assert.deepEqual(calls.map((item) => item.url), ['https://api.minimax.io/backend/account/token_plan/remains_percent'])
  } finally {
    restore()
    resetRegionPins()
  }
})

test('派生 Command Code 账号：只用自身 Key 且只打 api.commandcode.ai', async () => {
  const calls = []
  const restore = mockFetch(async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization })
    return { ok: true, status: 200, json: async () => ({ data: { credits: 5, windowLimits: { fiveHour: { used: 1, cap: 4 } } } }) }
  })
  try {
    const ctx = routeCtx({
      routes: { cc2: { baseURL: 'https://api.commandcode.ai/provider/v1', apiKeyEnv: 'COMMAND_CODE_KEY_2' } },
      keys: { COMMAND_CODE_KEY_2: 'sk-cc2' },
    })
    const providers = await readProviders(ctx, {}, new Map())
    const der = providers.find((item) => item.id === 'cc2')
    assert.equal(der.kind, 'subscription')
    assert.equal(der.family, 'command-code')
    assert.equal(der.windows[0].usedPercent, 25)
    assert.equal(calls.every((item) => item.auth === 'Bearer sk-cc2'), true)
    assert.equal(calls.some((item) => item.url.startsWith('https://api.commandcode.ai')), true)
  } finally {
    restore()
  }
})

test('discoverCustomRoutes / readCustomBalances：派生账号从自定义余额通道排除并清掉旧 custom 缓存', async () => {
  const { discoverCustomRoutes } = await import('../../src/adapters.js')
  const ctx = routeCtx({
    routes: { 'opencode-go2': OPENCODE_ROUTE, 'acme-gateway': { baseURL: 'https://relay.example.com/v1', apiKeyEnv: 'ACME_API_KEY', displayName: 'Acme' } },
    keys: { OPENCODE_API_KEY: 'sk-main', OPENCODE_API_KEY_GO2: 'sk-go2', ACME_API_KEY: 'sk-acme' },
  })
  const registry = await discoverAccounts(ctx, {})
  const discovered = discoverCustomRoutes(ctx, registry)
  assert.deepEqual(discovered.routes.map((route) => route.id), ['acme-gateway'])
  const cache = new Map()
  cache.set('custom:opencode-go2', { at: 1, data: { id: 'opencode-go2' }, until: 0, signature: 'x' })
  const calls = []
  const restore = mockFetch(async (url) => {
    calls.push(String(url))
    return customResponse({ mode: 'unrestricted', balance: 7.25 })
  })
  try {
    const custom = await readCustomBalances(ctx, cache, { registry })
    assert.deepEqual(custom.entries.map((entry) => entry.id), ['acme-gateway'])
    assert.equal(calls.includes('https://relay.example.com/v1/usage'), true)
    assert.equal(calls.some((url) => url.includes('opencode')), false)
    assert.equal(cache.has('custom:opencode-go2'), false, '旧 custom:<派生账号> 缓存被剪掉')
  } finally {
    restore()
  }
})
