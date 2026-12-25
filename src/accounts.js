/**
 * Account derivation: pure functions over PROVIDER_SOURCES#routeHosts.
 * No credentials, no network, no host constants duplicated here.
 */
import { PROVIDER_SOURCES } from './quota-sources.js'
import { normalizeProvider } from './providers.js'

function httpsUrl(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== 'https:') return null
    if (url.username !== '' || url.password !== '') return null
    return url
  } catch {
    return null
  }
}

function matchRouteHost(route, source) {
  const hosts = Array.isArray(source?.routeHosts) ? source.routeHosts : []
  const hostname = route.hostname.toLowerCase()
  for (const item of hosts) {
    if (item === null || typeof item !== 'object') continue
    if (String(item.host ?? '').toLowerCase() !== hostname) continue
    if (typeof item.pathIncludes === 'string' && !route.pathname.includes(item.pathIncludes)) continue
    return { family: source.id, region: item.region ?? null }
  }
  return null
}

/**
 * 由路由 baseURL 派生 family / region：只读既有 provider source 显式声明的 routeHosts。
 * host + 可选 pathIncludes 命中 → { family, region }；否则 null。
 */
export function deriveAccountFamily(baseURL, sources = PROVIDER_SOURCES) {
  const route = httpsUrl(baseURL)
  if (route === null) return null
  for (const source of sources ?? []) {
    if (source === null || typeof source !== 'object') continue
    const hit = matchRouteHost(route, source)
    if (hit !== null) return hit
  }
  return null
}

/**
 * 账号 → family：registry 中登记的账号用其 family，否则退回 normalizeProvider。
 */
export function accountFamilyOf(id, registry) {
  return registry?.byId?.[id]?.family ?? normalizeProvider(id)
}

/**
 * 账号级 quota 候选 URL：主账号保持现状全部候选；派生账号只保留与 routeHost 同主机的 URL。
 * 返回 { primary, fallback, skipped }，skipped 为被排除 URL 的 host 列表（诊断用）。
 */
export function accountQuotaUrls(source, urls, account) {
  const list = (Array.isArray(urls) ? urls : []).filter((url) => typeof url === 'string')
  if (account?.primary !== false) return { primary: list[0], fallback: list.slice(1), skipped: [] }
  const route = httpsUrl(account.baseURL)
  const host = String(account.allowedHost ?? route?.hostname ?? account.host ?? '').toLowerCase()
  const allowed = []
  const skipped = []
  for (const url of list) {
    let hostname = ''
    try { hostname = new URL(url).hostname.toLowerCase() } catch { hostname = '' }
    if (host === '' || hostname !== host) skipped.push(hostname || 'invalid-url')
    else allowed.push(url)
  }
  return { primary: allowed[0], fallback: allowed.slice(1), skipped }
}
