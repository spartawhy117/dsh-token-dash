/**
 * Sub2API 标准余额解析：只处理 GET /v1/usage 的余额字段。
 * 纯函数，不读凭据、不发请求；端点与缓存策略留在 adapters。
 */
const SUB2API_MODES = new Set(['quota_limited', 'unrestricted'])
const BLOCKED_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
  'fd00:ec2::254',
])

/** DSH 自定义 provider 的派生凭据名：ROUTE 大写、非字母数字转 _、追加 _API_KEY。 */
export function deriveKeyRef(provider) {
  return `${String(provider ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`
}

/** 元数据/链路本地地址，避免把余额请求变成 SSRF 探针。 */
export function isBlockedHost(hostname) {
  const host = String(hostname ?? '').replace(/^\[|\]$/g, '').toLowerCase()
  if (host === '') return true
  if (BLOCKED_HOSTS.has(host)) return true
  if (host.startsWith('169.254.')) return true
  if (host.startsWith('fe80:')) return true
  return false
}

/**
 * 由 DSH 保存的 baseURL 生成 Sub2API /v1/usage 地址。
 * 路径以 /v1 结尾时只补 /usage，否则补 /v1/usage；拒绝 query/hash/userinfo。
 * @returns {string | null}
 */
export function usageUrl(baseURL) {
  let url
  try { url = new URL(String(baseURL ?? '').trim()) } catch { return null }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return null
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isBlockedHost(host)) return null
  const path = url.pathname.replace(/\/+$/, '')
  const base = url.origin + path
  return path.toLowerCase().endsWith('/v1') ? `${base}/usage` : `${base}/v1/usage`
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Sub2API 强签名：mode + 至少一个余额字段；防止把其它 /v1/usage 误判成余额。 */
export function isSub2ApiShape(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return false
  if (!SUB2API_MODES.has(body.mode)) return false
  return numberOrNull(body.balance) !== null
    || numberOrNull(body.quota?.remaining) !== null
    || numberOrNull(body.remaining) !== null
}

/**
 * 只读余额，不解析 usage / daily_usage / model_stats / rate_limits。
 * 标准 Sub2API 固定 USD；remaining=-1、isValid=false、非 USD 都返回 null（失效，不下发金额）。
 * @returns {{ amount: number, currency: 'USD', status: 'ok' } | null}
 */
export function parseSub2ApiBalance(body) {
  if (!isSub2ApiShape(body)) return null
  const unitRaw = body.unit ?? body.quota?.unit
  const unit = unitRaw === undefined || unitRaw === null ? 'USD' : String(unitRaw).toUpperCase()
  if (unit !== 'USD') return null
  if (body.isValid === false) return null
  const raw = body.balance ?? body.quota?.remaining ?? body.remaining
  const amount = numberOrNull(raw)
  if (amount === null || amount < 0) return null
  return { amount, currency: 'USD', status: 'ok' }
}
