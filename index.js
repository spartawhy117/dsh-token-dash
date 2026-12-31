/**
 * dsh-token-dash — host half: collect, aggregate, pricing, adapters and routes.
 */
import { readFileSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { buildSummary, buildUsage, emptyState, localMonthKey, num, repriceState, repriceUnpriced, resolveProviderKind, stampProviderKinds } from './src/core.js'
import { ingest, backfill } from './src/collect.js'
import { CATALOG_CACHE_NAMES, REFRESH_OPTIONS, createFlusher, dataDir, loadCatalogCache, loadPrefs, loadState, logsDir, normalizeCurrencyMap, normalizeDisplayToggles, normalizeOverrides, normalizeRegionMap, normalizeSidebarQuotaMode, recoverState, resolveHome, saveCatalogCache, saveJson, saveMonths } from './src/store.js'
import { buildExport, mergeImportDays, validateBundle } from './src/backup.js'
import { discoverAccounts, logAdapterEvents, logAdapterFailures, missSignature, readProviders, readSubscriptions, resetRegionPins } from './src/adapters.js'
import { accountFamilyOf } from './src/accounts.js'
import { PROVIDER_SOURCES } from './src/quota-sources.js'
import { catalogInfo, configurePricing, loadCommunityPricing, loadRouterPricing, restoreCatalogCache } from './src/pricing.js'
import { providerCurrency } from './src/providers.js'
import { clearLog, createLogger, exportLog, pruneLogs } from './src/diagnostics.js'
import { isNewer, sameBase } from './src/version.js'

export const name = 'dsh-token-dash'

const ROUTE_PREFIX = '/token-dash/api'
/**
 * 当前版本：默认取 package.json。TOKEN_DASH_CURRENT_VERSION 可覆盖，
 * 供集成测试用「真实 GitHub/npm 已发布版本」跑完整更新链路（不必真的装一个旧包）。
 * 但「安装」环节仍走真实 CLI，因此覆盖值只影响比对基准，不影响安装目标。
 */
const CURRENT_VERSION = (() => {
  const override = process.env.TOKEN_DASH_CURRENT_VERSION
  if (typeof override === 'string' && override !== '') return override
  return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
})()
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

/** 宿主版本：优先环境变量，其次 Electron asar 内的 package.json；读不到时写 unknown，避免硬编码过期。 */
function hostVersion() {
  if (typeof process.env.DSH_VERSION === 'string' && process.env.DSH_VERSION !== '') return process.env.DSH_VERSION
  const resources = join(dirname(process.execPath), 'resources')
  const candidates = [
    join(resources, 'app.asar', 'package.json'),
    join(resources, 'app.asar', 'dsh', 'package.json'),
    join(resources, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'package.json'),
  ]
  for (const file of candidates) {
    try {
      const version = JSON.parse(readFileSync(file, 'utf8')).version
      if (typeof version === 'string' && version !== '') return version
    } catch {
      // try next
    }
  }
  return 'unknown'
}
let updateCache = { at: 0, data: null }
/** 允许 client 上报日志的模块白名单：只放已知来源，避免任意日志注入。 */
const CLIENT_LOG_MODULES = new Set(['slot', 'update', 'board', 'store'])

/** 宿主探测定拍：按 prefs.refreshMs 提前 10% 起拍（Issue #1）；lastStarted 取最近一轮探测/刷新的开始时间。 */
export function probeDelayUntil(lastStarted, refreshMs, now = Date.now()) {
  const base = Number.isFinite(refreshMs) && refreshMs > 0 ? refreshMs : 60000
  const start = Number.isFinite(lastStarted) && lastStarted > 0 ? lastStarted : 0
  return start + Math.floor(base * 0.9) - now
}

/** Locate the bundled dsh CLI (same layout scripts/integration.mjs relies on). */
function findDshCli() {
  const fromEnv = process.env.DSH_CLI
  if (typeof fromEnv === 'string' && fromEnv !== '' && existsSync(fromEnv)) return fromEnv
  try {
    const bundled = join(dirname(process.execPath), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
    if (existsSync(bundled)) return bundled
  } catch {
    // ignore
  }
  return null
}

/** Installed version of this plugin inside a DSH profile; null when the manifest is unreadable. */
function installedVersion(home, profile) {
  try {
    const file = join(home, 'profiles', profile, 'node_modules', 'dsh-token-dash', 'package.json')
    return JSON.parse(readFileSync(file, 'utf8')).version ?? null
  } catch {
    return null
  }
}

/** Ask the npm registry for the published latest; 404 means the package is not published yet. */
async function fetchLatest() {
  const response = await fetch('https://registry.npmjs.org/dsh-token-dash/latest', {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  })
  if (response.status === 404) return { current: CURRENT_VERSION, latest: null, hasUpdate: false, published: false }
  if (!response.ok) throw new Error(`registry-${response.status}`)
  const meta = await response.json()
  if (typeof meta?.version !== 'string') throw new Error('invalid-registry-response')
  // 本地构建与 npm 同 base 时不提示更新：本地包代码更新，装正式版反而会退回（REQ-09）
  const hasUpdate = isNewer(meta.version, CURRENT_VERSION) && !sameBase(meta.version, CURRENT_VERSION)
  return { current: CURRENT_VERSION, latest: meta.version, hasUpdate, published: true, source: 'registry' }
}

/** 安装 spec：默认按 npm 版本号安装，仍走与真实更新完全相同的 CLI 路径。 */
function updateSpec(version) {
  return `dsh-token-dash@${version}`
}

/** Run `dsh plugin --profile <p> add <spec> --save-exact`; resolves with { ok, reason?, command, output }. */
function runPluginUpdate(profile, version) {
  return new Promise((resolve) => {
    const spec = updateSpec(version)
    const command = `dsh plugin --profile ${profile} add ${spec} --save-exact`
    const cli = findDshCli()
    if (cli === null) {
      resolve({ ok: false, reason: 'cli-not-found', command, output: '' })
      return
    }
    const child = spawn(process.execPath, ['--expose-internals', cli, 'plugin', '--profile', profile, 'add', spec, '--save-exact'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      windowsHide: true,
    })
    let tail = ''
    const collect = (chunk) => {
      tail = `${tail}${String(chunk)}`.slice(-2000)
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
    }, 120000)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, reason: String(error?.message ?? error), command, output: tail })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve({ ok: true, command, output: tail })
      else resolve({ ok: false, reason: `exit-${code}`, command, output: tail })
    })
  })
}

function json(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'close',
  })
  res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let text = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      text += chunk
      if (text.length > 64 * 1024) reject(new Error('body-too-large'))
    })
    req.on('error', reject)
    req.on('end', () => resolve(text))
  })
}

function budgetPatch(raw, base) {
  if (raw === null || typeof raw !== 'object') return base
  const amount = Number(raw.amount)
  if (!Number.isFinite(amount) || amount < 0 || amount > 9999999.99) throw new Error('invalid-budget')
  return { amount: Math.round(amount * 100) / 100, currency: raw.currency === 'USD' ? 'USD' : 'CNY' }
}

function normalizePrefs(input, base) {
  const prefs = {
    version: 1,
    budgets: { ...(base.budgets ?? {}) },
    billingModes: { ...(base.billingModes ?? {}) },
    refreshMs: base.refreshMs,
    showBalance: base.showBalance,
    ...normalizeDisplayToggles(base),
    sidebarQuotaMode: normalizeSidebarQuotaMode(base.sidebarQuotaMode),
    priceOverrides: normalizeOverrides(base.priceOverrides),
    providerCurrency: normalizeCurrencyMap(base.providerCurrency),
    providerRegion: normalizeRegionMap(base.providerRegion),
  }
  if (input?.budgets !== undefined) {
    if (input.budgets === null || typeof input.budgets !== 'object') throw new Error('invalid-budgets')
    const next = {}
    for (const [id, value] of Object.entries(input.budgets)) {
      if (typeof id !== 'string' || id === '') continue
      next[id] = budgetPatch(value, { amount: 0, currency: 'CNY' })
    }
    prefs.budgets = next
  }
  if (input?.billingModes !== undefined) {
    if (input.billingModes === null || typeof input.billingModes !== 'object') throw new Error('invalid-modes')
    const next = {}
    for (const [id, value] of Object.entries(input.billingModes)) {
      if (value === 'api' || value === 'subscription' || value === 'hide') next[id] = value
    }
    prefs.billingModes = next
  }
  if (input?.refreshMs !== undefined) {
    const refresh = Number(input.refreshMs)
    if (!REFRESH_OPTIONS.includes(refresh)) throw new Error('invalid-refresh')
    prefs.refreshMs = refresh
  }
  if (input?.showBalance !== undefined) prefs.showBalance = input.showBalance === true
  if (input?.showPill !== undefined || input?.showSidebarQuota !== undefined) {
    // 输入缺省的键沿用 base 归一结果；两者皆 false 时由 normalizeDisplayToggles 归一为 showPill = true（REQ-12）
    const next = normalizeDisplayToggles({
      showPill: input.showPill !== undefined ? input.showPill : prefs.showPill,
      showSidebarQuota: input.showSidebarQuota !== undefined ? input.showSidebarQuota : prefs.showSidebarQuota,
    })
    prefs.showPill = next.showPill
    prefs.showSidebarQuota = next.showSidebarQuota
  }
  // 内容模式只接受 all / subscription / api，非法值静默回落 'all'（与 showBalance 同款：不做抛错）
  if (input?.sidebarQuotaMode !== undefined) prefs.sidebarQuotaMode = normalizeSidebarQuotaMode(input.sidebarQuotaMode)
  // 两个"仅认文件"的键：随 PUT /prefs 与导入一起透传，非法条目静默丢弃（不阻塞保存）
  prefs.priceOverrides = input?.priceOverrides !== undefined
    ? normalizeOverrides(input.priceOverrides)
    : normalizeOverrides(base.priceOverrides)
  prefs.providerCurrency = input?.providerCurrency !== undefined
    ? normalizeCurrencyMap(input.providerCurrency)
    : normalizeCurrencyMap(base.providerCurrency)
  prefs.providerRegion = input?.providerRegion !== undefined
    ? normalizeRegionMap(input.providerRegion)
    : normalizeRegionMap(base.providerRegion)
  return prefs
}

export function isLoopbackRequest(req) {
  const remote = String(req.socket?.remoteAddress ?? '')
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) return false
  const host = String(req.headers?.host ?? '').replace(/:\d+$/, '')
  if (!LOOPBACK_HOSTS.has(host)) return false
  const origin = req.headers?.origin
  if (origin === undefined) return true
  try {
    const url = new URL(origin)
    return LOOPBACK_HOSTS.has(url.hostname)
  } catch {
    return false
  }
}

/**
 * 路由准入。DSH 0.3.x 的 webServer 对默认 `required` 的路由先做认证，再把通过认证的 Peer 作为
 * handler 第三个参数传入；经远程入口（tailnet / 反向代理域名）访问时 Host 不是回环名，但请求
 * 已由宿主认证，应放行。没有 Peer 的宿主（0.2.x 只传两个参数）保持原有的回环判定。
 */
export function isRouteAdmitted(req, peer) {
  if (peer !== undefined && peer !== null) return true
  return isLoopbackRequest(req)
}

export function apply(ctx) {
  const dir = dataDir(ctx)
  const logDir = logsDir(ctx)
  const logger = createLogger({ dir: logDir, version: CURRENT_VERSION, dshVersion: hostVersion() })
  // 启动即按保留策略清理：等价于「更新后清理一次旧目录」，之后每次启动持续生效
  try {
    const pruned = pruneLogs({ dir: logDir, activeFile: logger.file })
    // 无条件记录：即使 removed 为 0 也要能确认保留策略执行过（REQ-08）
    logger.info('diag', 'prune', pruned)
  } catch { /* 日志治理失败不影响插件 */ }
  let prefs
  let state
  let providerCache = new Map()
  // 唯一已发布视图：registry 与 snapshots 在同一轮探测中完成后一次性替换。
  let publishedProviderView = Object.freeze({ registry: null, snapshots: Object.freeze([]) })
  // at：完成时间（含 /providers/refresh 手动刷新）；probeStartedAt：最近一轮自动探测的开始时间。
  // 拍点门卫按 probeStartedAt 判定，避免「探测完成晚于拍点」漏拍（Issue #1）。
  const freshProviderMeta = () => ({ at: 0, probeStartedAt: 0, hadProviders: false, degraded: false, missSignature: null, customSkip: null })
  let providerCacheMeta = freshProviderMeta()
  // 探测节奏按 prefs.refreshMs 判定，并提前 10% 起拍（Issue #1 宿主节奏）
  const refreshMsOf = () => (Number.isFinite(prefs?.refreshMs) && prefs.refreshMs > 0 ? prefs.refreshMs : 60000)
  const probeDue = () => {
    const anchor = providerCacheMeta.probeStartedAt > 0 ? providerCacheMeta.probeStartedAt : providerCacheMeta.at
    return probeDelayUntil(anchor, refreshMsOf()) <= 0
  }
  // 面板一次打开会并发多个 range 请求：同 range 5s 内复用结果，避免重复全量聚合
  const usageCache = new Map()
  const USAGE_TTL_MS = 5000
  // 最近一次由前端上报的 provider（切换供应商时即更新，不等记账）；仅用于 VM 兜底选卡，不写 state
  let lastSeenProvider = null
  const cacheData = () => publishedProviderView.snapshots
  const snapshotsFromCache = (cache) => [...cache.values()].map((entry) => entry.data).filter((item) => item !== null && item !== undefined)
  const clearProviderCache = () => {
    providerCache = new Map()
    publishedProviderView = Object.freeze({ registry: publishedProviderView.registry, snapshots: Object.freeze([]) })
    providerCacheMeta = freshProviderMeta()
    // 快照失效时用量缓存同步失效（provider 形态/币种可能变化）
    usageCache.clear()
  }
  const metaOf = (id, view = publishedProviderView) => view.snapshots.find((item) => item.id === id)
  /** 形态判定：把当前快照交给 core，prefs / registry 的优先级由 core 决定。 */
  const kindOf = (id, view = publishedProviderView) => resolveProviderKind(state, prefs, id, metaOf(id, view), view.registry)
  /** 币种判定：声明 > 快照 > registry（BND-10，不做换算）。 */
  const currencyOf = (id, view = publishedProviderView) => {
    const family = accountFamilyOf(id, view.registry)
    return prefs?.providerCurrency?.[id] ?? prefs?.providerCurrency?.[family] ?? metaOf(id, view)?.currency ?? providerCurrency(family)
  }
  let pricingConfigLogged = ''
  const applyPricingConfig = () => {
    configurePricing({
      overrides: prefs?.priceOverrides ?? {},
      currencyOf,
      familyOf: (id) => accountFamilyOf(id, publishedProviderView.registry),
      // 只有联网成功路径会调用；离线启动不覆盖上一次成功的缓存
      persistCatalog: (kind, payload) => {
        void saveCatalogCache(dir, kind, payload, logger).catch(() => {})
      },
    })
    const overrides = Object.keys(prefs?.priceOverrides ?? {}).length
    const currencies = Object.keys(prefs?.providerCurrency ?? {}).length
    const signature = `${overrides}/${currencies}`
    if (signature === pricingConfigLogged) return   // 启动期会被调用两次，日志只在变化时打
    pricingConfigLogged = signature
    logger.info('pricing', 'config', { overrides, currencies })
  }
  const ready = Promise.all([loadState(dir, logger), loadPrefs(dir, logger)]).then(([loadedState, loadedPrefs]) => {
    state = loadedState ?? emptyState()
    prefs = loadedPrefs
    logger.info('boot', 'start', { version: CURRENT_VERSION })
    return { state, prefs }
  })
  const publishProviderView = (registry, snapshots) => {
    publishedProviderView = Object.freeze({
      registry,
      snapshots: Object.freeze(Array.isArray(snapshots) ? [...snapshots] : []),
    })
    usageCache.clear()
    applyPricingConfig()
  }
  let registryPromise = null
  const ensureProviderRegistry = (scope = ctx) => {
    if (publishedProviderView.registry !== null && publishedProviderView.registry.ok !== false) {
      return Promise.resolve(publishedProviderView.registry)
    }
    if (registryPromise !== null) return registryPromise
    registryPromise = ready
      .then(() => discoverAccounts(scope, prefs))
      .then((registry) => {
        if (registry?.ok !== false && (publishedProviderView.registry === null || publishedProviderView.registry.ok === false)) {
          publishProviderView(registry, snapshotsFromCache(providerCache))
        }
        if (registry?.ok === false) registryPromise = null
        return publishedProviderView.registry ?? registry
      })
      .catch((error) => {
        registryPromise = null
        throw error
      })
    return registryPromise
  }
  const flusher = { schedule() {}, flush: async () => {}, stop() {} }
  let flushReady

  ctx.effect(() => {
    let disposed = false
    ready
      .then(() => {
        if (disposed) return
        const local = createFlusher(dir, state, 2000, logger)
        flusher.schedule = local.schedule
        flusher.flush = local.flush
        flusher.stop = local.stop
        flushReady = flusher
        flusher.flush().catch(() => {})
      })
      .catch(() => {})
    const tick = setInterval(() => {
      if (flushReady !== undefined) flushReady.flush().catch(() => {})
    }, 30000)
    tick.unref?.()
    return () => {
      disposed = true
      clearInterval(tick)
      flushReady?.stop?.()
    }
  }, 'dsh-token-dash: store')

  // 价格表必须先于重算就绪。三级回退：本次联网 → 上次成功的盘上缓存 → 内置目录。
  const pricingReady = ready.then(async () => {
    // 先读缓存，离线重启也能按上一次成功的目录估算，而不是直接跌回 14 个内置模型
    try {
      const [community, router] = await Promise.all([
        loadCatalogCache(dir, 'community', logger),
        loadCatalogCache(dir, 'router', logger),
      ])
      const restored = restoreCatalogCache({ community, router })
      logger.info('pricing', 'catalog.cache.restore', {
        community: community !== null,
        router: router !== null,
        restored,
        fetchedAt: community?.fetchedAt ?? null,
      })
    } catch (error) {
      logger.warn('pricing', 'catalog.cache.fail', { message: String(error?.message ?? error) })
    }
    applyPricingConfig()
    await Promise.allSettled([
      loadCommunityPricing()
        .then((info) => logger.info('pricing', 'catalog.loaded', info))
        .catch((error) => logger.warn('pricing', 'catalog.fail', { message: String(error?.message ?? error) })),
      loadRouterPricing()
        .then((ok) => {
          logger.info('pricing', 'router.loaded', { ok })
          // 联网失败不丢上一次成功的表：缓存已在 restore 阶段载入
          if (!ok) logger.warn('pricing', 'router.degraded', { origin: catalogInfo().routerOrigin })
        })
        .catch((error) => logger.warn('pricing', 'router.fail', { message: String(error?.message ?? error) })),
    ])
    const info = catalogInfo()
    logger.info('pricing', 'catalog.ready', {
      source: info.source, origin: info.origin, models: info.models,
      routerModels: info.routerModels, degraded: info.degraded, reason: info.reason,
    })
    applyPricingConfig()
  })

  /** 有界就绪门：超时降级用当前表，绝不无限阻塞记账（RSK-05）。 */
  let pricingSettled = false
  function pricingGate() {
    if (pricingSettled) return Promise.resolve()
    let settled = false
    return new Promise((resolve) => {
      const finish = (degraded) => {
        if (settled) return
        settled = true
        pricingSettled = true
        if (degraded) logger.warn('pricing', 'ready', { waitedMs: 5000, source: 'timeout-degraded' })
        resolve()
      }
      const timer = setTimeout(() => finish(true), 5000)
      timer.unref?.()
      // 表已就绪时同步收敛，并清掉定时器——否则孤儿定时器会在 5s 后误报降级
      pricingReady.then(() => { clearTimeout(timer); finish(false) }, () => { clearTimeout(timer); finish(false) })
    })
  }

  ctx.inject(['sessionPersistence'], (scoped) => {
    ready
      .then(async () => {
        // 等价格表（最多 5s）再重算，避免用旧内置价把历史成本写死
        await Promise.race([
          pricingReady,
          new Promise((resolve) => {
            const timer = setTimeout(resolve, 5000)
          timer.unref?.()
          }),
        ])
        await ensureProviderRegistry(scoped)
        const view = publishedProviderView
        const kindOfView = (id) => kindOf(id, view)
        // 不丢聚合：先并回 1.0.3 迁移备份，再按日级 token 重算旧计价成本
        applyPricingConfig()
        const recovery = await recoverState(dir, state, logger)
        // 旧计价模型（costVersion < 3）一次性重算，保留给 v2 历史数据
        const repriced = repriceState(state, kindOfView)
        if (repriced.repriced) logger.info('boot', 'state.reprice', { rows: repriced.rows, recovered: recovery.recovered })
        const result = await backfill(scoped, state, kindOfView)
        // 启动补算：只补 priced=false，已计价 / 订阅 / 零消耗一律不动（REQ-09）
        const unpriced = repriceUnpriced(state, {}, kindOfView)
        if (unpriced.rows > 0 || Object.values(unpriced.skipped).some((count) => count > 0)) {
          logger.info('pricing', 'reprice', unpriced)
        }
        if (flushReady === undefined) {
          await saveJson(dir, 'daily.json', state)
          await saveMonths(dir, state)
        } else {
          await flushReady.flush()
        }
        logger.info('collect', result.degraded === null ? 'backfill.done' : 'backfill.degraded', result)
      })
      .catch((error) => logger.warn('collect', 'backfill.failed', { message: String(error) }))
  })

  ctx.on(
    'session/event',
    (session, event) => {
      if (state === undefined) return
      void Promise.all([pricingGate(), ensureProviderRegistry(ctx)]).then(() => {
        if (state === undefined) return
        const view = publishedProviderView
        const kindOfView = (id) => kindOf(id, view)
        const sessionId = session?.id ?? session?.header?.id ?? 'live'
        const record = ingest(state, sessionId, event, num(session?.header?.seedLength), kindOfView)
        if (record !== undefined) {
          // 归属走回退层时必须留痕：跨模型会话里这是唯一能证明「有没有串到相邻模型」的证据
          if (record.attribution === 'fallback') {
            logger.info('collect', 'usage.attr-fallback', {
              sessionId: record.sessionId,
              provider: record.provider,
              model: record.model,
              from: record.attributionSource,
            })
          }
          // 新记录改变用量口径，缓存的 usage 结果需要重算
          usageCache.clear()
          flushReady?.schedule?.()
        }
      }).catch((error) => logger.warn('collect', 'registry.fail', { message: String(error?.message ?? error) }))
    },
    { global: true },
  )

  ctx.inject(['webServer'], (scoped) => {
    const webServer = scoped.webServer
    if (webServer === undefined) return
    let providerRefresh = null
    // 订阅重查单在途：重复 POST 合并到同一轮，避免启动 / 恢复阶段连发多轮探测。
    let subscriptionRefresh = null
    // 冷启动标记：首轮探测必须同步等待（否则空面板）；/usage 仅在未 bootstrap 时兜底等待一次
    let providerBootstrapped = false
    const refreshProviderCache = async () => {
      if (providerRefresh !== null) return providerRefresh
      providerRefresh = (async () => {
        const probeStartedAt = Date.now()
        // 每拍全量探测绕过源 TTL（Issue #1）：单 flying 由 providerRefresh 合并，失败沿用旧快照口径在 adapter
        providerCacheMeta = { ...providerCacheMeta, probeStartedAt }
        const registry = await discoverAccounts(scoped, prefs)
        const nextCache = new Map(providerCache)
        const data = await readProviders(scoped, prefs, nextCache, { force: true, registry })
        // 本轮结果先在局部构建候选视图，完成后再一次性提交；期间 /summary 仍读上一版本。
        const committed = Object.freeze({ registry, snapshots: Object.freeze([...data]) })
        providerCache = nextCache
        publishProviderView(committed.registry, committed.snapshots)
        providerBootstrapped = true
        const probeElapsed = Date.now() - probeStartedAt
        // 慢刷新：一次探测超过 5s 会连带阻塞排队中的请求，单独留痕便于定位是哪一轮、哪些源拖慢
        if (probeElapsed > 5000) {
          logger.warn('provider', 'slow', {
            probeMs: probeElapsed,
            misses: (data.misses ?? []).length,
            failures: (data.failures ?? []).map((item) => item.id),
            slowest: data.slowest ?? null,
          })
        }
        const hadProviders = providerCacheMeta.hadProviders === true || data.length > 0
        providerCacheMeta = {
          ...providerCacheMeta,
          at: Date.now(),
          hadProviders,
          degraded: data.length === 0 && hadProviders,
        }
        if (data.length === 0) {
          logger.warn('provider', 'probe.miss', {
            misses: data.misses ?? [],
            credentials: scoped.get?.('credentials') !== undefined,
            account: scoped.get?.('deepseekAccount') !== undefined,
          })
        }
        logAdapterEvents(logger, data)
        for (const probe of data.customProbes ?? []) {
          logger.info('adapter.balance', 'probe', probe)
        }
        const customSkip = data.customSkip ?? null
        if (customSkip !== providerCacheMeta.customSkip) {
          providerCacheMeta = { ...providerCacheMeta, customSkip }
          if (customSkip !== null) logger.info('adapter.balance', 'skip', { reason: customSkip })
        }
        // 缺凭据是稳定状态，并入下方「清单变化才记」的去重口径，避免每轮探测刷屏；其余失败照常每次记录
        const failures = data.failures ?? []
        const isMissingCredential = (item) => item.error?.kind === 'missing-credential'
        logAdapterFailures(logger, failures.filter((item) => !isMissingCredential(item)))
        // 只在探测清单变化时记一次：启动首轮必打，之后配 Key / 断网导致清单变动才再打，避免每轮刷屏
        const signature = missSignature(data)
        if (signature !== providerCacheMeta.missSignature) {
          providerCacheMeta = { ...providerCacheMeta, missSignature: signature }
          logAdapterFailures(logger, failures.filter(isMissingCredential))
          logger.info('provider', 'cache.state', {
            entries: providerCache.size,
            providers: data.length,
            configured: data.map((item) => item.id),
            misses: data.misses ?? [],
          })
        }
        if (stampProviderKinds(state, data, registry)) {
          logger.info('provider', 'kind.stamp', { ids: Object.keys(state.providerKinds) })
          flusher.schedule()
        }
      })().finally(() => { providerRefresh = null })
      return providerRefresh
    }
    const cachedUsage = (range, now) => {
      const hit = usageCache.get(range)
      return hit !== undefined && now - hit.at < USAGE_TTL_MS ? hit.data : null
    }
    // 三态门卫：fresh 未到拍点 / bootstrap 冷启动同步等待 / refreshed 到期同步探测（Issue #1）
    const ensureProviderCache = async () => {
      // 冷启动：即便启动探测已开始（probeStartedAt 刚写入、probeDue 变 false），也要等在途探测完成，
      // 否则首拍 /summary 会拿到空缓存（空面板）。
      if (providerBootstrapped !== true) {
        if (providerRefresh !== null) await providerRefresh.catch(() => { /* 探测异常按现存缓存构建，UI 既有重试兜底 */ })
        else if (probeDue() === true) await refreshProviderCache().catch(() => { /* 同上 */ })
        return 'bootstrap'
      }
      if (probeDue() !== true) return 'fresh'
      await refreshProviderCache().catch(() => { /* 探测异常按现存缓存构建，UI 既有重试兜底 */ })
      return 'refreshed'
    }
    const off = webServer.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: async (req, res, peer) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (!isRouteAdmitted(req, peer)) {
          let rejection
          try {
            rejection = await scoped.get?.('connection')?.requestRejection?.(req)
          } catch {
            rejection = undefined
          }
          if (rejection !== undefined && rejection !== null) {
            logger.warn('route', 'forbidden', { method: req.method, path: url.pathname, source: 'requestRejection' })
            return rejection
          }
          logger.warn('route', 'forbidden', { method: req.method, path: url.pathname, source: 'loopback' })
          json(res, 403, { ok: false, reason: 'forbidden' })
          return
        }
        try {
          await ready
          if (url.pathname === `${ROUTE_PREFIX}/summary` && req.method === 'GET') {
            const startedAt = Date.now()
            // active 是前端当前选中的 provider：只用于选卡口径，不写回 state（记账语义不动）
            const activeParam = url.searchParams.get('active')
            if (typeof activeParam === 'string' && activeParam !== '') lastSeenProvider = activeParam
            let probeMs = 0
            let probeMode = 'fresh'
            const probeStartedAt = Date.now()
            probeMode = await ensureProviderCache()
            if (probeMode !== 'fresh') probeMs = Date.now() - probeStartedAt
            const view = publishedProviderView
            const summary = buildSummary(state, prefs, Date.now(), view.snapshots, activeParam, lastSeenProvider, view.registry)
            summary.version = CURRENT_VERSION
            summary.refreshMs = prefs.refreshMs
            summary.providersDegraded = providerCacheMeta.degraded === true
            summary.catalog = catalogInfo()
            logger.info('vm', 'build', {
              providers: summary.providers.length,
              api: summary.providers.filter((item) => item.kind === 'api').length,
              subscription: summary.providers.filter((item) => item.kind === 'subscription').length,
              probeMs,
              probe: probeMode,
              // 诊断：前端上报的 active 与最终选中的 provider，用于定位切换不生效的层级
              active: activeParam ?? null,
              currentProviderId: summary.currentProviderId ?? null,
              durationMs: Date.now() - startedAt,
            })
            json(res, 200, { ok: true, data: summary })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/usage` && req.method === 'GET') {
            const range = url.searchParams.get('range') ?? 'today'
            if (!['today', '7d', '30d', 'all'].includes(range)) {
              json(res, 400, { ok: false, reason: 'invalid-range' })
              return
            }
            const startedAt = Date.now()
            let probeMs = 0
            let probeMode = 'fresh'
            // /usage 不触发探测：仅冷启动首轮兜底等待一次，其余直接按缓存构建（Issue #1）
            if (providerBootstrapped !== true) {
              const probeStartedAt = Date.now()
              probeMode = await ensureProviderCache()
              if (probeMode !== 'fresh') probeMs = Date.now() - probeStartedAt
            }
            // 同 range 5s 内复用结果：面板打开时的重复请求不再重复全量聚合
            const hit = cachedUsage(range, Date.now())
            const view = publishedProviderView
            const usage = hit ?? buildUsage(state, prefs, range, Date.now(), view.snapshots, view.registry)
            if (hit === null) usageCache.set(range, { at: Date.now(), data: usage })
            logger.info('vm', 'usage', {
              range,
              models: usage.models.length,
              billable: usage.models.filter((item) => item.billable === true).length,
              tokens: usage.total.tokens,
              currencies: Object.keys(usage.totals).length,
              grain: usage.grain,
              points: usage.series.length,
              seriesCurrencies: Object.keys(usage.series.reduce((acc, point) => Object.assign(acc, point.cost), {})).length,
              probeMs,
              probe: probeMode,
              cached: hit !== null,
              durationMs: Date.now() - startedAt,
            })
            json(res, 200, { ok: true, data: usage })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/providers/refresh` && req.method === 'POST') {
            // 重复 POST 合并到同一轮订阅重查，返回同一结果
            if (subscriptionRefresh === null) {
              subscriptionRefresh = (async () => {
                // 用一个候选 registry 只重查订阅账号；所有订阅账号（含派生）旧缓存先在候选 map 清除。
                const registry = await discoverAccounts(scoped, prefs)
                const subs = await readSubscriptions(scoped, prefs, registry)
                const nextCache = new Map(providerCache)
                const subscriptionIds = new Set()
                for (const account of [...(publishedProviderView.registry?.accounts ?? []), ...registry.accounts]) {
                  const source = PROVIDER_SOURCES.find((item) => item.id === account.family)
                  if (source?.kind === 'subscription') subscriptionIds.add(account.id)
                }
                const failuresById = new Map((subs.failures ?? []).map((item) => [item.id, item]))
                for (const id of subscriptionIds) {
                  const account = registry.byId?.[id] ?? publishedProviderView.registry?.byId?.[id]
                  const previous = nextCache.get(id)
                  const failure = failuresById.get(id)
                  const oldWindows = Array.isArray(previous?.data?.windows)
                    ? previous.data.windows
                    : Array.isArray(previous?.data?.plans) ? previous.data.plans : []
                  if (account?.primary === false && failure !== undefined && previous?.data?.kind === 'subscription' && oldWindows.length > 0) {
                    const at = Date.now()
                    nextCache.set(id, {
                      ...previous, at, ok: false,
                      data: { ...previous.data, _stale: true, _quotaError: failure.error },
                      promise: null, until: at + 10000,
                    })
                  } else {
                    nextCache.delete(id)
                  }
                }
                for (const item of subs) {
                  nextCache.set(item.id, { at: Date.now(), ok: true, data: item, promise: null })
                }
                const view = Object.freeze({ registry, snapshots: Object.freeze(snapshotsFromCache(nextCache)) })
                providerCache = nextCache
                publishProviderView(view.registry, view.snapshots)
                providerCacheMeta = { ...providerCacheMeta, at: Date.now(), probeStartedAt: Date.now(), hadProviders: true, degraded: false }
                if (stampProviderKinds(state, subs, registry)) flusher.schedule()
                logAdapterEvents(logger, subs)
                logAdapterFailures(logger, subs.failures)
                const result = { refreshed: subs.map((item) => item.id) }
                logger.info('provider', 'subscriptions.refreshed', { ids: result.refreshed })
                return result
              })().finally(() => { subscriptionRefresh = null })
            }
            const done = await subscriptionRefresh
            json(res, 200, { ok: true, data: done })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/pricing/reprice` && req.method === 'POST') {
            // 排障入口（无 UI）：只补 priced=false，scope 缺省 = 全部
            const scope = url.searchParams.get('scope')
            if (scope !== null && scope !== 'all' && /^\d{4}-\d{2}$/.test(scope) === false) {
              json(res, 400, { ok: false, reason: 'invalid-scope' })
              return
            }
            const view = publishedProviderView
            const kindOfView = (id) => kindOf(id, view)
            const result = repriceUnpriced(state, scope === null || scope === 'all' ? {} : { month: scope }, kindOfView)
            await flusher.flush()
            logger.info('pricing', 'reprice', result)
            json(res, 200, { ok: true, data: result })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/export` && req.method === 'GET') {
            const data = buildExport(state, prefs, Date.now(), cacheData())
            logger.info('data', 'export', { month: data.month, days: Object.keys(data.days).length, models: data.usage.all.models.length })
            json(res, 200, { ok: true, data })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/import` && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const checked = validateBundle(body)
            if (checked.ok !== true) {
              logger.warn('data', 'import.reject', { reason: checked.reason })
              json(res, 400, { ok: false, reason: checked.reason })
              return
            }
            const { bundle } = checked
            const stamp = Date.now()
            // 覆盖前留一份可回滚的现场
            await saveJson(dir, `prefs.json.import-backup-${stamp}`, prefs)
            await saveJson(dir, `daily.json.import-backup-${stamp}`, state)
            prefs = normalizePrefs(bundle.prefs ?? {}, prefs)
            state.days = mergeImportDays(state.days, bundle.month, bundle.days)
            state.providerKinds = { ...(state.providerKinds ?? {}), ...(bundle.providerKinds ?? {}) }
            clearProviderCache()
            flusher.schedule()
            logger.info('data', 'import', {
              month: bundle.month,
              days: Object.keys(bundle.days).length,
              backup: `daily.json.import-backup-${stamp}`,
            })
            json(res, 200, {
              ok: true,
              data: {
                month: bundle.month,
                days: Object.keys(bundle.days).length,
                backup: `daily.json.import-backup-${stamp}`,
              },
            })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/log` && req.method === 'POST') {
            // client 端上报落盘：模块白名单（slot 挂载 / update 调度），防日志注入
            const body = JSON.parse((await readBody(req)) || '{}')
            if (!CLIENT_LOG_MODULES.has(body?.module) || typeof body?.event !== 'string') {
              json(res, 400, { ok: false, reason: 'invalid-log' })
              return
            }
            // level 仅接受 warn，其余一律 info；非法值不报错，避免客户端因日志失败而重试
            const write = body.level === 'warn' ? logger.warn : logger.info
            write(body.module, body.event, typeof body.meta === 'object' && body.meta !== null ? body.meta : {})
            json(res, 200, { ok: true, data: { logged: true } })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/update/install` && req.method === 'POST') {
            const profile = typeof process.env.DSH_PROFILE === 'string' && process.env.DSH_PROFILE !== '' ? process.env.DSH_PROFILE : 'desktop'
            // 优先安装客户端展示过的那个版本：用户看到的与真正装上的必须是同一个，
            // 否则两次查询 registry 之间若发版，会出现「提示 A 装成 B」。
            // 未带 version 时（旧客户端）回退查询 registry，保持向后兼容。
            let target = null
            try {
              const body = JSON.parse((await readBody(req)) || '{}')
              if (typeof body?.version === 'string' && body.version !== '') target = body.version
            } catch { /* 空 body 或非法 JSON 按未指定处理 */ }
            if (target === null) target = (await fetchLatest()).latest
            if (target === null) {
              logger.info('update', 'install.fail', { profile, reason: 'unpublished' })
              json(res, 400, { ok: false, reason: 'unpublished' })
              return
            }
            // 版本号必须是合法 semver：既防注入，也防把任意字符串拼进 CLI 参数
            if (/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(target) === false) {
              logger.info('update', 'install.fail', { profile, reason: 'invalid-version', target })
              json(res, 400, { ok: false, reason: 'invalid-version' })
              return
            }
            const home = resolveHome(scoped)
            const from = installedVersion(home, profile) ?? CURRENT_VERSION
            const result = await runPluginUpdate(profile, target)
            const to = installedVersion(home, profile)
            const changed = to === target
            const ok = result.ok === true && changed
            const failReason = result.ok === true ? 'version-unchanged' : result.reason ?? 'install-failed'
            logger.info('update', ok ? 'install.ok' : 'install.fail', {
              profile,
              from,
              to,
              target,
              reason: ok ? null : failReason,
              ...(ok ? {} : { output: String(result.output ?? '').slice(-500) }),
            })
            updateCache = { at: 0, data: null }
            json(res, ok ? 200 : 500, {
              ok,
              data: { ...result, from, to, latest: target, ...(ok ? {} : { reason: failReason }) },
              ...(ok ? {} : { reason: failReason }),
            })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/update` && req.method === 'GET') {
            // ?refresh=1 跳过 5min 缓存。启动检测与手动点击都带这个参数：
            // 用户要求「每次启动无条件检查」，命中旧缓存就等于没检查。
            const forceRefresh = url.searchParams.get('refresh') === '1'
            if (!forceRefresh && updateCache.data !== null && Date.now() - updateCache.at < 300000) {
              json(res, 200, { ok: true, data: updateCache.data })
              return
            }
            let data
            try {
              data = await fetchLatest()
            } catch (error) {
              // 失败不吞：带 errorKind / httpStatus 落日志，客户端也能据此显示「更新检查失败」
              const message = String(error?.message ?? error)
              const statusMatch = /registry-(\d+)/.exec(message)
              const errorKind = statusMatch !== null ? 'http' : (message.includes('timeout') || message.includes('abort') ? 'timeout' : 'network')
              logger.error('update', 'check.fail', {
                source: 'registry',
                errorKind,
                httpStatus: statusMatch === null ? null : Number(statusMatch[1]),
                reason: message,
              })
              json(res, 502, { ok: false, reason: errorKind })
              return
            }
            updateCache = { at: Date.now(), data }
            logger.info('update', 'check.ok', {
              source: data.source ?? 'registry',
              current: data.current,
              latest: data.latest,
              hasUpdate: data.hasUpdate,
              published: data.published,
            })
            json(res, 200, { ok: true, data })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/prefs` && req.method === 'GET') {
            json(res, 200, { ok: true, data: prefs })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/prefs` && req.method === 'PUT') {
            const body = JSON.parse((await readBody(req)) || '{}')
            const previousRegion = prefs.providerRegion
            prefs = normalizePrefs(body, prefs)
            await saveJson(dir, 'prefs.json', prefs)
            clearProviderCache()
            // 只有区域设置真正变化才清 pin；改预算不应触发重探测
            if (JSON.stringify(previousRegion) !== JSON.stringify(prefs.providerRegion)) resetRegionPins()
            applyPricingConfig()
            logger.info('boot', 'prefs.saved', {
              budgets: Object.keys(prefs.budgets).length,
              modes: Object.keys(prefs.billingModes).length,
              overrides: Object.keys(prefs.priceOverrides).length,
              currencies: Object.keys(prefs.providerCurrency).length,
              regions: Object.keys(prefs.providerRegion).length,
            })
            json(res, 200, { ok: true, data: prefs })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/logs/meta` && req.method === 'GET') {
            json(res, 200, { ok: true, data: { dir: logDir, file: logger.file } })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/logs/export` && req.method === 'GET') {
            const exported = exportLog(logDir, logger)
            logger.info('diag', 'export', { bytes: exported.bytes, redacted: exported.redacted === true })
            json(res, 200, { ok: true, data: { file: exported.file, content: exported.content } })
            return
          }
          if (url.pathname === `${ROUTE_PREFIX}/logs` && req.method === 'DELETE') {
            clearLog(logDir, logger)
            logger.info('diag', 'clear', {})
            json(res, 200, { ok: true, data: { cleared: true } })
            return
          }
          json(res, 404, { ok: false, reason: 'not-found' })
        } catch (error) {
          logger.error('route', 'failed', { method: req.method, path: url.pathname, message: error instanceof Error ? error.message : String(error) })
          json(res, 400, { ok: false, reason: error instanceof Error ? error.message : String(error) })
        }
      },
    })
    // 启动全量刷新（Issue #1）：路由注册就绪且 state / prefs / flusher 就绪后立即 force 探测一次；
    // 不阻塞 handler 注册，首拍 /summary 经 single-flight 复用到同一轮探测。
    const startupRefresh = async () => {
      await ready
      try { await flushReady?.flush?.() } catch { /* flush 失败不阻塞启动探测 */ }
      logger.info('provider', 'startup.refresh', { reason: 'startup', refreshMs: refreshMsOf() })
      await refreshProviderCache().catch(() => { /* 启动探测失败按空/旧缓存构建，由后续拍点重试 */ })
    }
    // 启动 gate：等宿主依赖服务就绪后再起首轮探测，避免把「凭据服务尚未就绪」误判成缺凭据。
    // 旧宿主没有 ctx.inject 或服务永远不来时，仍按原来路径立即启动（不阻塞插件）。
    const deps = ['credentials', 'llm', 'settings']
    const start = () => { void startupRefresh().catch(() => {}) }
    if (typeof ctx.inject !== 'function' || deps.every((name) => scoped.get?.(name) !== undefined)) {
      start()
    } else {
      try { ctx.inject(deps, start) } catch { start() }
    }
    return off
  })
}
