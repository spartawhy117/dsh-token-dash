/**
 * External provider adapters. Endpoints and response semantics are copied from
 * the reference plugins; do not invent fields or percentages.
 */
import { isSupportedProvider, normalizeProvider, providerCurrency, providerLabel } from './providers.js'
import { deriveKeyRef, isSub2ApiShape, parseSub2ApiBalance, usageUrl } from './custom-balance.js'
import { accountQuotaUrls, deriveAccountFamily } from './accounts.js'
import {
  GLM_QUOTA_CN,
  KIMI_USAGES_CN,
  MOONSHOT_BALANCE_CN,
  PROVIDER_SOURCES,
  REGION_PROFILES,
} from './quota-sources.js'

const TIMEOUT = 6000
// 宿主服务调用没有内置超时（2026-11-23：deepseekAccount.getBalance 曾挂起 30s）。
// 超时抛 HostTimeoutError，由 errorDetail 归类 host-timeout；不吞宿主真实异常。
const HOST_TIMEOUT = 5000
class HostTimeoutError extends Error {
  constructor(label) {
    super(`host-timeout:${label}`)
    this.name = 'HostTimeout'
  }
}
async function withHostTimeout(promise, label) {
  let timer = null
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new HostTimeoutError(label)), HOST_TIMEOUT)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
// 区域端点在 quota-sources.js 的 REGION_PROFILES 里；这里保留 CN 主域别名给旧导出与测试用
const GLM_QUOTA = GLM_QUOTA_CN
const KIMI_USAGES = KIMI_USAGES_CN
// 社区与官方 CLI 实测：缺该身份头时 usages 可能直接 404（Issue #1）
const KIMI_UA = 'KimiCLI/1.6'
const KIMI_BALANCE = MOONSHOT_BALANCE_CN
const REGION_IDS = ['cn', 'global']
const OPENROUTER_CREDITS = 'https://openrouter.ai/api/v1/credits'
const OPENROUTER_KEY = 'https://openrouter.ai/api/v1/key'

export function clampPercent(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(100, n))
}

/** 可选数值：跳过 null / undefined / 空串，避免 Number(null) 变成 0。 */
function optionalNumber(...values) {
  for (const value of values) {
    if (value === undefined || value === null || value === '') continue
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return null
}

/** GLM v3 CREDIT_LIMIT：优先按 credit 字段算已用份额，percentage 由调用方兜底。 */
function glmCreditPercent(row) {
  const total = optionalNumber(row?.usage)
  if (total === null || total <= 0) return null
  const remaining = optionalNumber(row?.remaining)
  const current = optionalNumber(row?.currentValue, row?.current_value)
  let used = null
  if (remaining !== null) {
    used = current === null ? total - remaining : Math.max(total - remaining, current)
  } else if (current !== null) {
    used = current
  }
  if (used === null) return null
  return clampPercent((Math.max(0, Math.min(total, used)) / total) * 100)
}

export function parseGlmQuota(body) {
  const data = body?.data ?? body
  const rows = Array.isArray(data?.limits) ? data.limits : []
  const windows = []
  const seen = new Set()
  for (const row of rows) {
    const kind = String(row?.type ?? '').toUpperCase()
    if (kind !== 'TOKENS_LIMIT' && kind !== 'CREDIT_LIMIT') continue
    const unit = optionalNumber(row.unit)
    const count = optionalNumber(row.number)
    const key = glmWindowKey(unit, count)
    if (key === null) continue
    if (seen.has(key)) continue
    const percent = glmCreditPercent(row) ?? clampPercent(row.percentage)
    if (percent === null) continue
    const resetAt = optionalNumber(row.nextResetTime)
    seen.add(key)
    windows.push({ key, usedPercent: percent, ...(resetAt === null || resetAt <= 0 ? {} : { resetAt }), source: 'official' })
  }
  return windows
}

/** GLM window key：unit 3/4/5/1 的 length = number × 单位；unit 6 恒为周（6/7 也见过）。 */
function glmWindowKey(unit, count) {
  let minutes = null
  if (unit !== null && count !== null && count > 0) {
    if (unit === 3) minutes = count * 60
    else if (unit === 1) minutes = count * 24 * 60
    else if (unit === 5) minutes = count
    else if (unit === 6) return 'week'
  }
  if (minutes !== null) {
    if (minutes <= 360) return '5h'
    return minutes <= 13 * 24 * 60 ? 'week' : null
  }
  return unit === 3 ? '5h' : unit === 6 ? 'week' : null
}

/** Kimi 单个窗口：官方线上报文是 snake_case，官方 schema 名是 camelCase，两套都接。 */
function kimiWindow(key, raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return undefined
  const used = clampPercent(raw.used_ratio ?? raw.usedRatio ?? raw.used_percent ?? raw.usedPercent)
  if (used === null) return undefined
  return { key, usedPercent: used, resetAt: kimiReset(raw), source: 'official' }
}

/** reset_time 可能是毫秒数、数字串或 ISO 字符串（官方 schema 为 string）。 */
function kimiReset(raw) {
  const value = raw?.reset_time ?? raw?.resetTime ?? raw?.reset_at ?? raw?.resetAt
  if (value === undefined || value === null) return undefined
  const numeric = Number(value)
  if (Number.isFinite(numeric) && numeric > 0) return numeric
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : undefined
}

export function parseKimiQuota(body) {
  const record = body?.data ?? body
  const usages = record?.usages
  // 线上：usages.limit_5h / limit_7d / limit_month_total / limit_month_code；
  // 官方 schema 名：limit5h / limit7d / monthTotal / monthCode。顺序统一为 5h / week / month。
  const five = kimiWindow('5h', usages?.limit_5h ?? usages?.limit5h)
  const week = kimiWindow('week', usages?.limit_7d ?? usages?.limit7d) ?? kimiWindow('week', record?.usage)
  const month = kimiWindow('month', usages?.limit_month_code ?? usages?.monthCode)
    ?? kimiWindow('month', usages?.limit_month_total ?? usages?.monthTotal)
  const windows = [five, week, month].filter(Boolean)
  if (windows.length > 0) return windows
  // 旧结构兜底：limits[] + usage.limit / used
  const limits = Array.isArray(record?.limits) ? record.limits : []
  const legacyFive = limits
    .map((item) => {
      const detail = item?.detail ?? item
      const limit = Number(detail?.limit)
      const used = detail?.used !== undefined ? Number(detail.used) : (limit - Number(detail?.remaining))
      const percent = limit > 0 && Number.isFinite(used) ? clampPercent((used / limit) * 100) : null
      return percent === null ? null : { key: '5h', usedPercent: percent, resetAt: kimiReset(detail), source: 'official' }
    })
    .filter(Boolean)
    .sort((left, right) => (right.resetAt ?? 0) - (left.resetAt ?? 0))
  if (legacyFive[0]) windows.push(legacyFive[0])
  const usage = record?.usage
  const limit = Number(usage?.limit)
  const used = Number(usage?.used)
  if (limit > 0 && Number.isFinite(used)) windows.push({ key: 'week', usedPercent: clampPercent((used / limit) * 100), resetAt: kimiReset(usage), source: 'official' })
  return windows
}

export function parseOpenRouterCredits(body) {
  const data = body?.data ?? body
  const total = Number(data?.total_credits)
  const usage = Number(data?.total_usage)
  if (!Number.isFinite(total) || !Number.isFinite(usage)) return null
  return { amount: total - usage, currency: 'USD', status: 'ok', updatedAt: Date.now() }
}

/** OpenRouter `/api/v1/key`：任意 API key 可读的 key 级用量与上限（cap）。 */
export function parseOpenRouterKey(body) {
  const data = body?.data ?? body
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null
  const number = (value) => {
    if (value === undefined || value === null || value === '') return null
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  const parsed = {
    label: typeof data.label === 'string' ? data.label : null,
    limit: number(data.limit),
    limitRemaining: number(data.limit_remaining),
    limitReset: typeof data.limit_reset === 'string' ? data.limit_reset : null,
    usage: number(data.usage),
    usageDaily: number(data.usage_daily),
    usageWeekly: number(data.usage_weekly),
    usageMonthly: number(data.usage_monthly),
    isManagementKey: data.is_management_key === true,
  }
  const meaningful = ['limit', 'limitRemaining', 'usage', 'usageDaily', 'usageWeekly', 'usageMonthly']
  return meaningful.some((field) => parsed[field] !== null) ? parsed : null
}

async function resolveCredential(ctx, credential) {
  if (credential === undefined || credential === null) return undefined
  if (credential.type !== 'bearer' && credential.type !== 'oauth-reuse') return undefined
  return resolveKey(ctx, credential.refs ?? [])
}

async function resolveKey(ctx, names) {
  const credentials = ctx.get?.('credentials')
  if (credentials === undefined || typeof credentials.resolve !== 'function') return undefined
  for (const name of names) {
    try {
      const hit = await withHostTimeout(credentials.resolve(name), 'credentials.resolve')
      const value = hit?.value
      if (typeof value === 'string' && value.trim() !== '') return { value: value.trim(), name }
    } catch {
      // try next name
    }
  }
  return undefined
}

async function requestJson(url, headers, timeoutMs = TIMEOUT) {
  const response = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeoutMs) })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(`http-${response.status}`)
    error.status = response.status
    error.body = body
    // 429 带整数秒的 Retry-After，属于源级退避输入，不进任何展示文案
    const retryAfter = Number(response.headers?.get?.('retry-after'))
    if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfter = retryAfter
    throw error
  }
  return body
}

/** #47：错误分类（http+状态码 / timeout / network）——挂在条目 `_error`/`_quotaError` 上供日志还原原因。 */
function errorDetail(error) {
  if (error?.status !== undefined) {
    return {
      kind: 'http',
      status: error.status,
      ...(error.status >= 500 ? { upstream: true } : {}),
      ...(error.retryAfter === undefined ? {} : { retryAfter: error.retryAfter }),
    }
  }
  const name = `${error?.name ?? ''} ${error?.message ?? ''}`
  if (error?.name === 'HostTimeout') return { kind: 'host-timeout' }
  if (name.includes('Timeout') || name.includes('abort') || name.includes('Abort')) return { kind: 'timeout' }
  return { kind: 'network' }
}

async function deepseek(ctx) {
  const account = ctx.get?.('deepseekAccount')
  if (account !== undefined && typeof account.getBalance === 'function') {
    try {
      const data = await withHostTimeout(account.getBalance({ version: '1.0.2', locale: 'zh-CN', timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 }), 'deepseekAccount.getBalance')
      if (data?.status === 'ready') {
        const wallets = [...(Array.isArray(data.value) ? data.value : Object.values(data.value ?? {})), ...(data.bonusWallets ?? [])]
        const amount = wallets.filter((wallet) => wallet?.currency === undefined || wallet.currency === 'CNY')
          .reduce((sum, wallet) => sum + (Number(wallet?.balance ?? wallet?.amount) || 0), 0)
        return { id: 'deepseek-official', kind: 'api', currency: 'CNY', balance: { amount, status: 'ok', currency: 'CNY', updatedAt: Date.now() } }
      }
    } catch {
      // fall through to key
    }
  }
  const key = await resolveKey(ctx, ['DEEPSEEK_API_KEY'])
  if (key === undefined) return null
  try {
    const body = await requestJson('https://api.deepseek.com/user/balance', { authorization: `Bearer ${key.value}` })
    const amount = (body?.balance_infos ?? []).reduce((sum, item) => sum + (Number(item?.total_balance) || 0), 0)
    return { id: 'deepseek-official', kind: 'api', currency: 'CNY', balance: { amount, status: 'ok', currency: 'CNY', updatedAt: Date.now() } }
  } catch (error) {
    return { id: 'deepseek-official', kind: 'api', currency: 'CNY', _error: errorDetail(error), balance: { amount: null, status: error.status === 401 ? 'unconfigured' : 'error', currency: 'CNY', updatedAt: Date.now() } }
  }
}

function sourceOf(id) {
  return PROVIDER_SOURCES.find((item) => item.id === id)
}

function regionProfileOf(providerId, region) {
  return REGION_PROFILES[providerId]?.[region]
}

/** 解析 refs 中所有可用 Key（用于按区域挑凭据）。 */
async function resolveKeys(ctx, names) {
  const keys = []
  for (const name of names) {
    const hit = await resolveKey(ctx, [name])
    if (hit !== undefined) keys.push(hit)
  }
  return keys
}

/**
 * 区域只来自三个来源：prefs.providerRegion → 凭据名 hint → 默认 cn。
 * 不看响应判断（GLM 恒 200、Kimi 401 不指向区域、Qwen 无请求），MiniMax 例外。
 */
function resolveRegion(providerId, names, source, prefs) {
  const manual = prefs?.providerRegion?.[providerId]
  if (manual === 'cn' || manual === 'global') return { region: manual, source: 'manual' }
  const hinted = names.map((name) => source?.hint?.[name]).find((region) => region !== undefined)
  if (hinted !== undefined) return { region: hinted, source: 'hint' }
  return { region: 'cn', source: 'default' }
}

/** hint 命中该区的 Key 优先；该区没有对应凭据时退回第一把，切错区由鉴权失败暴露。 */
function pickKey(keys, source, region) {
  return keys.find((key) => source?.hint?.[key.name] === region) ?? keys[0]
}

/** GLM 恒 200：鉴权与业务失败都在 body 里，code 0 / 200 视为成功。 */
function glmBusinessError(body) {
  const code = Number(body?.code)
  if (Number.isFinite(code) && code !== 0 && code !== 200) {
    const kind = code === 401 || code === 403 || code === 1001 ? 'auth' : 'business'
    return { kind, bodyCode: code }
  }
  if (body?.success === false) return { kind: 'business' }
  return null
}

/** 同区主域失败按回退矩阵换备域；不跨区。 */
async function requestFirstOk(urls, headers, timeoutMs) {
  const list = Array.isArray(urls) ? urls : []
  let lastError
  for (const [index, url] of list.entries()) {
    try {
      return await requestJson(url, headers, timeoutMs)
    } catch (error) {
      lastError = error
      if (index === list.length - 1 || isFallbackError(error) !== true) throw error
    }
  }
  throw lastError ?? new Error('no-endpoint')
}

async function glm(ctx, prefs, account) {
  const source = sourceOf('zhipu')
  const derived = isDerived(account)
  const keys = derived
    ? await resolveKeys(ctx, account.credentialRef ? [account.credentialRef] : [])
    : await resolveKeys(ctx, ['ZAI_CODING_CN_API_KEY', 'ZHIPU_API_KEY', 'GLM_API_KEY', 'ZAI_API_KEY'])
  if (keys.length === 0) return null
  const resolved = derived
    ? { region: account.region ?? 'cn', source: 'route' }
    : resolveRegion('zhipu', keys.map((key) => key.name), source, prefs)
  const key = derived ? keys[0] : pickKey(keys, source, resolved.region)
  const profile = regionProfileOf('zhipu', resolved.region) ?? { currency: 'CNY', quota: [GLM_QUOTA] }
  const currency = profile.currency
  const base = {
    id: account.id,
    ...(derived ? { account: account.id, family: account.family } : {}),
    currency,
    region: resolved.region,
    regions: derived ? [resolved.region] : (source?.regions ?? REGION_IDS),
    regionSource: resolved.source,
  }
  const mode = prefs?.billingModes?.[account.id] ?? (derived ? prefs?.billingModes?.[account.family] : prefs?.billingModes?.zhipu)
  if (mode === 'api') return { ...base, kind: 'api', mode: 'api' }
  // 手动覆盖为订阅时，quota 失败/无窗口仍保留订阅卡（显示“套餐查询失败”），不回落 api。
  const subscription = { ...base, name: accountNameOf(account, source), kind: 'subscription', mode: 'subscription' }
  const subscriptionFallback = mode === 'subscription' ? { ...subscription, plans: [] } : null
  const unknown = { ...base, kind: 'api', mode: 'unknown' }
  const quotaUrls = derived ? filterQuotaUrls(profile.quota, account).allowed : profile.quota
  try {
    const body = await requestFirstOk(quotaUrls, { authorization: key.value })
    // 鉴权 / 业务失败都是 200 + body.code（GLM 恒 200），必须先分类再看窗口
    const business = glmBusinessError(body)
    if (business !== null) return { ...(subscriptionFallback ?? unknown), _quotaError: business }
    const windows = parseGlmQuota(body)
    if (windows.length > 0) return { ...subscription, plans: windows }
    // 响应可解析但无窗口：解析问题（quota.parse），非网络错误
    return { ...(subscriptionFallback ?? unknown), _quotaError: { kind: 'parse' } }
  } catch (error) {
    return { ...(subscriptionFallback ?? unknown), _quotaError: errorDetail(error) }
  }
}

/**
 * Kimi Coding 配额查询。
 * 返回 { state }：'no-key'（无 Coding Key 或显式 api 模式）、'ok'（含 entry）、'fallback'（自动模式下配额失败，走按量路径）。
 */
async function kimiCodingQuota(ctx, prefs, account = primaryAccount(sourceOf('moonshot'))) {
  const source = sourceOf('moonshot')
  const derived = isDerived(account)
  const keys = derived
    ? await resolveKeys(ctx, account.credentialRef ? [account.credentialRef] : [])
    : await resolveKeys(ctx, ['KIMI_API_KEY', 'KIMI_CODING_API_KEY'])
  if (keys.length === 0) return { state: 'no-key' }
  const mode = prefs?.billingModes?.[account.id] ?? (derived ? prefs?.billingModes?.[account.family] : prefs?.billingModes?.moonshot)
  if (mode === 'api') return { state: 'no-key' }
  const resolved = derived
    ? { region: account.region ?? 'cn', source: 'route' }
    : resolveRegion('moonshot', keys.map((key) => key.name), source, prefs)
  const key = derived ? keys[0] : pickKey(keys, source, resolved.region)
  const profile = regionProfileOf('moonshot', resolved.region) ?? { currency: 'CNY', quota: [KIMI_USAGES] }
  const base = {
    id: account.id,
    name: derived ? accountNameOf(account, source) : 'Kimi Coding',
    ...(derived ? { account: account.id, family: account.family } : {}),
    currency: profile.currency,
    region: resolved.region,
    regions: derived ? [resolved.region] : (source?.regions ?? REGION_IDS),
    regionSource: resolved.source,
  }
  const quotaUrls = derived ? filterQuotaUrls(profile.quota, account).allowed : profile.quota
  let quotaError = null
  try {
    const body = await requestFirstOk(quotaUrls, { authorization: `Bearer ${key.value}`, 'user-agent': KIMI_UA })
    const windows = parseKimiQuota(body)
    if (windows.length > 0) return { state: 'ok', entry: { ...base, kind: 'subscription', mode: 'subscription', plans: windows } }
    quotaError = { kind: 'parse' }
  } catch (error) {
    quotaError = errorDetail(error)
  }
  if (mode === 'subscription') return { state: 'ok', entry: { ...base, kind: 'subscription', mode: 'subscription', plans: [], _quotaError: quotaError } }
  return { state: 'fallback', quotaError, region: resolved.region, regionSource: resolved.source, currency: profile.currency }
}

async function kimi(ctx, prefs, account) {
  const source = sourceOf('moonshot')
  const current = account ?? primaryAccount(source)
  const derived = isDerived(current)
  const quota = await kimiCodingQuota(ctx, prefs, current)
  if (quota.state === 'ok') return quota.entry
  const quotaError = quota.quotaError ?? null
  // 派生账号没有 Moonshot 余额通道：只查该路由自己的 Key 与同主机 Coding 配额。
  const derivedNow = current?.primary === false
  const normal = derivedNow ? undefined : await resolveKey(ctx, ['MOONSHOT_API_KEY'])
  if (normal === undefined) {
    if (quota.state === 'no-key') return null
    return {
      id: current.id,
      ...(derived ? { account: current.id, family: current.family } : {}),
      kind: 'api',
      mode: 'unknown',
      currency: quota.currency ?? 'CNY',
      region: quota.region,
      regions: derived ? (quota.region === undefined ? [] : [quota.region]) : (source?.regions ?? REGION_IDS),
      regionSource: quota.regionSource,
      _quotaError: quotaError,
    }
  }
  // 余额 host 随区域：Kimi Coding 与 Moonshot 平台同区配对
  const resolved = resolveRegion('moonshot', [normal.name], source, prefs)
  const profile = regionProfileOf('moonshot', resolved.region) ?? { currency: 'CNY', balanceHost: KIMI_BALANCE }
  const currency = profile.currency
  const base = {
    id: current.id, kind: 'api', mode: 'unknown', currency,
    region: resolved.region, regions: source?.regions ?? REGION_IDS, regionSource: resolved.source,
    _quotaError: quotaError,
  }
  try {
    const body = await requestJson(profile.balanceHost, { authorization: `Bearer ${normal.value}` })
    const amount = Number(body?.data?.available_balance)
    const ok = Number.isFinite(amount)
    return {
      ...base,
      balance: { amount: ok ? amount : null, status: ok ? 'ok' : 'error', currency, updatedAt: Date.now(), ...(ok ? {} : { _error: { kind: 'parse' } }) },
    }
  } catch (error) {
    return { ...base, _error: errorDetail(error), balance: { amount: null, status: 'error', currency, updatedAt: Date.now() } }
  }
}

async function openrouter(ctx) {
  const key = await resolveKey(ctx, ['OPENROUTER_API_KEY'])
  if (key === undefined) return null
  const management = await resolveKey(ctx, ['OPENROUTER_MANAGEMENT_API_KEY'])
  // /credits 需要 management key（或 org-admin personal key）；/key 任意 key 可读。
  // 两路独立：普通 key 的 credits 403 不能让 /key 的有效数据一起丢失。
  const [creditsResult, keyResult] = await Promise.allSettled([
    requestJson(OPENROUTER_CREDITS, { authorization: `Bearer ${(management ?? key).value}` }),
    requestJson(OPENROUTER_KEY, { authorization: `Bearer ${key.value}` }),
  ])
  const keyInfo = keyResult.status === 'fulfilled' ? parseOpenRouterKey(keyResult.value) : null
  const keyExtras = keyInfo === null ? {} : {
    ...(keyInfo.limit === null ? {} : { keyLimit: keyInfo.limit }),
    ...(keyInfo.limitRemaining === null ? {} : { keyRemaining: keyInfo.limitRemaining }),
    ...(keyInfo.limitReset === null ? {} : { keyReset: keyInfo.limitReset }),
    ...(keyInfo.usageMonthly === null ? {} : { keyUsageMonthly: keyInfo.usageMonthly }),
    ...(keyInfo.usageDaily === null ? {} : { keyUsageDaily: keyInfo.usageDaily }),
    ...(keyInfo.usageWeekly === null ? {} : { keyUsageWeekly: keyInfo.usageWeekly }),
  }
  const keyError = keyResult.status === 'rejected' ? errorDetail(keyResult.reason) : null
  const base = { id: 'openrouter', kind: 'api', currency: 'USD' }
  const withKeyError = (entry) => (keyError === null ? entry : { ...entry, _keyError: keyError })
  if (creditsResult.status === 'fulfilled') {
    const balance = parseOpenRouterCredits(creditsResult.value)
    if (balance !== null) return withKeyError({ ...base, balance: { ...balance, ...keyExtras } })
    return withKeyError({
      ...base,
      balance: { amount: null, status: 'error', currency: 'USD', updatedAt: Date.now(), _error: { kind: 'parse' }, ...keyExtras },
    })
  }
  const creditsDetail = errorDetail(creditsResult.reason)
  if (keyInfo !== null) {
    // credits 不可用但 /key 有效：保留 key 明细，只隐藏账户余额
    return {
      ...base,
      balance: {
        amount: null,
        status: creditsDetail.status === 403 ? 'unsupported' : 'error',
        currency: 'USD',
        updatedAt: Date.now(),
        _error: creditsDetail,
        ...keyExtras,
      },
    }
  }
  return {
    ...base,
    _error: keyError ?? creditsDetail,
    balance: { amount: null, status: 'error', currency: 'USD', updatedAt: Date.now() },
  }
}

/** Qwen 仅按量；区域由凭据名决定（国际站 Key → global / USD），无请求。 */
async function qwen(ctx, prefs, account = primaryAccount(sourceOf('qwen'))) {
  const source = sourceOf('qwen')
  const derived = isDerived(account)
  const keys = derived
    ? await resolveKeys(ctx, account.credentialRef ? [account.credentialRef] : [])
    : await resolveKeys(ctx, ['DASHSCOPE_INTL_API_KEY', 'DASHSCOPE_API_KEY', 'QWEN_API_KEY'])
  if (keys.length === 0) return null
  const resolved = derived
    ? { region: account.region ?? 'cn', source: 'route' }
    : resolveRegion('qwen', keys.map((key) => key.name), source, prefs)
  const currency = regionProfileOf('qwen', resolved.region)?.currency ?? 'CNY'
  return {
    id: account.id,
    ...(derived ? { account: account.id, family: account.family } : {}),
    kind: 'api', currency,
    region: resolved.region,
    regions: derived ? [resolved.region] : (source?.regions ?? REGION_IDS),
    regionSource: resolved.source,
    balance: { amount: null, status: 'unsupported', currency, updatedAt: Date.now() },
  }
}

/** 区内只有「换个域名可能成功」的失败才换备域；鉴权 / 限流 / 业务错误不在此列。 */
function isFallbackError(error) {
  if (error?.status === undefined) return true
  return error.status === 404 || error.status === 405 || error.status >= 500
}

function primaryAccount(source) {
  return { id: source.id, family: source.id, primary: true, region: null }
}

const ACCOUNT_SUFFIXES = ['_GO', '2', '_2']

/** 派生账号的显示名：profile.displayName → 活跃路由名 → 路由 id（主账号沿用 providerLabel）。 */
function accountNameOf(account, source) {
  const base = account.family === 'zhipu' ? 'GLM Coding' : providerLabel(account.family)
  if (account.primary === true) return base
  const display = typeof account.profile?.displayName === 'string' ? account.profile.displayName.trim() : ''
  if (display !== '') return display
  if (typeof account.name === 'string' && account.name.trim() !== '') return account.name.trim()
  const id = String(account.id ?? '').toLowerCase()
  if (id === account.family) return base
  if (id.startsWith(account.family) && ACCOUNT_SUFFIXES.includes(id.slice(account.family.length))) {
    const suffix = id.slice(account.family.length).replace(/^_/, '').replace(/^GO/, '')
    return `${base} ${suffix || 2}`
  }
  return account.id
}

function accountPinKey(account, credentialName) {
  return account?.primary === false ? `${account.id}:${credentialName}` : `${account?.id ?? ''}:${credentialName}`
}

function isDerived(account) {
  return account?.primary === false
}

/** 解析 refs 中所有可用的 Key（refs 顺序）；region 提示同时用于探测顺序与「哪个区用哪把 Key」。
 * 派生账号只解析自己的单个 ref，不回退主账号 refs。 */
async function resolveCredentialSet(ctx, source, account) {
  const refs = account?.primary === false
    ? (typeof account.credentialRef === 'string' && account.credentialRef !== '' ? [account.credentialRef] : [])
    : source.credential?.refs ?? []
  const hits = []
  for (const ref of refs) {
    const hit = await resolveKey(ctx, [ref])
    if (hit !== undefined) hits.push({ ...hit, region: account?.primary === false ? account.region ?? undefined : source.quota.hint?.[ref] })
  }
  return hits
}

const REGION_PINS = new Map()
export function resetRegionPins() { REGION_PINS.clear() }

/** 区域 → 凭据：手动（该区有 Key 才生效）→ pin → 有 Key 的区域 → 其余。 */
function regionCandidates(source, prefs, hits) {
  const ids = Object.keys(source.quota.regions ?? {})
  if (ids.length === 0) return [{ region: null, hit: hits[0] }]
  const byRegion = new Map()
  for (const hit of hits) {
    if (hit.region !== undefined && !byRegion.has(hit.region)) byRegion.set(hit.region, hit)
  }
  const manual = prefs?.providerRegion?.[source.id]
  if (manual !== undefined && byRegion.has(manual)) return [{ region: manual, hit: byRegion.get(manual) }]
  const pinned = REGION_PINS.get(`${source.id}:${hits[0].name}`)
  const first = [pinned, hits[0].region, ...ids].find((id) => id !== undefined && byRegion.has(id)) ?? ids[0]
  return [first, ...ids.filter((id) => id !== first)].map((region) => ({ region, hit: byRegion.get(region) ?? hits[0] }))
}

/**
 * 派生账号的区域固定为 routeHost 声明的 region，只返回该区，不做跨区探测。
 * 同一把 Key 可能命中多区，pin 键仍按账号 + 凭据名隔离（accountPinKey）。
 */
function derivedRegionCandidates(source, account, hits) {
  const ids = Object.keys(source.quota.regions ?? {})
  if (ids.length === 0) return [{ region: null, hit: hits[0] }]
  const region = account.region ?? null
  if (region !== null && ids.includes(region)) {
    const hit = hits.find((item) => item.region === region) ?? hits[0]
    return [{ region, hit }]
  }
  // 区域未知时退回首个可用区，不再跨区探测（账号级隔离，不共享 pin）。
  return [{ region: null, hit: hits[0] }]
}

function keyKindOf(source, key) {
  for (const [prefix, kind] of source.quota.keyKinds ?? []) {
    if (key.startsWith(prefix)) return kind
  }
  return null
}

/** URL 的全部 host：主域失败按回退矩阵换同区备域，不跨区。 */
function urlHostOf(url) {
  try { return new URL(url).hostname.toLowerCase() } catch { return '' }
}

function routeHostOf(baseURL) {
  try {
    const url = new URL(String(baseURL ?? ''))
    return url.protocol === 'https:' ? url.hostname.toLowerCase() : ''
  } catch { return '' }
}

/** 派生账号只保留与 routeHost 同主机的 quota URL；主账号返回原列表。 */
function filterQuotaUrls(urls, account) {
  const list = (Array.isArray(urls) ? urls : []).filter((url) => typeof url === 'string')
  if (!isDerived(account)) return { allowed: list, skipped: [] }
  const allowedHost = String(account.allowedHost ?? routeHostOf(account.baseURL)).toLowerCase()
  const allowed = []
  const skipped = []
  for (const url of list) {
    if (allowedHost !== '' && urlHostOf(url) === allowedHost) allowed.push(url)
    else skipped.push(urlHostOf(url) || 'invalid-url')
  }
  return { allowed, skipped }
}

/** 一个区域的请求：主域失败按回退矩阵换同区备域，不跨区。 */
async function fetchRegion(urls, query, key, timeoutMs, options = {}) {
  const filtered = filterQuotaUrls(urls, options.account)
  const allowed = filtered.allowed ?? urls
  const skipped = filtered.skipped ?? []
  if (skipped.length > 0 && typeof options.onSkip === 'function') options.onSkip(skipped)
  let lastError
  for (const [index, url] of allowed.entries()) {
    try {
      return await requestJson(withQuery(url, query), { authorization: `Bearer ${key}` }, timeoutMs)
    } catch (error) {
      lastError = error
      if (index === allowed.length - 1 || isFallbackError(error) !== true) throw error
    }
  }
  throw lastError ?? new Error('no-endpoint')
}

/** sk-api-：查余额而不是套餐；区域探测与订阅一致，命中即 pin。 */
async function readPaygoBalance(ctx, prefs, source, hits, account) {
  const order = account?.primary === false
    ? derivedRegionCandidates(source, account, hits).filter((item) => item.region !== null)
    : regionCandidates(source, prefs, hits).filter((item) => item.region !== null)
  const regionIds = [...new Set(hits.map((item) => item.region).filter(Boolean))]
  const pinKey = accountPinKey(account, hits[0].name)
  const base = {
    id: account.id, name: accountNameOf(account, source), kind: 'api', mode: 'api',
    ...(regionIds.length > 0 ? { regions: regionIds } : {}),
  }
  let lastError = null
  for (const { region, hit } of order) {
    const cfg = source.quota.regions[region]
    if (account?.primary === false) {
      const { allowed, skipped } = filterQuotaUrls([cfg.balanceUrl], account)
      if (skipped.length > 0) {
        lastError = { kind: 'business', skippedHost: skipped[0] }
        continue
      }
      if (allowed.length === 0) continue
    }
    try {
      const body = await requestJson(cfg.balanceUrl, { authorization: `Bearer ${hit.value}` })
      const parsed = source.quota.paygo.parse(body)
      if (parsed.balance.status === 'ok') {
        REGION_PINS.set(pinKey, region)
        return { ...base, currency: cfg.currency, region, windows: [], balance: { ...parsed.balance, currency: cfg.currency } }
      }
      lastError = parsed.balance._error ?? { kind: 'parse' }
    } catch (error) {
      lastError = errorDetail(error)
    }
  }
  const currency = order[0] === undefined ? source.currency : source.quota.regions[order[0].region].currency
  return {
    ...base,
    currency,
    windows: [],
    balance: { amount: null, status: 'error', currency, updatedAt: Date.now(), ...(lastError === null ? {} : { _error: lastError }) },
    _quotaError: { kind: 'paygo' },
  }
}

const LEGACY_READERS = { deepseek, glm, kimi, openrouter, qwen }
const WINDOW_KEYS = new Set(['5h', 'week', 'month'])

function normalizeWindows(windows) {
  if (!Array.isArray(windows)) return []
  const out = []
  const seen = new Set()
  for (const item of windows) {
    if (item === null || item === undefined || !WINDOW_KEYS.has(item.key) || seen.has(item.key)) continue
    const usedPercent = clampPercent(item.usedPercent)
    if (usedPercent === null) continue
    seen.add(item.key)
    out.push({ ...item, usedPercent })
  }
  return out
}

/** 通用 preflight：凭据存在才拼 query；异常返回空串，不阻断主请求。 */
async function sourceQuery(ctx, source) {
  if (source.preflight === undefined) return ''
  try {
    const hit = await resolveKey(ctx, source.preflight.refs ?? [])
    if (hit === undefined) return ''
    return `${source.preflight.param}=${encodeURIComponent(hit.value)}`
  } catch {
    return ''
  }
}

function withQuery(url, query) {
  if (query === '') return url
  return `${url}${url.includes('?') ? '&' : '?'}${query}`
}

/** 可选 usage 钩子：失败只留错误详情，绝不影响余额结果与账本。 */
async function readSourceUsage(source, hit) {
  if (source.usage === undefined) return { channel: undefined, error: undefined }
  try {
    const query = source.usage.range === undefined ? '' : `range=${encodeURIComponent(source.usage.range)}`
    const body = await requestJson(withQuery(source.usage.url, query), { authorization: `Bearer ${hit.value}` })
    const parsed = source.usage.parse(body)
    return { channel: parsed?.channel ?? undefined, error: undefined }
  } catch (error) {
    return { channel: undefined, error: errorDetail(error) }
  }
}

async function readDeclarativeSource(ctx, prefs, source, previous, account = primaryAccount(source)) {
  const derived = account.primary === false
  const hits = await resolveCredentialSet(ctx, source, account)
  if (hits.length === 0) return null
  const hit = hits[0]
  const subscription = source.kind === 'subscription'
  const manual = derived ? undefined : prefs?.providerRegion?.[account.id]
  const manualMiss = manual !== undefined && !hits.some((item) => item.region === manual)
  const regionIds = [...new Set(hits.map((item) => item.region).filter(Boolean))]
  // mode 必须由 kind 派生：声明式订阅源才是订阅；写成常量会把 api 源固化成订阅（cost=0）
  const base = {
    id: account.id,
    name: accountNameOf(account, source),
    kind: source.kind,
    mode: subscription ? 'subscription' : 'api',
    currency: source.currency,
    ...(derived ? { account: account.id, family: account.family } : {}),
    ...(regionIds.length > 0 ? { regions: regionIds } : {}),
    ...(manualMiss ? { manualMiss: true } : {}),
  }
  if (derived && account.region !== null && account.region !== undefined) base.region = account.region
  // 按量 Key：不查套餐，改查余额（regionCandidates 复用）
  if (keyKindOf(source, hit.value) === 'paygo') return readPaygoBalance(ctx, prefs, source, hits, account)
  const query = derived ? '' : await sourceQuery(ctx, source)
  const order = derived ? derivedRegionCandidates(source, account, hits) : regionCandidates(source, prefs, hits)
  let body
  let parsedBody = null
  let chosen = null
  let auth = null
  let lastError = null
  try {
    for (const { region: regionId, hit: cred } of order) {
      const urls = [regionId === null ? source.quota.url : source.quota.regions[regionId].urls[0],
        regionId === null ? source.quota.fallbackUrl : undefined].filter((url) => typeof url === 'string')
      try {
        const candidate = await fetchRegion(urls, query, cred.value, source.quota.probeTimeoutMs, { account })
        const parsed = source.quota.parse(candidate)
        if (parsed?.businessError !== undefined) {
          auth = { ...parsed.businessError, region: regionId }
          // 鉴权失败是「这把 Key 不属于该区」的唯一可靠信号，继续探下一区
          if (parsed.businessError.kind === 'auth' && regionId !== null) continue
          break
        }
        body = candidate
        parsedBody = parsed
        chosen = regionId
        break
      } catch (error) {
        // 只有多区域源才把 401/403 当作「Key 不属于该区」；单区域源交给失败收尾
        if (regionId !== null && (error.status === 401 || error.status === 403)) {
          auth = { kind: 'auth', status: error.status, region: regionId }
          continue
        }
        // 网络 / 5xx / 429 / 单区域鉴权失败都不是区域证据，停止探测
        lastError = error
        break
      }
    }
    if (body === undefined) {
      if (auth?.kind === 'auth') REGION_PINS.delete(accountPinKey(account, hits[0].name))
      if (subscription && lastError === null && auth !== null) {
        const cfg = source.quota.regions?.[auth.region]
        const manualHit = derived ? false : prefs?.providerRegion?.[account.id] === auth.region
        return {
          ...base,
          windows: [],
          ...(cfg === undefined ? {} : { currency: cfg.currency }),
          _quotaError: { ...auth, tried: order.length, manual: manualHit },
        }
      }
      throw lastError ?? Object.assign(new Error('auth'), { status: 401 })
    }
    if (chosen !== null) {
      REGION_PINS.set(accountPinKey(account, hits[0].name), chosen)
      base.currency = source.quota.regions[chosen].currency
      base.region = chosen
    }
  } catch (error) {
    const detail = errorDetail(error)
    // 限流复用上一份快照，避免卡片在 429 时闪成「查询失败」；退避由缓存 until 承担
    if (error.status === 429 && previous !== null && previous !== undefined) {
      return { ...previous, _quotaError: detail, _rateLimited: true, fetchedAt: Date.now() }
    }
    const status = error.status === 401 ? 'unconfigured' : 'error'
    return {
      ...base,
      windows: [],
      ...(subscription ? {} : { balance: { amount: null, status, currency: base.currency, updatedAt: Date.now() } }),
      _quotaError: detail,
    }
  }
  const parsed = parsedBody ?? source.quota.parse(body)
  if (parsed?.businessError !== undefined) return { ...base, windows: [], _quotaError: parsed.businessError }
  if (parsed?.unlimited === true) return { ...base, windows: [], _quotaError: { kind: 'unlimited' } }
  const windows = normalizeWindows(Array.isArray(parsed) ? parsed : parsed?.windows)
  const balance = Array.isArray(parsed) ? undefined : parsed?.balance
  // 派生账号只查额度端点，不触发可选的 usage 渠道钩子（KEY 只发往同主机官方端点）。
  const usage = derived ? { channel: undefined, error: undefined } : await readSourceUsage(source, hit)
  const extra = {
    ...(balance === undefined ? {} : { balance }),
    ...(usage.channel === undefined ? {} : { channel: usage.channel }),
    ...(usage.error === undefined ? {} : { _channelError: usage.error }),
  }
  if (windows.length === 0 && balance === undefined) return { ...base, windows: [], _quotaError: { kind: 'parse' }, ...extra }
  return { ...base, windows, ...extra }
}

async function readSource(ctx, prefs, source, previous, account = primaryAccount(source)) {
  if (source.legacy !== undefined) {
    const reader = LEGACY_READERS[source.legacy]
    return reader(ctx, prefs, account)
  }
  return readDeclarativeSource(ctx, prefs, source, previous, account)
}

/** 订阅重查专用：Kimi 只查 Coding 配额，不请求 moonshot 余额。 */
async function readKimiSubscription(ctx, prefs, account = primaryAccount(sourceOf('moonshot'))) {
  const quota = await kimiCodingQuota(ctx, prefs, account)
  if (quota.state === 'ok') return quota.entry
  if (quota.state === 'fallback') {
    return {
      id: account.id,
      ...(isDerived(account) ? { account: account.id, family: account.family } : {}),
      kind: 'api', mode: 'unknown', currency: 'CNY', _quotaError: quota.quotaError ?? null,
    }
  }
  return null
}

const TTL_OK = 60000
const TTL_FAIL = 10000
const subscriptionWindows = (entry) => (Array.isArray(entry?.windows) ? entry.windows : Array.isArray(entry?.plans) ? entry.plans : [])
const hasSubscriptionEvidence = (entry) => entry?.kind === 'subscription' && subscriptionWindows(entry).length > 0
const hasDerivedAccountEvidence = (source, entry) => hasSubscriptionEvidence(entry) || (source?.id === 'minimax' && entry?.mode === 'api' && entry?.balance?.status === 'ok')
const quotaErrorOf = (entry) => entry?._quotaError ?? entry?.quotaError ?? null

/** 限流条目按 Retry-After 延后重试，成功 60s / 失败 10s 的基线不变。 */
function cacheExpiry(data, now) {
  const retryAfter = data?._rateLimited === true ? Number(data?._quotaError?.retryAfter) : NaN
  if (Number.isFinite(retryAfter) && retryAfter > 0) return now + Math.max(TTL_FAIL, retryAfter * 1000)
  return now + (data === null || data?._rateLimited === true ? TTL_FAIL : TTL_OK)
}

/** force：忽略源 until（仍复用 in-flight promise；失败沿用旧快照 + _stale 的收尾逻辑不变）。 */
async function readCachedSource(ctx, prefs, source, cache, force = false, account = primaryAccount(source)) {
  const now = Date.now()
  const cached = cache.get(account.id)
  const previous = cached?.data ?? null
  const previousHasEvidence = hasSubscriptionEvidence(previous)
  if (cached?.promise !== undefined && cached.promise !== null) return cached.promise
  if (force !== true && cached !== undefined && cached.promise === null && now < (cached.until ?? now)) return cached.data
  const promise = readSource(ctx, prefs, source, previous, account)
    .then((data) => {
      const at = Date.now()
      const noDerivedQuota = account.primary === false && source.kind === 'subscription' && !hasDerivedAccountEvidence(source, data)
      const detail = quotaErrorOf(data)
      const keepPrevious = noDerivedQuota && previousHasEvidence && detail?.kind !== 'unlimited'
      const keepRateLimited = account.primary === false && data?._rateLimited === true && previousHasEvidence
      const stalePrevious = (keepPrevious || keepRateLimited)
        ? { ...previous, _stale: true, ...(detail === null ? {} : { _quotaError: detail }), fetchedAt: at }
        : null
      // null 且有旧值时降级沿用旧快照（保留 _stale 标记），TTL 仍按失败档 10s 重试；
      // 无旧值的确定性 :none 维持 data=null，避免掩盖"Key 真被删除"。
      const stored = stalePrevious ?? (noDerivedQuota ? null : data === null && previous !== null ? { ...previous, _stale: true } : data)
      const failed = data === null || data?._rateLimited === true || noDerivedQuota
      const until = data?._rateLimited === true ? cacheExpiry(data, at) : failed ? at + TTL_FAIL : cacheExpiry(data, at)
      cache.set(account.id, { at, ok: !failed, data: stored, promise: null, until, ...(failed && detail !== null ? { error: detail } : {}) })
      // 派生账号没有有效窗口时，返回值仍要区分「本轮真失败（带 _quotaError）」与「凭据未命中（null）」；
      // 占位快照由 readProviders 统一按 derivedErrors / 缓存失败态生成，不在这里伪造条目。
      if (account.primary === false && data === null && stored !== null) return stored
      if (noDerivedQuota && stored === null) return { ...(data ?? {}), windows: [], _quotaError: detail ?? (data === null ? { kind: 'missing-credential', refs: account.credentialRef ? [account.credentialRef] : [] } : { kind: 'no-quota' }) }
      return stalePrevious ?? data
    })
    .catch((error) => {
      const at = Date.now()
      const stored = previous !== null ? { ...previous, _stale: true, _quotaError: errorDetail(error) } : null
      cache.set(account.id, { at, ok: false, data: stored, promise: null, until: at + TTL_FAIL, error: errorDetail(error) })
      if (account.primary === false && previousHasEvidence) return stored
      throw error
    })
  cache.set(account.id, { at: cached?.at ?? 0, ok: cached?.ok === true, data: cached?.data ?? null, promise, until: cached?.until ?? null })
  return promise
}

function visibleEntry(entry, prefs) {
  return entry !== null && prefs?.billingModes?.[entry.id] !== 'hide'
}

/** Adapter → VM boundary: normalize ad-hoc adapter rows into ProviderSnapshot. */
export function toSnapshot(entry) {
  const error = entry.error ?? entry._error ?? null
  const quotaError = entry.quotaError ?? entry._quotaError ?? null
  const balance = entry.balance ?? null
  const status = error !== null
    ? 'error'
    : balance?.status === 'unconfigured'
      ? 'unconfigured'
      : balance?.status === 'error'
        ? 'error'
        : 'ok'
  return {
    id: entry.id,
    name: entry.name,
    kind: entry.kind === 'subscription' ? 'subscription' : 'api',
    currency: entry.currency,
    ...(entry.family === undefined ? {} : { family: entry.family }),
    status,
    balance,
    // 渠道侧只读用量与限流标记：仅展示用，不参与计价（REQ-04）
    ...(entry.channel === undefined ? {} : { channel: entry.channel }),
    ...(entry._channelError === undefined ? {} : { channelError: entry._channelError }),
    rateLimited: entry._rateLimited === true,
    stale: entry._stale === true,
    mode: entry.mode === 'subscription' || entry.mode === 'api' ? entry.mode : 'unknown',
    ...(entry.region === undefined ? {} : { region: entry.region }),
    ...(entry.regions === undefined ? {} : { regions: entry.regions }),
    ...(entry.regionSource === undefined ? {} : { regionSource: entry.regionSource }),
    ...(entry.manualMiss === true ? { manualMiss: true } : {}),
    windows: Array.isArray(entry.windows) ? entry.windows : Array.isArray(entry.plans) ? entry.plans : [],
    error,
    quotaError,
    fetchedAt: entry.fetchedAt ?? Date.now(),
  }
}

const CUSTOM_CACHE_PREFIX = 'custom:'
const CUSTOM_MAX = 5
const CUSTOM_MAX_BYTES = 256 * 1024
const CUSTOM_TTL = {
  ok: 60000,
  unsupported: 86400000,
  auth: 3600000,
  'no-credential': 3600000,
  error: 300000,
}

function customCacheKey(id) {
  return `${CUSTOM_CACHE_PREFIX}${id}`
}

function customSignature(route) {
  return `${route.baseURL}\n${route.credentialRef}`
}

function customTtl(kind, retryAfter) {
  if (kind === 'limited') {
    const seconds = Number(retryAfter)
    return Number.isFinite(seconds) && seconds > 0 ? Math.max(10000, seconds * 1000) : 300000
  }
  return CUSTOM_TTL[kind] ?? CUSTOM_TTL.error
}

function pruneCustomCache(cache, activeIds) {
  for (const key of [...cache.keys()]) {
    if (!key.startsWith(CUSTOM_CACHE_PREFIX)) continue
    if (!activeIds.has(key.slice(CUSTOM_CACHE_PREFIX.length))) cache.delete(key)
  }
}

function readCustomProfiles(ctx) {
  const settings = ctx.get?.('settings')
  if (settings === undefined || typeof settings.describe !== 'function') return { ok: false, reason: 'no-settings' }
  try {
    const descriptors = settings.describe({ redactSecrets: true })
    const llm = ctx.get?.('llm')
    if (Array.isArray(descriptors) && typeof llm?.listConfigurableProviders === 'function') {
      // The host resolves overrides. Never mix a shadowed URL with the active credential reference.
      const directory = llm.listConfigurableProviders()
      if (!Array.isArray(directory)) return { ok: false, reason: 'settings-error' }
      const sections = new Map(descriptors.map(item => [item.ns, item.value]))
      const providers = Object.create(null)
      for (const { provider, settingsNs, settingsPath } of directory) {
        if (typeof provider !== 'string' || !settingsNs || !Array.isArray(settingsPath)) continue
        const section = sections.get(settingsNs)
        // Fixed fields such as provider are omitted by the volatile settings form.
        if (!section) continue
        if (settingsPath.length === 0 && (section.provider === undefined || section.provider === provider)) {
          providers[provider] = section
        } else if (settingsPath.length === 2 && settingsPath[0] === 'providers' && settingsPath[1] === provider) {
          providers[provider] = section?.providers?.[provider]
        }
      }
      return { ok: true, providers }
    }
    const descriptor = Array.isArray(descriptors) ? descriptors.find((item) => item?.ns === 'llm-pi-ai') : undefined
    const providers = descriptor?.value?.providers
    if (providers === null || typeof providers !== 'object' || Array.isArray(providers)) return { ok: false, reason: 'no-profile' }
    return { ok: true, providers }
  } catch {
    return { ok: false, reason: 'settings-error' }
  }
}

function readActiveProviders(ctx) {
  const llm = ctx.get?.('llm')
  if (llm === undefined || typeof llm.listProviders !== 'function') return { ok: false, reason: 'no-llm' }
  try {
    const list = llm.listProviders()
    if (!Array.isArray(list)) return { ok: false, reason: 'no-llm' }
    return { ok: true, list }
  } catch {
    return { ok: false, reason: 'no-llm' }
  }
}

/**
 * 活跃路由候选：同时读 listProviders（活跃）与 settings 路由配置（baseURL）。
 * 旧宿主缺任一能力时整体跳过派生（主账号行为不变）。
 */
function readRouteCandidates(ctx) {
  const active = readActiveProviders(ctx)
  if (!active.ok) return { ok: false, reason: active.reason }
  const profiles = readCustomProfiles(ctx)
  if (!profiles.ok) return { ok: false, reason: profiles.reason }
  const activeNames = new Map()
  for (const item of active.list) {
    const id = normalizeProvider(item?.id)
    if (id !== 'unknown') activeNames.set(id, typeof item?.name === 'string' ? item.name : id)
  }
  // 活跃清单里非内置（自定义）路由即视为仍存在；内置 family 由静态 registry 保证。
  const activeIds = [...activeNames.keys()]
    .filter((id) => !isSupportedProvider(id))
    .sort()
  const list = []
  for (const [rawId, profile] of Object.entries(profiles.providers)) {
    const id = normalizeProvider(rawId)
    if (id === 'unknown' || isSupportedProvider(id)) continue
    if (!activeNames.has(id)) continue
    if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) continue
    const baseURL = typeof profile.baseURL === 'string' ? profile.baseURL.trim() : ''
    if (baseURL === '') continue
    const credentialRef = typeof profile.apiKeyEnv === 'string' && profile.apiKeyEnv.trim() !== ''
      ? profile.apiKeyEnv.trim()
      : deriveKeyRef(id)
    list.push({ id, baseURL, credentialRef, profile, activeName: activeNames.get(id) ?? id })
  }
  list.sort((left, right) => left.id.localeCompare(right.id))
  return { ok: true, routes: list, activeIds }
}

/** 派生账号的 route host：从命中 source.routeHosts 的相同 baseURL 反查（已由 deriveAccountFamily 保证）。 */
function principalHostFor(baseURL, family) {
  try {
    const url = new URL(String(baseURL ?? ''))
    if (url.protocol !== 'https:') return null
    const source = PROVIDER_SOURCES.find((item) => item.id === family)
    const hosts = Array.isArray(source?.routeHosts) ? source.routeHosts : []
    const hostname = url.hostname.toLowerCase()
    for (const item of hosts) {
      if (String(item.host ?? '').toLowerCase() !== hostname) continue
      if (typeof item.pathIncludes === 'string' && !url.pathname.includes(item.pathIncludes)) continue
      return hostname
    }
    return null
  } catch {
    return null
  }
}

function makeById(accounts) {
  const map = Object.create(null)
  for (const account of accounts) map[account.id] = account
  return map
}

function frozenCopy(account) {
  return Object.freeze({ ...account })
}

/**
 * 本轮不可变 AccountRegistry：主账号（每 family 一条）+ 由 routeHosts 派生的额外账号。
 * 纯读取宿主配置，不发请求、不读凭据值；返回深度冻结对象，不暴露可变内部结构。
 * 返回值形状：{ accounts, byId, derivedIds, skips, activeIds, ok?, reason? }。
 */
export async function discoverAccounts(ctx, prefs) {
  const primaries = PROVIDER_SOURCES.map((source) => frozenCopy({ id: source.id, family: source.id, primary: true }))
  const skips = []
  const derived = []
  const candidates = readRouteCandidates(ctx)
  if (!candidates.ok) {
    // 旧宿主 / 缺服务：派生整体跳过，仍返回主账号 registry。
    return Object.freeze({
      accounts: Object.freeze(primaries),
      byId: Object.freeze(makeById(primaries)),
      derivedIds: Object.freeze([]),
      skips: Object.freeze(skips),
      activeIds: null,
      ok: false,
      reason: candidates.reason,
    })
  }
  for (const route of candidates.routes) {
    const hit = deriveAccountFamily(route.baseURL)
    if (hit === null) continue
    const source = PROVIDER_SOURCES.find((item) => item.id === hit.family)
    if (source === undefined || source.kind !== 'subscription') continue
    const allowedHost = principalHostFor(route.baseURL, hit.family)
    if (allowedHost === null) continue
    derived.push({
      id: route.id,
      family: hit.family,
      primary: false,
      region: hit.region,
      credentialRef: route.credentialRef,
      allowedHost,
      baseURL: route.baseURL,
      name: route.activeName,
    })
  }
  derived.sort((left, right) => left.id.localeCompare(right.id))
  const capped = derived.slice(0, CUSTOM_MAX).map(frozenCopy)
  for (const extra of derived.slice(CUSTOM_MAX)) skips.push(Object.freeze({ id: extra.id, reason: 'over-limit' }))
  const all = [...primaries, ...capped]
  const derivedIds = derived.slice(0, CUSTOM_MAX).map((item) => item.id)
  return Object.freeze({
    accounts: Object.freeze(all),
    byId: Object.freeze(makeById(all)),
    derivedIds: Object.freeze(derivedIds),
    skips: Object.freeze(skips),
    activeIds: Object.freeze([...new Set(candidates.activeIds ?? [])]),
    ok: true,
  })
}

/** 只发现 DSH llm-pi-ai 中“活跃 + 自定义 + 有 baseURL”的路由；官方路由跳过。 */
export function discoverCustomRoutes(ctx, registry) {
  const derivedIds = new Set(Array.isArray(registry?.derivedIds) ? registry.derivedIds : [])
  const profiles = readCustomProfiles(ctx)
  if (!profiles.ok) return { routes: [], skip: profiles.reason, total: 0 }
  const active = readActiveProviders(ctx)
  if (!active.ok) return { routes: [], skip: active.reason, total: 0 }

  const activeNames = new Map()
  for (const item of active.list) {
    const id = normalizeProvider(item?.id)
    if (id !== 'unknown') activeNames.set(id, typeof item?.name === 'string' ? item.name : id)
  }

  const routes = []
  for (const [rawId, profile] of Object.entries(profiles.providers)) {
    const id = normalizeProvider(rawId)
    if (id === 'unknown' || isSupportedProvider(id)) continue
    // 已派生的账号不回退到 Sub2API 余额探测（即使配额查询失败）。
    if (derivedIds.has(id)) continue
    if (!activeNames.has(id)) continue
    if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) continue
    const baseURL = typeof profile.baseURL === 'string' ? profile.baseURL.trim() : ''
    if (baseURL === '') continue
    const credentialRef = typeof profile.apiKeyEnv === 'string' && profile.apiKeyEnv.trim() !== ''
      ? profile.apiKeyEnv.trim()
      : deriveKeyRef(id)
    const label = typeof profile.displayName === 'string' && profile.displayName.trim() !== ''
      ? profile.displayName.trim()
      : activeNames.get(id) ?? id
    routes.push({ id, name: label, baseURL, credentialRef })
  }
  routes.sort((left, right) => left.id.localeCompare(right.id))
  return { routes: routes.slice(0, CUSTOM_MAX), skip: null, total: routes.length }
}

function probeOf(result) {
  return {
    ok: result.kind === 'ok',
    mode: result.mode ?? null,
    errorKind: result.kind === 'ok' ? null : result.errorKind ?? result.kind,
    httpStatus: result.httpStatus ?? null,
  }
}

async function requestCustomJson(url, headers) {
  const response = await fetch(url, {
    headers: { accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(TIMEOUT),
    redirect: 'error',
  })
  const text = await response.text()
  if (text.length > CUSTOM_MAX_BYTES) {
    const error = new Error('body-too-large')
    error.kind = 'parse'
    throw error
  }
  let body = null
  try { body = JSON.parse(text) } catch { body = null }
  if (!response.ok) {
    const error = new Error(`http-${response.status}`)
    error.status = response.status
    error.body = body
    const retryAfter = Number(response.headers?.get?.('retry-after'))
    if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfter = retryAfter
    throw error
  }
  if (body === null) {
    const error = new Error('invalid-json')
    error.kind = 'parse'
    throw error
  }
  return body
}

async function fetchCustomBalance(ctx, route) {
  const url = usageUrl(route.baseURL)
  if (url === null) return { kind: 'unsupported', errorKind: 'parse', reason: 'invalid-url' }
  const key = await resolveKey(ctx, [route.credentialRef])
  if (key === undefined) return { kind: 'no-credential' }
  let body
  try {
    body = await requestCustomJson(url, { authorization: `Bearer ${key.value}` })
  } catch (error) {
    if (error?.kind === 'parse') return { kind: 'unsupported', errorKind: 'parse', reason: 'parse' }
    const detail = errorDetail(error)
    const status = Number(error?.status)
    if (status === 401 || status === 403) return { kind: 'auth', errorKind: detail.kind, httpStatus: status }
    if (status === 404) return { kind: 'unsupported', errorKind: detail.kind, httpStatus: status, reason: 'not-found' }
    if (status === 429) return { kind: 'limited', errorKind: detail.kind, httpStatus: status, retryAfter: error?.retryAfter }
    return { kind: 'error', errorKind: detail.kind, httpStatus: Number.isFinite(status) ? status : null }
  }
  if (!isSub2ApiShape(body)) return { kind: 'unsupported', errorKind: 'parse', reason: 'shape' }
  const parsed = parseSub2ApiBalance(body)
  if (parsed === null) return { kind: 'unsupported', errorKind: 'parse', reason: 'balance' }
  return {
    kind: 'ok',
    mode: typeof body.mode === 'string' ? body.mode : null,
    entry: {
      id: route.id,
      name: route.name,
      kind: 'api',
      mode: 'api',
      // provider 币种保持本地计价（未知 id 默认 CNY，可被 prefs 覆盖）；余额自己的币种在 balance.currency。
      currency: providerCurrency(route.id),
      balance: { ...parsed, updatedAt: Date.now() },
      fetchedAt: Date.now(),
    },
  }
}

function storeCustomResult(cache, key, route, result, previous, signature) {
  const now = Date.now()
  let data = null
  if (result.kind === 'ok') data = result.entry
  else if (result.kind === 'limited' && previous !== null) data = { ...previous, _rateLimited: true, _stale: true }
  else if (result.kind === 'error' && previous !== null) data = { ...previous, _stale: true }
  cache.set(key, {
    at: now,
    data,
    until: now + customTtl(result.kind, result.retryAfter),
    signature,
    probe: { ...probeOf(result), provider: route.id },
  })
  return data
}

/**
 * 读取所有活跃自定义 provider 的 Sub2API 余额。
 * 成功 60s / 确定性失效 24h / 鉴权 1h / 瞬时错误 5min；自定义缓存键 custom:<id>。
 * options.force：忽略 until（signature 变化逻辑与旧快照沿用口径不变）。
 * @returns {{ entries: object[], probes: object[], skip: string | null, total: number }}
 */
export async function readCustomBalances(ctx, cache, options = {}) {
  const discovered = discoverCustomRoutes(ctx, options?.registry)
  const activeIds = new Set(discovered.routes.map((route) => route.id))
  pruneCustomCache(cache, activeIds)
  if (discovered.skip !== null) return { entries: [], probes: [], skip: discovered.skip, total: 0 }

  const force = options?.force === true
  const now = Date.now()
  const settled = await Promise.allSettled(discovered.routes.map(async (route) => {
    const key = customCacheKey(route.id)
    const signature = customSignature(route)
    const cached = cache.get(key)
    const usable = cached?.signature === signature ? cached : null
    if (force !== true && usable !== null && now < (usable.until ?? 0)) {
      return { entry: usable.data ?? null, probe: { ...(usable.probe ?? probeOf({ kind: 'unsupported' })), provider: route.id, cached: true } }
    }
    const result = await fetchCustomBalance(ctx, route)
    const entry = storeCustomResult(cache, key, route, result, usable?.data ?? null, signature)
    return { entry, probe: { ...probeOf(result), provider: route.id, cached: false } }
  }))

  const entries = []
  const probes = []
  for (const result of settled) {
    if (result.status === 'fulfilled') {
      if (result.value.entry !== null) entries.push(result.value.entry)
      probes.push(result.value.probe)
    } else {
      probes.push({ provider: 'unknown', ok: false, errorKind: 'network', httpStatus: null, cached: false })
    }
  }
  return { entries, probes, skip: null, total: discovered.total }
}

/**
 * Query configured providers; each failure is isolated. Balance/credits are always requested
 * (P2 shows them regardless of the P1-only toggle, #31). 空档原因挂在返回数组的 `misses` 上：
 * `<id>:none` 未配置、`:error` 请求失败、`:hidden` 被计费模式隐藏。
 * 缓存按源保存在调用方传入的 Map 中：成功 60s、失败 10s，并发复用 promise。
 * options.force：忽略源 until / 自定义余额 until（宿主按 refreshMs 拍点全量探测时用），并透传给 readCustomBalances。
 */
export async function readProviders(ctx, prefs, cache = new Map(), options = {}) {
  const force = options?.force === true
  const registry = options?.registry ?? await discoverAccounts(ctx, prefs)
  const accounts = Array.isArray(registry?.accounts) ? registry.accounts : PROVIDER_SOURCES.map((source) => primaryAccount(source))
  const timings = []
  const results = await Promise.allSettled(accounts.map(async (account) => {
    const startedAt = Date.now()
    try {
      const source = sourceOf(account.family)
      if (source === undefined) return null
      return await readCachedSource(ctx, prefs, source, cache, force, account)
    } finally {
      timings.push({ id: account.id, ms: Date.now() - startedAt })
    }
  }))
  const out = []
  const misses = []
  const failures = []
  // 每个派生订阅账号本轮的真实失败原因（与 failures 的日志口径分离）：
  // 结果 value 自带的 _quotaError（404/503/解析失败等）优先，其次是凭据未命中的 missing-credential。
  const derivedErrors = new Map()
  results.forEach((result, index) => {
    const account = accounts[index]
    const id = account.id
    if (result.status !== 'fulfilled') {
      misses.push(`${id}:error`)
      failures.push({ id, error: errorDetail(result.reason), ...(account.primary === false ? { account: id } : {}) })
      if (account.primary === false) derivedErrors.set(id, errorDetail(result.reason))
      return
    }
    if (result.value === null) {
      // 声明式源返回 null 即凭据未命中；并入 failures 以便 detect.fail 归因（不改变 :none 契约）
      const source = sourceOf(account.family)
      const refs = account.primary === false
        ? (account.credentialRef ? [account.credentialRef] : [])
        : (source?.credential?.refs ?? [])
      misses.push(`${id}:none`)
      if (refs.length > 0) failures.push({ id, error: { kind: 'missing-credential', refs }, ...(account.primary === false ? { account: id } : {}) })
      if (account.primary === false) derivedErrors.set(id, { kind: 'missing-credential', refs })
      return
    }
    if (visibleEntry(result.value, prefs) !== true) { misses.push(`${id}:hidden`); return }
    const value = result.value
    const source = sourceOf(account.family)
    if (account.primary === false && source?.kind === 'subscription' && !hasDerivedAccountEvidence(source, value)) {
      misses.push(`${id}:no-quota`)
      const detail = quotaErrorOf(value)
      if (detail !== null) failures.push({ id, error: detail, account: id })
      derivedErrors.set(id, detail ?? { kind: 'no-quota' })
      return
    }
    const family = account.family
    value.currency = value.currency ?? providerCurrency(family)
    out.push(toSnapshot({ ...value, ...(account.primary === false ? { family } : {}) }))
  })
  const customStartedAt = Date.now()
  const custom = await readCustomBalances(ctx, cache, { force, registry })
  timings.push({ id: 'custom-balances', ms: Date.now() - customStartedAt })
  for (const entry of custom.entries) {
    if (visibleEntry(entry, prefs) !== true) continue
    if (out.some((item) => item.id === entry.id)) continue
    out.push(toSnapshot(entry))
  }
  out.customProbes = custom.probes
  out.customSkip = custom.skip
  out.misses = misses
  out.failures = failures
  // 账号登记与观测分离：registry 中已配置的派生订阅账号，即使本轮没有快照，
  // 也保留一条可渲染的占位快照（失败状态由 failures / quotaError 表达，不整行消失）。
  const failedIds = new Map(failures.filter((item) => item.account !== undefined || item.id !== undefined)
    .map((item) => [item.id, item]))
  for (const account of accounts) {
    if (account.primary !== false) continue
    if (out.some((item) => item.id === account.id)) continue
    if (prefs?.billingModes?.[account.id] === 'hide') continue
    const source = sourceOf(account.family)
    if (source?.kind !== 'subscription') continue
    const family = account.family
    const failure = failedIds.get(account.id)
    const cachedError = cache.get(account.id)?.error
    const detail = derivedErrors.get(account.id) ?? cachedError ?? failure?.error ?? null
    const quotaError = detail === undefined || detail === null
      ? { kind: 'loading' }
      : (detail.kind === 'http' ? { kind: 'http', status: detail.status } : { kind: detail.kind ?? 'error' })
    out.push(toSnapshot({
      id: account.id,
      name: accountNameOf(account, source),
      kind: 'subscription',
      mode: 'subscription',
      currency: providerCurrency(family),
      family,
      windows: [],
      _quotaError: quotaError,
      fetchedAt: Date.now(),
    }))
  }
  // 缓存命中的源计时趋近 0，最慢者即真实拖慢探测的源
  out.slowest = timings.length === 0 ? null : timings.reduce((a, b) => (b.ms > a.ms ? b : a))
  return out
}

/**
 * P3「重新检测」专用：只重查订阅账号的配额，绕过缓存。
 * 按同一 registry 遍历主账号与派生账号；仅返回 subscription 条目（旧 GLM/Kimi 保持回落行为）。
 * 第三参 registry 可选，未提供时内部发现一次。
 */
export async function readSubscriptions(ctx, prefs, registry) {
  const resolved = registry ?? await discoverAccounts(ctx, prefs)
  const accounts = (Array.isArray(resolved?.accounts) ? resolved.accounts : [])
    .filter((account) => sourceOf(account.family)?.kind === 'subscription')
    .map((account) => ({ account, source: sourceOf(account.family) }))
  const results = await Promise.allSettled(accounts.map(({ account, source }) => (
    source.legacy === 'kimi' ? readKimiSubscription(ctx, prefs, account) : readSource(ctx, prefs, source, null, account)
  )))
  const out = []
  const failures = []
  results.forEach((result, index) => {
    const { account, source } = accounts[index]
    if (result.status !== 'fulfilled') {
      failures.push({ id: account.id, error: errorDetail(result.reason), ...(account.primary === false ? { account: account.id } : {}) })
      return
    }
    if (result.value === null) {
      if (account.primary === false) {
        const refs = account.credentialRef ? [account.credentialRef] : []
        failures.push({ id: account.id, error: { kind: 'missing-credential', refs }, account: account.id })
      }
      return
    }
    if (account.primary === false && (result.value.kind !== 'subscription' || subscriptionWindows(result.value).length === 0)) {
      const detail = quotaErrorOf(result.value)
      if (detail !== null) failures.push({ id: account.id, error: detail, account: account.id })
      return
    }
    // 旧源（GLM / Kimi）配额失败时可能回落 API 条目，保留旧行为；新源只保留订阅条目。
    const legacy = source.legacy !== undefined
    if (result.value.kind !== 'subscription' && legacy !== true) return
    if (visibleEntry(result.value, prefs) !== true) return
    const value = result.value
    out.push(toSnapshot({ ...value, ...(account.primary === false ? { family: account.family } : {}) }))
  })
  out.failures = failures
  return out
}

/** #46/#47：按 §2.5 adapter.* 事件表记侦测结果与错误原因——只记状态/计数/错误分类，不记 Key/响应体（脱敏约束）。 */
export function logAdapterEvents(log, providers) {
  // 错误详情合并进 meta：kind=http 时带 status，便于报障还原原因
  const errorMeta = (detail) => (detail === null || detail === undefined
    ? {}
    : detail.kind === 'http'
      ? { errorKind: detail.kind, httpStatus: detail.status, ...(detail.retryAfter === undefined ? {} : { retryAfter: detail.retryAfter }) }
      : { errorKind: detail.kind, ...(detail.bodyCode === undefined ? {} : { bodyCode: detail.bodyCode }) })
  for (const raw of providers) {
    // 派生账号按 family 分派模块，事件 meta 追加 account（主账号省略）。
    const familyId = raw.family ?? raw.id
    const accountMeta = raw.family === undefined || raw.family === raw.id ? {} : { account: raw.id }
    const item = accountMeta.account === undefined ? raw : { ...raw, id: familyId }
    const info = (module, event, meta) => log.info(module, event, { ...accountMeta, ...meta })
    if (item.id === 'deepseek-official') {
      if (item.balance?.status === 'ok') info('adapter.deepseek', 'balance.ok', { amount: item.balance.amount })
      else if (item.balance?.status === 'unconfigured') info('adapter.deepseek', 'balance.auth', errorMeta(item.error))
      else if (item.balance !== undefined) info('adapter.deepseek', 'balance.error', { status: item.balance.status, ...errorMeta(item.error ?? item.balance._error) })
      continue
    }
    if (item.id === 'zhipu' || item.id === 'moonshot') {
      const module = item.id === 'zhipu' ? 'adapter.glm' : 'adapter.kimi'
      const regionInfo = regionLogMeta(item)
      if (item.region !== undefined) info(module, 'region.pick', { region: item.region, source: item.regionSource ?? 'default', ...(regionInfo.host === undefined ? {} : { host: regionInfo.host }) })
      if (item.kind === 'subscription') {
        const windows = (item.windows ?? []).length
        if (windows > 0) info(module, 'quota.ok', { windows, ...regionInfo })
        else if (item.quotaError?.kind === 'auth') info(module, 'region.auth-fail', { ...regionInfo, ...errorMeta(item.quotaError) })
        else if (item.quotaError?.kind === 'parse') info(module, 'quota.parse', regionInfo)
        else info(module, 'quota.fail', { windows: 0, ...regionInfo, ...errorMeta(item.quotaError) })
      } else if (item.quotaError !== undefined && item.quotaError !== null) {
        if (item.quotaError.kind === 'auth') info(module, 'region.auth-fail', { ...regionInfo, ...errorMeta(item.quotaError) })
        else info(module, 'quota.fail', { ...regionInfo, ...errorMeta(item.quotaError) })
      } else {
        info(module, 'quota.miss', regionInfo)
      }
      if (item.id === 'moonshot' && item.balance?.status === 'ok') info('adapter.kimi', 'balance.ok', { ...regionInfo, amount: item.balance.amount })
      if (item.id === 'moonshot' && item.balance?.status === 'error') info('adapter.kimi', 'balance.error', { status: 'error', ...regionInfo, ...errorMeta(item.error ?? item.balance._error) })
      continue
    }
    if (item.id === 'openrouter') {
      if (item.balance?.status === 'ok') info('adapter.openrouter', 'credits.ok', { amount: item.balance.amount })
      else if (item.balance !== undefined) info('adapter.openrouter', 'credits.error', { status: item.balance.status, ...errorMeta(item.error ?? item.balance._error) })
      continue
    }
    if (item.id === 'qwen') {
      const regionInfo = regionLogMeta(item)
      if (item.region !== undefined) info('adapter.qwen', 'region.pick', { region: item.region, source: item.regionSource ?? 'default' })
      info('adapter.qwen', item.currency === 'USD' ? 'currency.usd' : 'detected', regionInfo)
      continue
    }
    if (item.id === 'opencode-go' || item.id === 'command-code') {
      const module = item.id === 'opencode-go' ? 'adapter.opencode' : 'adapter.commandcode'
      const windows = (item.windows ?? []).length
      if (windows > 0) info(module, 'quota.ok', { windows })
      else if (item.quotaError?.kind === 'parse') info(module, 'quota.parse', {})
      else info(module, 'quota.fail', { windows: 0, ...errorMeta(item.quotaError) })
      if (item.balance?.status === 'ok') info(module, 'credits.ok', { amount: item.balance.amount })
      continue
    }
    if (item.id === 'ollama') {
      const balance = item.balance
      if (balance?.status === 'ok') info('adapter.ollama', 'quota.ok', { amount: balance.amount, purchased: balance.purchased ?? 0, legacy: balance.legacy === true })
      else if (balance?.status === 'unconfigured') info('adapter.ollama', 'quota.auth', {})
      else info('adapter.ollama', 'quota.fail', { status: balance?.status ?? 'error', ...errorMeta(item.quotaError ?? item.error) })
      if (item.channel !== undefined) info('adapter.ollama', 'usage', { range: item.channel.range, usageUsd: item.channel.usageUsd })
      else if (item.channelError !== undefined) info('adapter.ollama', 'usage.fail', errorMeta(item.channelError))
    }
    if (item.id === 'minimax') {
      const windows = (item.windows ?? []).length
      const meta = { ...(item.region === undefined ? {} : { region: item.region }) }
      if (item.manualMiss === true) info('adapter.minimax', 'quota.manual-miss', { manual: true })
      if (item.quotaError?.kind === 'paygo') info('adapter.minimax', 'quota.paygo', { prefix: 'sk-api-' })
      else if (windows > 0) info('adapter.minimax', 'quota.ok', { ...meta, windows })
      else if (item.quotaError?.kind === 'unlimited') info('adapter.minimax', 'quota.unlimited', meta)
      else if (item.quotaError?.kind === 'auth') info('adapter.minimax', 'quota.auth', { ...meta, tried: item.quotaError.tried ?? 1, statusCode: item.quotaError.statusCode, manual: item.quotaError.manual === true })
      else if (item.quotaError?.kind === 'parse') info('adapter.minimax', 'quota.parse', meta)
      else info('adapter.minimax', 'quota.fail', { ...meta, ...errorMeta(item.quotaError) })
      const balance = item.balance
      if (balance?.status === 'ok') info('adapter.minimax', 'balance.ok', { ...meta, amount: balance.amount, currency: balance.currency })
      else if (item.quotaError?.kind === 'paygo') info('adapter.minimax', 'balance.fail', { ...meta, ...errorMeta(item.error ?? balance?._error) })
    }
  }
}

/** 日志用：区域 + 该区首个 quota host（从 REGION_PROFILES 反查，不额外透传）。 */
function regionLogMeta(item) {
  const host = REGION_PROFILES[item.id]?.[item.region]?.quota?.[0]
  return {
    ...(item.region === undefined ? {} : { region: item.region }),
    ...(host === undefined ? {} : { host }),
  }
}

const FAILURE_MODULES = {
  'deepseek-official': 'adapter.deepseek',
  zhipu: 'adapter.glm',
  moonshot: 'adapter.kimi',
  openrouter: 'adapter.openrouter',
  qwen: 'adapter.qwen',
  'opencode-go': 'adapter.opencode',
  'command-code': 'adapter.commandcode',
  minimax: 'adapter.minimax',
}

/**
 * 探测结果签名：miss 清单不变时无需重复记日志，避免每轮刷新刷屏。
 * 返回 `id:none,id:hidden,...` 的稳定字符串；无 miss 时为空串。
 */
export function missSignature(providers) {
  return (providers?.misses ?? []).join(',')
}

/** Promise.allSettled 的拒绝项没有 entry，单独补 adapter.<id> 失败日志。 */
export function logAdapterFailures(log, failures = []) {
  for (const item of failures) {
    const module = FAILURE_MODULES[item.id] ?? `adapter.${item.id}`
    const error = item.error ?? { kind: 'network' }
    log.warn(module, 'detect.fail', {
      errorKind: error.kind,
      ...(Array.isArray(error.refs) ? { refs: error.refs } : {}),
      ...(error.status === undefined ? {} : { httpStatus: error.status }),
      ...(error.upstream === true ? { upstream: true } : {}),
    })
  }
}

export { KIMI_USAGES, GLM_QUOTA, KIMI_BALANCE, OPENROUTER_CREDITS }
// 内部工具导出：仅用于单元测试验证超时与降级行为
export { HostTimeoutError, withHostTimeout, errorDetail }
