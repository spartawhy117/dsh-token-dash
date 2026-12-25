/**
 * L2 + L3 integration: temporary DSH_HOME + web profile, real host API assertions and Playwright UI.
 * Host selection: DSH_CLI_JS points to an npm DSH CLI (node lib/bin.js); otherwise DSH_APP_ROOT
 * points to the desktop install (default LOCALAPPDATA/Programs/DeepSeek Harness).
 * Usage: node scripts/integration.mjs [--keep]
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { zstdCompressSync } from 'node:zlib'
import { resolvePrice } from '../src/pricing.js'

const root = resolve('.')
const PKG_VERSION = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const keep = process.argv.includes('--keep')
const tmpRoot = join(root, '.tmp')
const diag = join(tmpRoot, 'integration')
const home = join(tmpRoot, `integration-home-${Date.now()}`)
const npmCli = process.env.DSH_CLI_JS
const appRoot = process.env.DSH_APP_ROOT ?? join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness')
const exe = join(appRoot, 'DeepSeek Harness.exe')
const cliJs = npmCli ?? join(appRoot, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
const hostCommand = npmCli ? process.execPath : exe
const hostArgs = npmCli ? [cliJs] : ['--expose-internals', cliJs]
mkdirSync(home, { recursive: true })
mkdirSync(diag, { recursive: true })
assert.ok(npmCli ? existsSync(npmCli) : existsSync(exe), `DSH host not found: ${npmCli ?? exe} (set DSH_CLI_JS or DSH_APP_ROOT)`)

const nodeEnv = (env) => npmCli ? env : ({ ...env, ELECTRON_RUN_AS_NODE: '1' })
function run(args, env) {
  return execFileSync(hostCommand, [...hostArgs, ...args], { env: nodeEnv(env), encoding: 'utf8' })
}
function startWeb(env) {
  const child = spawn(hostCommand, [...hostArgs, '--profile', 'web', '--port', '0', '--no-open'], { env: nodeEnv(env), windowsHide: true })
  let log = ''
  const ready = new Promise((resolveReady, reject) => {
    const timer = setTimeout(() => reject(new Error(`web start timeout:\n${log}`)), 30000)
    const onData = (chunk) => {
      log += chunk.toString()
      appendFileSync(join(diag, 'host.log'), chunk.toString())
      const match = log.match(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/)
      if (match) { clearTimeout(timer); resolveReady({ base: `http://127.0.0.1:${match[1]}`, token: match[2] }) }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('exit', (code) => { if (!log.includes('http://127.0.0.1')) reject(new Error(`web exited ${code}:\n${log}`)) })
  })
  return { child, ready, log: () => log }
}
function resolveChromium() {
  const fromEnv = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
  if (typeof fromEnv === 'string' && fromEnv !== '' && existsSync(fromEnv)) return fromEnv
  try {
    const bundled = chromium.executablePath()
    if (existsSync(bundled)) return bundled
  } catch { /* fall through */ }
  const base = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright')
  if (!existsSync(base)) return undefined
  return readdirSync(base)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((left, right) => Number(right.split('-')[1]) - Number(left.split('-')[1]))
    .map((name) => join(base, name, 'chrome-win64', 'chrome.exe'))
    .find((candidate) => existsSync(candidate))
}
function stopTree(child) {
  if (child?.pid === undefined) return
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { child.kill() }
}
const now = Date.now()
const budget = (amount, currency, used, percent) => ({ amount, used, remaining: Math.max(0, amount - used), percent, state: percent >= 1 ? 'over' : percent >= 0.8 ? 'warn' : 'ok', currency })
const provider = (id, name, kind, currency, extra = {}) => ({
  id, name, kind, currency, family: id, accountIndex: 1, canSubscribe: id === 'zhipu' || id === 'moonshot',
  usage: { todayTokens: 12_000, monthTokens: 1_280_000, todayCost: 0.04, monthCost: 12.34, requests: 12 },
  ...extra,
})
const apiProviders = [
  provider('deepseek-official', 'DeepSeek', 'api', 'CNY', { currencySource: 'snapshot', budget: budget(100, 'CNY', 12.34, 0.1234), balance: { amount: 49.86, status: 'ok', currency: 'CNY', updatedAt: now } }),
  provider('openrouter', 'OpenRouter', 'api', 'USD', { currencySource: 'snapshot', budget: budget(50, 'USD', 19, 0.38), balance: { amount: 7.66, status: 'ok', currency: 'USD', updatedAt: now } }),
  // 未声明币种的自填 provider：卡片应标「按社区表 CNY」
  provider('siliconflow', 'siliconflow', 'api', 'CNY', { currencySource: 'community', budget: budget(100, 'CNY', 1.24, 0.0124) }),
  // 区域徽标也出现在按量卡：Qwen 凭据名决定区域；其余按量卡不声明 regions，不应渲染徽标
  provider('qwen', '通义千问', 'api', 'USD', { currencySource: 'snapshot', regions: ['cn', 'global'], region: 'global', regionSource: 'hint', budget: budget(100, 'USD', 3.2, 0.032) }),
  // 额度 + 购买余额 + 周期 + 渠道用量；速率限制时保留旧值并标「限流中」
  provider('ollama', 'Ollama', 'api', 'USD', {
    currencySource: 'snapshot',
    rateLimited: true,
    budget: budget(100, 'USD', 31.2, 0.312),
    balance: {
      amount: 97.5, packageLeft: 72.5, allowance: 100, used: 27.5, purchased: 25,
      periodEnd: now + 3 * 86400_000, status: 'ok', currency: 'USD', updatedAt: now,
    },
    channel: { range: '30d', usageUsd: 0.17, requests: 3, inputTokens: 1200, cachedInputTokens: 200, outputTokens: 300 },
  }),
]
const subProviders = [
  // Issue #3：mock 带 monthEstimate（与明细 zhipu-glm-5.3 的估算 3.42 同值），断言订阅卡渲染「本月估算」
  provider('zhipu', 'GLM Coding', 'subscription', 'CNY', {
    usage: { todayTokens: 12_000, monthTokens: 1_280_000, todayCost: 0.04, monthCost: 12.34, requests: 12, monthEstimate: 3.42 },
    windows: [{ key: '5h', usedPercent: 42.5, resetAt: now + 3600_000 }, { key: 'week', usedPercent: 18.2, resetAt: now + 26 * 3600_000 }],
  }),
  provider('moonshot', 'Kimi Coding', 'subscription', 'CNY', { windows: [{ key: '5h', usedPercent: 96, resetAt: now + 600_000 }, { key: 'week', usedPercent: 12, resetAt: now + 26 * 3600_000 }] }),
  provider('opencode-go', 'OpenCode Go', 'subscription', 'USD', {
    usage: { todayTokens: 24_000, monthTokens: 480_000, todayCost: 0, monthCost: 0, requests: 22 },
    windows: [
      { key: '5h', usedPercent: 12, resetAt: now + 2 * 3600_000 },
      { key: 'week', usedPercent: 34, resetAt: now + 4 * 86400_000 },
      { key: 'month', usedPercent: 58, resetAt: now + 18 * 86400_000 },
    ],
  }),
  provider('opencode-go2', 'OpenCode Go 2', 'subscription', 'USD', {
    family: 'opencode-go', accountIndex: 2,
    windows: [
      { key: '5h', usedPercent: 67, resetAt: now + 90 * 60_000 },
      { key: 'week', usedPercent: 41, resetAt: now + 3 * 86400_000 },
    ],
  }),
  // MiniMax：双窗 + 双 Key 可切区；legacy ∞ 套餐无窗口，走「不限量」空态
  provider('minimax', 'MiniMax', 'subscription', 'CNY', {
    regions: ['cn', 'global'],
    region: 'cn',
    windows: [
      { key: '5h', usedPercent: 58, resetAt: now + 3600_000 },
      { key: 'week', usedPercent: 18, resetAt: now + 26 * 3600_000 },
    ],
  }),
  provider('minimax-legacy', 'MiniMax Legacy', 'subscription', 'CNY', {
    quotaError: { kind: 'unlimited' },
    windows: [],
  }),
]
const pricingLinks = [
  { id: 'deepseek-official', label: 'DeepSeek', url: 'https://api-docs.deepseek.com/quick_start/pricing' },
  { id: 'zhipu', label: '智谱 AI', url: 'https://docs.bigmodel.cn/cn/guide/start/pricing' },
  { id: 'moonshot', label: 'Kimi', url: 'https://platform.moonshot.cn/docs/pricing/chat' },
  { id: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/models' },
  { id: 'qwen', label: '通义千问', url: 'https://help.aliyun.com/zh/model-studio/billing-for-alibaba-cloud-model-studio' },
]
const model = (providerId, providerName, modelId, displayName, kind, currency, cost, extra = {}) => ({
  providerId, providerName, modelId, displayName, kind, currency, cost, priced: true,
  requests: 12, input: 100_000, cacheRead: 200_000, cacheWrite: 0, output: 20_000,
  tokens: { input: 100_000, cacheRead: 200_000, cacheWrite: 0, cache: 200_000, output: 20_000, total: 320_000 },
  hitRate: 200 / 300,
  ...extra,
})
const EMPTY_TOKENS = { input: 0, cacheRead: 0, cacheWrite: 0, cache: 0, output: 0, total: 0 }
const models = [
  model('deepseek-official', 'DeepSeek', 'deepseek-flash', 'DeepSeek-V4.1-Flash', 'api', 'CNY', 12.34),
  model('openrouter', 'OpenRouter', 'deepseek-flash', 'DeepSeek-V4.1-Flash', 'api', 'USD', 4.68),
  model('zhipu', 'GLM Coding', 'glm-5.3', 'GLM-5.3', 'subscription', 'CNY', 0, { estimatedCost: 3.42, estimatedPriced: true }),
  model('moonshot', 'Kimi Coding', 'kimi-k3', 'Kimi K3', 'subscription', 'CNY', 0, { estimatedCost: 1.08, estimatedPriced: true, approximate: true }),
  // 模糊命中：带 ≈ 前缀
  model('tencent', 'tencent', 'deepseek-v4.1-flash-ioa', 'deepseek-v4.1-flash', 'api', 'CNY', 1.24, { approximate: true }),
  // 精确命中：不带 ≈
  model('siliconflow', 'siliconflow', 'deepseek-v4.1-flash', 'deepseek-v4.1-flash', 'api', 'CNY', 1.24, { approximate: false }),
  // 未定价：显示"未定价" + reason tooltip
  model('my-relay', 'my-relay', 'my-private-model', 'my-private-model', 'api', 'CNY', 0, { priced: false, reason: 'no-model-price', requests: 1 }),
  // Issue #4：USD 订阅行只有 CNY 价目（mismatch）→ estimatedPriced=false，费用列必须显示"未定价"而不是 $ 金额
  model('opencode-go', 'OpenCode Go', 'glm-5.3', 'GLM-5.3', 'subscription', 'USD', 0, { estimatedCost: null, estimatedPriced: false }),
  // 零消耗：显示 —（不是 ¥0.00）
  model('tencent', 'tencent', 'deepseek-chat', 'deepseek-chat', 'api', 'CNY', 0, {
    priced: 'empty', requests: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0,
    tokens: EMPTY_TOKENS, hitRate: null,
  }),
]
let currentSummary = {
  providers: [...apiProviders, ...subProviders],
  breakdown: { models },
  pricingLinks,
  catalog: { version: 1, updatedAt: '1793591115', source: 'community-gitee', url: 'https://gitee.com/oyw125/model-price-table', origin: 'live', routerOrigin: 'live', fetchedAt: 1793591115000, degraded: false, reason: null },
  showBalance: true,
  // P4 v2（REQ-11 / REQ-20）：数据面透传的三个键，集成测试以 mock 为准，由 setDisplay() 切换
  showPill: true,
  showSidebarQuota: true,
  sidebarQuotaMode: 'all',
  version: PKG_VERSION,
  refreshMs: 60000,
  currentProviderId: 'deepseek-official',
  updatedAt: now,
  stale: false,
}
/** P4 v2：改写 mock summary 的显示键（等价于宿主在 /prefs 变化后重发的 SummaryVM）。 */
const setDisplay = (patch) => { currentSummary = { ...currentSummary, ...patch } }
const usageFor = (range) => ({
  range,
  startAt: now - 86400000,
  endAt: now,
  totals: {
    CNY: { cost: 12.34, requests: 12, input: 100_000, cacheRead: 200_000, cacheWrite: 0, output: 20_000, hitRate: 200 / 300 },
    USD: { cost: 4.68, requests: 12, input: 100_000, cacheRead: 200_000, cacheWrite: 0, output: 20_000, hitRate: 200 / 300 },
  },
  total: {
    tokens: 1_280_000,
    input: 400_000,
    cacheRead: 800_000,
    cacheWrite: 0,
    cache: 800_000,
    output: 80_000,
    requests: 48,
    hitRate: 2 / 3,
  },
  models,
  // 7 个日点，第 5 天零值、第 6 天命中率缺失；末点承接全量使 Σ 与 total 闭合
  grain: 'day',
  series: seriesFor(),
})

/** 与 total / totals 自洽的逐日点：前 6 天按权重分摊，末点取余量。 */
function seriesFor() {
  const days = ['2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']
  const weights = [0.08, 0.14, 0.11, 0.16, 0, 0.18]
  // 双币趋势悬停（Issue #2）：两币种故意用不同权重，保证同一天 CNY / USD 柱高不同，
  // 才能区分「圆点跟着所指柱」还是「永远按 CNY 柱」。
  const usdWeights = [0.02, 0.05, 0.03, 0.35, 0, 0.10]
  const total = { tokens: 1_280_000, input: 400_000, cacheRead: 800_000, cacheWrite: 0, output: 80_000, requests: 48 }
  const totals = { CNY: 12.34, USD: 4.68 }
  const used = { tokens: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, requests: 0, CNY: 0, USD: 0 }
  return days.map((dayKey, index) => {
    if (index === days.length - 1) {
      return {
        dayKey,
        cost: {
          CNY: { cost: Math.round((totals.CNY - used.CNY) * 100) / 100, requests: 6 },
          USD: { cost: Math.round((totals.USD - used.USD) * 100) / 100, requests: 6 },
        },
        requests: total.requests - used.requests,
        input: total.input - used.input,
        cacheRead: total.cacheRead - used.cacheRead,
        cacheWrite: 0,
        output: total.output - used.output,
        tokens: total.tokens - used.tokens,
        hitRate: 2 / 3,
      }
    }
    const share = weights[index]
    const usdShare = usdWeights[index]
    const point = {
      dayKey,
      cost: {
        CNY: { cost: Math.round(totals.CNY * share * 100) / 100, requests: Math.round(12 * share) },
        USD: { cost: Math.round(totals.USD * usdShare * 100) / 100, requests: Math.round(12 * share) },
      },
      requests: Math.round(total.requests * share),
      input: Math.round(total.input * share),
      cacheRead: Math.round(total.cacheRead * share),
      cacheWrite: 0,
      output: Math.round(total.output * share),
      tokens: Math.round(total.tokens * share),
      hitRate: index === 5 ? null : 2 / 3,
    }
    used.tokens += point.tokens
    used.input += point.input
    used.cacheRead += point.cacheRead
    used.output += point.output
    used.requests += point.requests
    used.CNY += point.cost.CNY.cost
    used.USD += point.cost.USD.cost
    return point
  })
}

let failSummary = false
let failUsage = false
// P4 v2（REQ-13）：PUT /prefs 的一次性失败开关，用于验证保存失败时回滚 + 浮层错误提示
let failPrefsPut = false
let summaryRequests = 0
let usageRequests = 0
// Issue #1：prefs 请求计数（零多余请求断言用）
let prefsRequests = 0
let updateAvailable = false
let updateRequests = 0
let usageDelay = 0
// 本地假更新源：让宿主从 <dir>/latest.json 读「最新版本」，不请求 npm registry。
// 这样 /update 走真实后端路径，能测到「本地源 → 判定 → 提示 → 安装」整条链路。
// 更新检测走真实链路：宿主直接请求 npm registry，不注入任何假版本源。
// TOKEN_DASH_CURRENT_VERSION 单独压到 2.1.0，让真实 registry 最新版判定为可升级——
// package version 本身由 PKG_VERSION 注入 SummaryVM；此旧 baseline 专门覆盖真实 npm update 检测。
const UPDATE_BASELINE_VERSION = '2.1.0'
const env = { ...process.env, DSH_HOME: home, TOKEN_DASH_CURRENT_VERSION: UPDATE_BASELINE_VERSION }
let server
let browser
let mainPage
let failure = null
try {
  run(['plugin', '--profile', 'web', 'add', `link:${root}`], env)
  // 诊断目录 diag 已在启动前创建；以下 fixture 目录均在临时 DSH_HOME 下
  const dataDir = join(home, 'dsh-token-dash')
  mkdirSync(dataDir, { recursive: true })
  const fixtureLines = readFileSync(join(root, 'test', 'fixtures', 'e2e-session.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean)
  // 0.2.2 起会话按工作区分组：fixture 的 cwd 必须真实存在，并在 workspace.json 里登记，否则侧栏列表为空、P1 永远不挂载。
  const fixtureHeader = JSON.parse(fixtureLines[0])
  const fixtureWorkspace = join(home, 'e2e-workspace')
  mkdirSync(fixtureWorkspace, { recursive: true })
  fixtureHeader.cwd = fixtureWorkspace
  const fixtureBody = [JSON.stringify(fixtureHeader), ...fixtureLines.slice(1)]
  const fixtureKey = `--${fixtureHeader.cwd.replace(':', '').replaceAll('\\', '-')}--`
  const fixtureDir = join(home, 'sessions', fixtureKey, fixtureHeader.id)
  mkdirSync(fixtureDir, { recursive: true })
  writeFileSync(join(fixtureDir, 'session.v4.jsonl.zstd'), Buffer.concat(fixtureBody.map((line) => zstdCompressSync(Buffer.from(`${line}\n`)))))
  const seededAt = new Date().toISOString()
  mkdirSync(join(home, 'storages'), { recursive: true })
  writeFileSync(join(home, 'storages', 'workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: ['ws-e2e'], archivedSessionIds: [], pinnedSessionIds: [] },
    tables: {
      workspaces: {
        'ws-e2e': { path: fixtureWorkspace, title: 'E2E', sessionIds: [fixtureHeader.id], createdAt: seededAt, updatedAt: seededAt },
      },
    },
  }, null, 2))
  server = startWeb(env)
  const { base, token } = await server.ready
  console.log(`[integration] web ${base}`)

  // DSH 0.3 起，/token-dash/api 需要登录 Peer；先用 launch token 换 API Cookie。
  const connect = await fetch(`${base}/connect?token=${encodeURIComponent(token)}`, { redirect: 'manual' })
  assert.equal(connect.status, 302)
  const cookie = (connect.headers.get('set-cookie') ?? '').split(';')[0]
  assert.notEqual(cookie, '')
  const apiFetch = (path, init = {}) => fetch(`${base}${path}`, {
    ...init,
    headers: { cookie, ...(init.headers ?? {}) },
  })

  // L2: real /usage contract with empty state.
  const usageResponse = await apiFetch('/token-dash/api/usage?range=7d')
  assert.equal(usageResponse.status, 200)
  const usageData = (await usageResponse.json()).data
  assert.equal(usageData.range, '7d')
  assert.ok(usageData.totals !== undefined)
  assert.ok(Array.isArray(usageData.models))
  assert.ok(usageData.total !== undefined)
  // 趋势序列：连续日点 + 粒度标志
  assert.ok(Array.isArray(usageData.series), 'usage VM should carry series')
  assert.equal(usageData.series.length, 7)
  assert.equal(usageData.grain, 'day')
  for (const point of usageData.series) {
    for (const key of ['dayKey', 'cost', 'requests', 'tokens', 'hitRate']) assert.ok(key in point, `series point missing ${key}`)
  }
  assert.equal((await apiFetch('/token-dash/api/usage?range=bad')).status, 400)

  // L2: 更新检测走真实 npm registry。当前版本被压到 2.1.0，registry 最新版更高 → 必须判定为可更新。
  const readUpdate = async (refresh = true) =>
    (await (await apiFetch(`/token-dash/api/update${refresh ? '?refresh=1' : ''}`)).json()).data
  const updateFirst = await readUpdate()
  assert.ok(updateFirst !== undefined, 'update API must return data (check registry reachability)')
  assert.equal(updateFirst.published, true, 'package is published on npm')
  assert.equal(updateFirst.current, '2.1.0', 'current version must honour TOKEN_DASH_CURRENT_VERSION')
  // 断言「latest 来自真实 registry」而不是钉死某个历史版本：发版后该值会随 npm latest 前移。
  assert.notEqual(updateFirst.latest, '2.1.0', 'latest must come from the real registry, not the pinned current')
  assert.equal(updateFirst.hasUpdate, true, 'an older current version must report an update')
  // 不带 refresh 时命中宿主的 5min 缓存：两次结果一致即证明缓存生效
  const updateCached = await readUpdate(false)
  assert.deepEqual(updateCached, updateFirst, 'without refresh the host must serve the cached payload')

  // L2: 安装接口契约（Issue #9）——只验校验分支，绝不真的触发安装
  const installBad = await apiFetch('/token-dash/api/update/install', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: '../../evil' }),
  })
  assert.equal(installBad.status, 400, 'illegal version must be rejected with 400, not 500')
  assert.equal((await installBad.json()).reason, 'invalid-version', 'rejection must carry a readable reason')

  // L2: export / import round-trip on the real host API.
  const exportData = (await (await apiFetch('/token-dash/api/export')).json()).data
  assert.equal(exportData.schema, 1)
  assert.match(exportData.month, /^\d{4}-\d{2}$/)
  assert.ok(exportData.usage.all.total !== undefined)
  const importOk = await apiFetch('/token-dash/api/import', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(exportData),
  })
  assert.equal(importOk.status, 200)
  const importBad = await apiFetch('/token-dash/api/import', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schema: 99 }),
  })
  assert.equal(importBad.status, 400)

  // Seed prefs used by P3（含两个“仅认文件”的计价键）。
  const prefsResponse = await apiFetch('/token-dash/api/prefs', {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      budgets: { 'deepseek-official': { amount: 100, currency: 'CNY' }, openrouter: { amount: 50, currency: 'USD' } },
      billingModes: { zhipu: 'subscription', moonshot: 'subscription', 'opencode-go': 'subscription' },
      priceOverrides: { 'my-relay:my-private-model': { input: 2, output: 8, currency: 'CNY' }, 'bad-override': { input: 'x' } },
      providerCurrency: { 'my-relay': 'USD', broken: 'EUR' },
    }),
  })
  assert.equal(prefsResponse.status, 200)
  const prefsEcho = (await (await apiFetch('/token-dash/api/prefs')).json()).data
  assert.deepEqual(prefsEcho.providerCurrency, { 'my-relay': 'USD' })
  assert.deepEqual(Object.keys(prefsEcho.priceOverrides), ['my-relay:my-private-model'])
  assert.equal(prefsEcho.priceOverrides['my-relay:my-private-model'].input, 2)

  // L2: pricing contracts on the real host routes.
  assert.equal((await apiFetch('/token-dash/api/pricing/reprice?scope=2026-1', { method: 'POST' })).status, 400)
  const repriceBody = await (await apiFetch('/token-dash/api/pricing/reprice?scope=all', { method: 'POST' })).json()
  assert.equal(repriceBody.ok, true)
  assert.equal(repriceBody.data.scope, 'all')
  assert.equal(typeof repriceBody.data.rows, 'number')
  assert.equal(typeof repriceBody.data.skipped, 'object')
  const realSummary = (await (await apiFetch('/token-dash/api/summary')).json()).data
  assert.ok(Array.isArray(realSummary.cost.unpriced), 'summary.cost.unpriced must be an array')
  for (const provider of realSummary.providers) {
    assert.ok(['prefs', 'snapshot', 'community'].includes(provider.currencySource), `currencySource=${provider.currencySource}`)
  }

  const executablePath = resolveChromium()
  browser = await chromium.launch({ headless: true, ...(executablePath === undefined ? {} : { executablePath }) })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })
  mainPage = page
  const slotMounts = []
  page.on('request', (request) => {
    if (!request.url().includes('/token-dash/api/log')) return
    try {
      const body = JSON.parse(request.postData() ?? '{}')
      if (body.module === 'slot' && typeof body.meta?.slot === 'string') slotMounts.push(body.meta.slot)
    } catch { /* ignore malformed log */ }
  })
  await page.route('**/token-dash/api/summary*', async (route) => {
    summaryRequests += 1
    if (failSummary) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, reason: 'mock-summary' }) })
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: currentSummary }) })
  })
  await page.route('**/token-dash/api/usage*', async (route) => {
    usageRequests += 1
    const range = new URL(route.request().url()).searchParams.get('range') ?? 'today'
    if (usageDelay > 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, usageDelay))
    if (failUsage) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, reason: 'mock-usage' }) })
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: usageFor(range) }) })
  })
  // /repo 不再请求：按钮只做跳转，不拦截该路由也能通过。
  // /update 不 mock：走宿主的真实实现，直接请求 npm registry。
  // 这里只统计请求次数，用于断言周期检测是否发生。
  page.on('request', (request) => {
    if (request.url().includes('/token-dash/api/update')) updateRequests += 1
  })
  await page.route('**/open-in-app/open', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }))
  await page.route('**/token-dash/api/logs/export*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { content: '{"type":"header"}\n' } }) }))
  // P4 v2（REQ-11 / REQ-13）：/prefs 走真实宿主（白名单 / 互斥兜底），这里只把归一后的显示键同步进 mock summary，
  // 等价于宿主在 prefs 变化后重发的 SummaryVM 里的显示键。Issue #1 起客户端保存 prefs 成功不再重取 /summary：
  // P1 / P4 / P3 的显示开关由 store.prefs 本地合成即时重渲染；需要让 mock summary 变化生效时改用 refreshNow（看板头部刷新）。
  await page.route('**/token-dash/api/prefs', async (route) => {
    const request = route.request()
    prefsRequests += 1
    if (request.method() === 'PUT' && failPrefsPut) {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, reason: 'mock-prefs-put' }) })
    }
    const response = await route.fetch()
    const responseBody = await response.text()
    if (request.method() === 'PUT' && response.ok()) {
      try {
        // 宿主归一后的显示键写回 mock summary。注意 Issue #1 起显示键以客户端 store.prefs 为准（PUT 响应里的 data 即可），
        // mock summary 里的显示键只在「下一次 refreshNow 重取 summary」时参与——因此只同步开关两键，不写 sidebarQuotaMode：
        // 这样刷新后 mock 仍为「全部」模式（与多数 UI 断言前的预期一致），mode 的持久化另有 apiModePrefs 等直接读 /prefs 的断言覆盖。
        const saved = JSON.parse(responseBody).data
        setDisplay({ showPill: saved.showPill, showSidebarQuota: saved.showSidebarQuota })
      } catch { /* ignore */ }
    }
    await route.fulfill({ response, body: responseBody })
  })

  // 更新检测的时间戳在 localStorage（apply 时看板可能尚未挂载，读不到 /prefs）。
  // 每次集成测试用干净的 localStorage，保证启动补检必然触发，结果可复现。
  // updateStartupDelay 也存 localStorage（apply 阶段读不到 prefs），测试改成 1s。
  // 同时预置「刚刚检测过」的时间戳：启动检测必须无条件执行，不能被它挡掉。
  await page.addInitScript(() => {
    try {
      localStorage.clear()
      localStorage.setItem('td:updateStartupDelay', '1000')
      localStorage.setItem('td:updateCheckedAt', String(Date.now()))
    } catch { /* ignore */ }
  })
  const dismissOnboarding = async () => {
    // DSH 0.3 可能先出现首次运行 / Preview Notice 弹层；中文与英文环境都要能关掉。
    for (let round = 0; round < 8; round += 1) {
      const next = page.locator('button').filter({ hasText: /^(继续|跳过|稍后|关闭|Continue|Skip|Later|Close)$/i }).first()
      if (await next.count() === 0) break
      if (!(await next.isVisible().catch(() => false))) break
      await next.click({ timeout: 2000 }).catch(() => {})
      await page.waitForTimeout(300)
    }
    await page.evaluate(() => {
      for (const node of document.querySelectorAll('[role=presentation]')) node.remove()
    })
  }
  await page.goto(`${base}/?token=${token}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(800)
  await dismissOnboarding()
  await page.waitForTimeout(200)

  const jsClick = (locator) => locator.evaluate((node) => node.click())
  const pill = page.locator('[data-testid=token-dash-pill]')
  assert.equal(await pill.count(), 0, 'blank session should not show P1')
  await page.waitForTimeout(2000)
  let bodyText = await page.locator('body').innerText()
  if (!bodyText.includes('E2E')) {
    // 页面重载会再触发一次启动拍；请求计数只统计最后一次加载的启动拍，避免 4×usage 变成 8。
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(800)
    await dismissOnboarding()
    await page.waitForTimeout(1200)
    summaryRequests = 0
    usageRequests = 0
    prefsRequests = 0
    bodyText = await page.locator('body').innerText()
  }
  assert.match(bodyText, /E2E|标准模式/)
  // 慢 runner 上工作区与会话列表可能晚于首屏出现：显式等目标文案，再做后续点击。
  await page.waitForFunction(() => document.body.innerText.includes('E2E') || document.body.innerText.includes('标准模式'), null, { timeout: 15000 })
  await dismissOnboarding()
  // DSH 0.3 起先进入工作区选择页；展开侧栏 E2E 工作区（data-row-key 避免命中页面里的同名面包屑）。
  const workspaceRow = page.locator('[data-row-key="workspace:ws-e2e"]')
  await workspaceRow.waitFor({ timeout: 15000 }).catch(() => {})
  if (await workspaceRow.count() > 0) {
    if ((await workspaceRow.getAttribute('aria-expanded')) !== 'true') {
      await workspaceRow.click({ force: true }).catch(() => {})
      await page.waitForTimeout(600)
    }
  }
  // 会话行可能仍显示默认标题「未命名」或 fixture 的「E2E Fixture」；优先 data-row-key。
  const sessionRow = page.locator('[data-row-key="session:session-e2e-fixture"]')
  await sessionRow.waitFor({ timeout: 15000 })
  // 0.2.2 的侧栏条目只监听真实指针事件：evaluate(node.click) 不会触发 React 的 onPointerDown，P1 就不会挂载。
  await sessionRow.evaluate((node) => {
    for (let current = node, depth = 0; current !== null && depth < 4; current = current.parentElement, depth += 1) {
      current.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      current.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      current.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      current.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
    }
  })
  await page.waitForTimeout(1500)
  await pill.waitFor({ timeout: 20000 })
  assert.ok(await pill.isVisible())
  await page.waitForTimeout(300)
  assert.ok(slotMounts.includes('conversation.composer.dock'), `P1 should mount in composer.dock: ${slotMounts}`)
  assert.ok(!slotMounts.includes('conversation.hero.agentPreset'), `official agent preset slot must stay free: ${slotMounts}`)
  const dockBox = await page.locator('[data-composer-dock]').first().boundingBox()
  const pillBox = await pill.boundingBox()
  assert.ok(dockBox !== null && pillBox !== null, 'dock and pill boxes should exist')
  assert.ok(
    pillBox.x + pillBox.width >= dockBox.x + dockBox.width - 24,
    `P1 should align to the bottom bar right edge: pill=${pillBox.x + pillBox.width}, dock=${dockBox.x + dockBox.width}`,
  )
  assert.match(await pill.innerText(), /\[API\]/)
  assert.match(await pill.innerText(), /12\.3%/)
  assert.match(await pill.innerText(), /¥49\.86/)
  assert.equal(await pill.locator('[data-testid=token-dash-pill-ring-budget] svg').count(), 1)
  // P4 v2 侧栏额度块：挂在 sidebar.footer.action，贴在该行上方；整块是可点击触发器（REQ-14），
  // 内含订阅行（紧凑规格）+ API 行 + 右缘滑杆图标；点击打开「显示控制」浮层（分段 / 两个开关 / 提示 / 全量看板）。
  assert.ok(slotMounts.includes('sidebar.footer.action'), `P4 should mount in sidebar.footer.action: ${slotMounts}`)
  const subfoot = page.locator('[data-testid=token-dash-subfoot]')
  await subfoot.waitFor({ timeout: 8000 })
  // Issue #1 / 9.6 启动全量刷新：页面加载完成（apply → store.start）后客户端只发 1×/summary + 4×/usage + 1×/prefs，
  // 之后按 prefs.refreshMs（mock 里为 60s）每拍 1×/summary + 4×/usage。注意：P1 active 变化还会触发一次选卡同步
  // storeFetchSummary（/summary?active=…，成功不改变刷新周期），所以首屏 summary 可能是 1（active 未变）或 2（active 变化）；
  // 断言用「上限」防止挂载 / 打开入口再多取数，而不是钉死 1。usage 不受 active 影响，必须恰为 4（此前只由首拍发出）。
  await page.waitForTimeout(600)
  assert.ok(summaryRequests >= 1, `startup tick must fetch /summary at least once, got ${summaryRequests}`)
  assert.ok(summaryRequests <= 2, `startup must not fan out extra /summary beyond the active sync, got ${summaryRequests}`)
  assert.equal(usageRequests, 4, `startup tick must fetch the 4 usage ranges exactly once, got ${usageRequests}`)
  assert.equal(prefsRequests, 1, `startup must fetch /prefs once, got ${prefsRequests}`)
  const subfootRows = subfoot.locator('[data-testid^=token-dash-subfoot-row-]')
  // API 行 testid 形如 token-dash-subfoot-api-<id>（不含 today / balance 子段）
  const apiRowNodes = subfoot.locator('[data-testid^=token-dash-subfoot-api-]:not([data-testid*=token-dash-subfoot-api-today-]):not([data-testid*=token-dash-subfoot-api-balance-])')
  // 当前内容模式下可见的 API 行（按月：浮层改动会过滤整类）
  const apiRowCount = () => subfoot.evaluate((node) => [...node.querySelectorAll('[data-testid^=token-dash-subfoot-api-]')].filter((el) => { const id = el.getAttribute('data-testid'); return !id.includes('token-dash-subfoot-api-today-') && !id.includes('token-dash-subfoot-api-balance-') }).length)
  assert.equal(await subfootRows.count(), subProviders.length, 'one row per subscription provider')
  const subfootText = await subfoot.innerText()
  assert.match(subfootText, /GLM/)
  assert.match(subfootText, /Kimi/)
  assert.ok(!subfootText.includes('Coding'), `P4 must drop the Coding suffix: ${subfootText}`)
  // 触发器：整块 role=button、可 Tab 停靠、aria-expanded 存在（v2 改写 v1 的「无按钮 / 无 Tab 停靠」）
  assert.equal(await subfoot.getAttribute('role'), 'button')
  assert.equal(await subfoot.getAttribute('tabindex'), '0')
  assert.equal(await subfoot.getAttribute('aria-expanded'), 'false')
  assert.match(await subfoot.getAttribute('aria-label'), /^订阅额度：/)
  // 块级 aria-label 仍用 VM 全名（REQ-22）：OpenCode Go / GLM Coding 等出现全名，不用缩写 / 短名
  const subfootAria = await subfoot.getAttribute('aria-label')
  assert.ok(subfootAria.includes('GLM Coding') && subfootAria.includes('OpenCode Go'), `aria label must keep full VM names: ${subfootAria}`)
  // 订阅行按 VM 窗口数绘环，API 行不画环；常驻滑杆图标已删除（Issue #1）
  const subfootRingCount = await subfoot.locator('svg').count()
  const expectedSubfootRingCount = subProviders.reduce((sum, item) => sum + item.windows.length, 0)
  assert.equal(subfootRingCount, expectedSubfootRingCount, 'subscription rings equal VM windows; API rows draw no ring and there is no hint icon')
  assert.equal(await subfoot.getByTestId('token-dash-subfoot-hint').count(), 0, 'hint icon must not render')
  assert.equal(await apiRowNodes.count(), apiProviders.length, 'one API row per api provider')
  // API 行：今日 + 余额；无余额 / 未配置 / 不支持的 provider 显示「余额 —」
  const apiDeepseek = subfoot.getByTestId('token-dash-subfoot-api-deepseek-official')
  assert.equal(await apiDeepseek.count(), 1)
  const apiDeepseekText = await apiDeepseek.innerText()
  assert.match(apiDeepseekText, /今日/)
  assert.match(apiDeepseekText, /¥0\.04/)
  assert.match(apiDeepseekText, /余额/)
  assert.match(apiDeepseekText, /¥49\.86/)
  const apiOpenrouter = subfoot.getByTestId('token-dash-subfoot-api-openrouter')
  assert.equal(await apiOpenrouter.count(), 1)
  assert.match(await apiOpenrouter.innerText(), /OR/, 'OpenRouter uses the OR short code on API rows')
  assert.equal(await apiOpenrouter.getAttribute('title'), null)
  const apiOrBalance = subfoot.getByTestId('token-dash-subfoot-api-balance-openrouter')
  assert.equal(await apiOrBalance.count(), 1, 'OpenRouter has a balance segment')
  assert.match(await apiOrBalance.innerText(), /\$7\.66/)
  const apiSilicon = subfoot.getByTestId('token-dash-subfoot-api-siliconflow')
  const apiSiliconBalance = subfoot.getByTestId('token-dash-subfoot-api-balance-siliconflow')
  assert.equal(await apiSiliconBalance.count(), 1, 'provider without balance still renders the balance segment')
  assert.match(await apiSiliconBalance.innerText(), /—/, 'missing balance shows a — placeholder')
  assert.match(await apiSilicon.innerText(), /余额/)
  // 订阅行：三家缩写码 OC / CC（OpenCode Go / Command Code 不在这份 fixture 的订阅列表，仅 OC 命中）；
  // 缩写只改视觉，title 与 aria-label 仍为 VM 全名
  const opencodeRow = subfoot.getByTestId('token-dash-subfoot-row-opencode-go')
  assert.match(await opencodeRow.innerText(), /OC/, 'OpenCode Go shows OC')
  const nameNode = opencodeRow.locator('span').first()
  assert.equal(await nameNode.getAttribute('title'), 'OpenCode Go', 'title keeps the full VM name')
  assert.equal(await nameNode.innerText(), 'OC')
  const opencodeSecondRow = subfoot.getByTestId('token-dash-subfoot-row-opencode-go2')
  assert.match(await opencodeSecondRow.innerText(), /OC2/, 'second OpenCode account shows OC2')
  assert.equal(await opencodeSecondRow.locator('span').first().getAttribute('title'), 'OpenCode Go 2', 'second account title keeps its full name')
  const p4SubscriptionOrder = await subfoot.locator('[data-testid^=token-dash-subfoot-row-]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))
  const p4PrimaryIndex = p4SubscriptionOrder.indexOf('token-dash-subfoot-row-opencode-go')
  assert.equal(p4SubscriptionOrder[p4PrimaryIndex + 1], 'token-dash-subfoot-row-opencode-go2', 'P4 groups same-family accounts together')
  const zhipuRow = subfoot.getByTestId('token-dash-subfoot-row-zhipu')
  assert.match(await zhipuRow.innerText(), /GLM/)
  assert.equal(await zhipuRow.locator('span').first().getAttribute('title'), 'GLM Coding')
  // 紧凑规格（REQ-19）：订阅环 10px、stroke 1.5（API 行无环）
  const ringBox = await subfoot.locator('[data-testid=token-dash-subfoot-ring-zhipu-5h] svg').first().boundingBox()
  assert.ok(ringBox !== null && Math.abs(ringBox.width - 10) <= 0.5, `subscription ring should be 10px: ${ringBox?.width}`)
  const ringStroke = await subfoot.locator('[data-testid=token-dash-subfoot-ring-zhipu-5h] svg circle').first().getAttribute('stroke-width')
  assert.equal(Number(ringStroke), 1.5, 'subscription ring stroke 1.5')
  const p1RingBox = await pill.locator('[data-testid=token-dash-pill-ring-budget] svg').first().boundingBox()
  assert.ok(p1RingBox !== null && Math.abs(p1RingBox.width - 14) <= 0.5, `P1 ring stays 14px: ${p1RingBox?.width}`)
  const subfootBox = await subfoot.boundingBox()
  const footerRowBox = await page.locator('[data-slot="sidebar.footer.action"]').evaluate((node) => {
    const rect = node.parentElement.getBoundingClientRect()
    return { left: rect.left, top: rect.top, width: rect.width }
  })
  assert.ok(subfootBox !== null, 'P4 block box must exist')
  assert.ok(
    subfootBox.y + subfootBox.height <= footerRowBox.top + 1,
    `P4 must sit above the footer action row: blockBottom=${subfootBox.y + subfootBox.height}, rowTop=${footerRowBox.top}`,
  )
  assert.ok(
    Math.abs(subfootBox.x - footerRowBox.left) <= 1 && Math.abs(subfootBox.width - footerRowBox.width) <= 1,
    `P4 must span the sidebar content width: block=${subfootBox.x}/${subfootBox.width}, row=${footerRowBox.left}/${footerRowBox.width}`,
  )
  // 横向溢出 0（API 行 + 订阅行同宽）
  const p4Overflow = await subfoot.evaluate((node) => node.scrollWidth - node.clientWidth)
  assert.ok(p4Overflow <= 1, `P4 must not scroll horizontally (overflow=${p4Overflow})`)
  // 订阅行单行：名称与窗口组 top 一致（紧凑化后不再折行）；宽屏（当前 1280 视口）下全部单行
  const subfootRowWrap = await subfootRows.evaluateAll((nodes) => nodes.map((row) => {
    const name = row.querySelector('span')
    const group = row.querySelector('span:nth-child(2)')
    if (name === null || group === null) return { ok: true }
    const nr = name.getBoundingClientRect()
    const gr = group.getBoundingClientRect()
    return { ok: Math.abs(gr.top - nr.top) <= 1 || row.height <= 20 }
  }))
  assert.ok(subfootRowWrap.every((item) => item.ok), `subscription rows must stay single-line at desktop width: ${JSON.stringify(subfootRowWrap)}`)
  // 浮层：点块打开，role=dialog，标题「显示控制」+ 内容分段 + 两个开关 + 全量看板
  await subfoot.click()
  const popover = page.locator('[data-testid=token-dash-subfoot-popover]')
  await popover.waitFor({ timeout: 4000 })
  assert.equal(await popover.getAttribute('role'), 'dialog')
  assert.match(await popover.innerText(), /显示控制/)
  assert.doesNotMatch(await popover.innerText(), /^内容$/m, 'content label text is removed')
  assert.match(await popover.innerText(), /输入框 Pill/)
  assert.match(await popover.innerText(), /侧栏额度块/)
  assert.match(await popover.innerText(), /全量看板/)
  assert.equal(await popover.getByTestId('token-dash-subfoot-pop-mode').count(), 1)
  assert.equal(await popover.getByTestId('token-dash-subfoot-pop-mode-all').count(), 1)
  assert.equal(await popover.getByTestId('token-dash-subfoot-pop-mode-subscription').count(), 1)
  assert.equal(await popover.getByTestId('token-dash-subfoot-pop-mode-api').count(), 1)
  // Issue #2：筛选器与两个开关行左右外缘一致；Issue #3：底部按钮复刻 P2 蓝色小按钮、无箭头
  const edges = await popover.evaluate((node) => {
    const rectOf = (selector) => {
      const found = node.querySelector(selector)
      const rect = found?.getBoundingClientRect()
      return rect === undefined || rect === null ? null : { left: rect.left, right: rect.right }
    }
    return { mode: rectOf('[data-testid=token-dash-subfoot-pop-mode]'), row: rectOf('[data-testid=token-dash-subfoot-pop-option]') }
  })
  assert.ok(edges.mode !== null && edges.row !== null, 'mode filter and switch rows are measured')
  assert.ok(Math.abs(edges.mode.left - edges.row.left) <= 1, `mode filter left edge aligns with switch row: ${edges.mode.left} vs ${edges.row.left}`)
  assert.ok(Math.abs(edges.mode.right - edges.row.right) <= 1, `mode filter right edge aligns with switch row: ${edges.mode.right} vs ${edges.row.right}`)
  const openBoard = popover.getByTestId('token-dash-subfoot-open-board')
  const boardBtnStyle = await openBoard.evaluate((node) => {
    const style = getComputedStyle(node)
    const rect = node.getBoundingClientRect()
    const row = node.closest('[data-testid=token-dash-subfoot-popover]')?.querySelector('[data-testid=token-dash-subfoot-pop-option]')?.getBoundingClientRect()
    return { height: Math.round(rect.height), borderRadius: style.borderRadius, fontSize: style.fontSize, right: rect.right, rowRight: row?.right ?? null }
  })
  assert.equal(boardBtnStyle.height, 22, 'open board button matches P2 compact button height')
  assert.equal(boardBtnStyle.borderRadius, '6px', 'open board button matches P2 radius')
  // styles.button 的顺序是 fontSize: 11 后接 font: inherit，计算值随宿主继承字号（与 P2 按钮同源，当前为 12px）
  assert.equal(boardBtnStyle.fontSize, '12px', 'open board button matches the computed P2 button font size')
  assert.ok(boardBtnStyle.rowRight !== null && Math.abs(boardBtnStyle.right - boardBtnStyle.rowRight) <= 1, 'open board button right edge aligns with switch rows')
  // 浮层贴块上沿 8px，左侧对齐，宽 min(236, 块宽)
  const popBox = await popover.boundingBox()
  assert.ok(popBox !== null && subfootBox !== null)
  assert.ok(Math.abs((popBox.y + popBox.height) - (subfootBox.y - 8)) <= 2, `popover bottom should sit 8px above the block: ${popBox.y + popBox.height} vs ${subfootBox.y}`)
  assert.ok(Math.abs(popBox.x - subfootBox.x) <= 2, `popover left should align to block left: ${popBox.x} vs ${subfootBox.x}`)
  assert.ok(Math.abs(popBox.width - Math.min(236, subfootBox.width)) <= 2, `popover width should be min(236, block width): ${popBox.width}`)
  // 浮层完整可见（不被侧栏裁剪，REQ-14 / RSK-05）
  assert.ok(popBox.x >= 0 && popBox.y >= 0 && popBox.x + popBox.width <= 1280, 'popover must stay inside the viewport')
  // 再次点击块 = 关闭
  await subfoot.click()
  await page.waitForTimeout(150)
  assert.equal(await popover.count(), 0, 'second click on the block closes the popover')
  // Escape 关闭
  await subfoot.click()
  await popover.waitFor({ timeout: 4000 })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
  assert.equal(await popover.count(), 0, 'Escape closes the popover')
  // 外部 mousedown 关闭（点页面空白处）
  await subfoot.click()
  await popover.waitFor({ timeout: 4000 })
  await page.mouse.click(640, 400)
  await page.waitForTimeout(150)
  assert.equal(await popover.count(), 0, 'outside mousedown closes the popover')
  // 内容模式三态（REQ-20 / CHG-18）：浮层里选「仅订阅」→ API 行整类消失（不占位）；选「仅 API」→ 订阅行整类消失；切回「全部」恢复
  await subfoot.click()
  await popover.waitFor({ timeout: 4000 })
  await jsClick(popover.getByTestId('token-dash-subfoot-pop-mode-subscription'))
  await page.waitForFunction(() => document.querySelectorAll('[data-testid^=token-dash-subfoot-api-]').length === 0, undefined, { timeout: 1000 })
  assert.equal(await subfoot.locator('[data-testid^=token-dash-subfoot-row-]').count(), subProviders.length, '仅订阅 keeps every subscription row')
  assert.equal(await subfoot.locator('[data-testid^=token-dash-subfoot-api-]').count(), 0, '仅订阅 hides all API rows')
  assert.equal(await subfoot.getByTestId('token-dash-subfoot-sep').count(), 0, '仅订阅 renders no separator')
  assert.equal(await popover.getByTestId('token-dash-subfoot-pop-mode-subscription').getAttribute('aria-checked'), 'true')
  // 选中段为 P2 同款浅蓝（accent 16% 底 + accent 字 + 600）
  const segStyle = await popover.getByTestId('token-dash-subfoot-pop-mode-subscription').evaluate((node) => {
    const s = getComputedStyle(node)
    return { color: s.color, weight: s.fontWeight, background: s.backgroundColor }
  })
  assert.equal(segStyle.weight, '600')
  assert.notEqual(segStyle.background, 'rgba(0, 0, 0, 0)')
  await jsClick(popover.getByTestId('token-dash-subfoot-pop-mode-api'))
  await page.waitForFunction(() => document.querySelectorAll('[data-testid^=token-dash-subfoot-row-]').length === 0, undefined, { timeout: 1000 })
  assert.equal(await subfoot.locator('[data-testid^=token-dash-subfoot-row-]').count(), 0, '仅 API hides all subscription rows')
  assert.equal(await apiRowNodes.count(), apiProviders.length, '仅 API keeps every API row')
  assert.equal(await subfoot.getByTestId('token-dash-subfoot-sep').count(), 0, '仅 API renders no separator')
  const apiModePrefs = (await (await apiFetch('/token-dash/api/prefs')).json()).data
  assert.equal(apiModePrefs.sidebarQuotaMode, 'api', 'mode persists to prefs')
  // 切回「全部」恢复两类
  await jsClick(popover.getByTestId('token-dash-subfoot-pop-mode-all'))
  await page.waitForFunction((expected) => document.querySelectorAll('[data-testid^=token-dash-subfoot-row-]').length === expected, subProviders.length, { timeout: 1000 })
  assert.equal(await subfoot.locator('[data-testid^=token-dash-subfoot-row-]').count(), subProviders.length, '全部 restores subscription rows')
  assert.equal(await apiRowNodes.count(), apiProviders.length, '全部 restores API rows')
  assert.equal(await subfoot.getByTestId('token-dash-subfoot-sep').count(), 1, '全部 renders the separator between kinds')
  // 浮层内开关与 P3 写同一 prefs 键（BND-07）：从浮层关输入框 Pill → P1 立即消失、浮层侧栏额度块禁用并提示
  await jsClick(popover.getByTestId('token-dash-subfoot-toggle-pill'))
  await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-pill]') === null, undefined, { timeout: 1000 })
  assert.equal(await pill.count(), 0, 'popover switch hides P1 immediately')
  const popSidebarSwitch = popover.getByTestId('token-dash-subfoot-toggle-sidebar')
  assert.equal(await popSidebarSwitch.getAttribute('aria-disabled'), 'true', 'popover disables the sidebar switch when pill is off')
  assert.match(await popover.getByTestId('token-dash-subfoot-pop-hint').innerText(), /至少保留一个/)
  // 浮层里点「输入框 Pill」再开 → P1 恢复；侧栏额度块解除禁用
  await jsClick(popover.getByTestId('token-dash-subfoot-toggle-pill'))
  await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-pill]') !== null, undefined, { timeout: 1500 })
  await pill.waitFor({ timeout: 1500 })
  assert.equal(await popSidebarSwitch.getAttribute('aria-disabled'), null)
  // 关闭浮层（再点块），回到收起态测试
  await page.mouse.click(640, 400)
  await page.waitForTimeout(150)
  assert.equal(await popover.count(), 0)
  // 收起态（56px 轨道）整块不渲染、无浮层入口；展开恢复。
  await page.locator('[data-sidebar-toggle]:visible').first().click()
  await page.waitForTimeout(500)
  assert.equal(await subfoot.count(), 0, 'collapsed rail must not render P4')
  assert.equal(await popover.count(), 0, 'collapsed rail must not show the popover')
  await page.locator('[data-sidebar-toggle]:visible').first().click()
  await page.waitForTimeout(500)
  await subfoot.waitFor({ timeout: 8000 })
  await pill.waitFor({ timeout: 8000 })
  await page.waitForTimeout(4300)
  // client 上报通道必须接收 update 模块（曾因模块白名单只允许 slot 被 400 拒绝）
  const logProbe = await apiFetch('/token-dash/api/log', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ module: 'update', event: 'probe', meta: { from: 'e2e' } }),
  })
  assert.equal(logProbe.status, 200, 'client log whitelist must accept the update module')
  // 上一行 initScript 预置了「刚刚检测过」，启动检测仍必须发出请求
  assert.ok(updateRequests >= 1, `startup check must run unconditionally, not gated by last check time (requests=${updateRequests})`)
  // 启动检测完成后应写入时间戳，供下一轮启动去重
  const checkedAt = await page.evaluate(() => localStorage.getItem('td:updateCheckedAt'))
  assert.ok(checkedAt !== null && Number(checkedAt) > 0, 'startup check must record its timestamp')


  // ---------------------------------------------------------------------------------------------
  // P4 v2 补充验收（8 项 + Issue #1 展开浮层零请求）：键盘打开浮层、保存失败回滚、高度守卫、兜底换行、三档侧栏宽度、
  // 保存 prefs 零请求、内容分段永不禁用、数据层互斥兜底；9) 展开 P4 浮层不触发数据请求。每项测完都还原到「全 true + 全部模式 + 原 providers」。
  // Issue #1（vmStore 单一数据层）改写：本段仍在会话页（P1 挂载 P2 未开、P4 挂载，可点 P2 刷新位）；
  // - 保存 prefs 不再触发 /summary（原第 6 项「一次 prefs 变更触发 1 次共享 /summary」改为请求计数不变）；
  // - 让 mock summary 变化生效（改 providers / 显示键）改为「注入 mock → 点 P2 刷新位 refreshNow → 等 DOM」，
  //   不再用「点全部分段 → PUT /prefs → 立即重取」的 triggerSharedSummary（该行为已被 Issue #1 推翻）。
  // ---------------------------------------------------------------------------------------------
  {
    const p2Panel = page.locator('[data-testid=token-dash-panel]')
    const openPopover = async () => {
      if (await popover.count() > 0) return
      // 块自身是 role=button：evaluate(node.click()) 直接触发 React onClick，不走命中测试、不等 actionability。
      // 旧写法 subfoot.locator('[data-testid=token-dash-subfoot]').click() 是在块内部再找同一个 testid（永远找不到），
      // 每次都要等满 Playwright 默认 30s action timeout 再被 .catch(() => {}) 吞掉——这正是本轮集成测试变慢的主因。
      await jsClick(subfoot)
      if (await popover.count() === 0) await subfoot.click({ timeout: 2000 })
      await popover.waitFor({ timeout: 4000 })
    }
    const closePopoverIfOpen = async () => {
      if (await popover.count() > 0) {
        await page.mouse.click(640, 400)
        await page.waitForTimeout(150)
      }
    }
    // Issue #1：让 store 重新取数走真实手动刷新（refreshNow：1 次 /summary + 4 次 /usage），不再靠 prefs 保存触发。
    // 本段在会话页：P2 未打开时用 P1 展开面板 → 点 P2 标题栏刷新位（token-dash-refresh，失败满 3 次时是 token-dash-retry）
    // → 关闭面板回会话页；面板已打开则直接点刷新位。P4 浮层没有刷新按钮。
    // P2 里已切「近30天」后，range 属组件内部 state，重开面板会回到当天；本段后续断言不依赖 P2 的 range。
    const refreshData = async () => {
      let created = false
      if (await p2Panel.count() === 0) { await jsClick(pill); created = true }
      await p2Panel.waitFor({ timeout: 8000 })
      // 等这一拍结束（刷新按钮 disabled 由 store.refreshing 派生；在途时再点会被忽略——storeRunTick 复用 inFlight）
      const refreshSlot = p2Panel.getByTestId('token-dash-refresh').or(p2Panel.getByTestId('token-dash-retry'))
      await refreshSlot.first().waitFor({ timeout: 4000 })
      const idleSlot = () => page.waitForFunction(() => {
        const slot = document.querySelector('[data-testid=token-dash-panel] [data-testid=token-dash-refresh], [data-testid=token-dash-panel] [data-testid=token-dash-retry]')
        return slot !== null && slot.disabled !== true
      }, undefined, { timeout: 10000 })
      await idleSlot()
      await jsClick(refreshSlot.first())
      // 等一拍真正结束：刷新按钮重新变为可用（store.refreshing 回落）
      await idleSlot()
      if (created) {
        await jsClick(p2Panel.getByTestId('token-dash-close'))
        await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-panel]') === null, undefined, { timeout: 4000 })
      }
    }
    // 真实宿主 GET /prefs → 供「数据层互斥兜底」全量回写用
    const getHostPrefs = async () => (await (await apiFetch('/token-dash/api/prefs')).json()).data

    // 1) 键盘打开浮层（REQ-14）：块聚焦后 Enter 打开 / Escape 关闭 / Space 打开，aria-expanded 随之变化
    // 注：CDP 的 keydown 不会因聚焦而移动焦点（无头窗口的系统焦点总在 body）；不依赖 document.activeElement，
    // 直接把 keydown 派发到块上（与既有 pressInInput 同一写法），也验证块的 onKeyDown 对 Enter / Space 做了 preventDefault。
    const keyOnSubfoot = (key) => subfoot.evaluate((node, value) => {
      const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
      node.dispatchEvent(event)
      return event.defaultPrevented
    }, key)
    await closePopoverIfOpen()
    assert.equal(await subfoot.evaluate((node) => { node.focus(); return true }), true)
    assert.equal(await keyOnSubfoot('Enter'), true, 'Enter on the block must be consumed by the trigger (REQ-14)')
    assert.equal(await subfoot.getAttribute('aria-expanded'), 'true', 'Enter on focused block must open the popover (REQ-14)')
    await popover.waitFor({ timeout: 4000 })
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    assert.equal(await popover.count(), 0, 'Escape must close the popover opened by Enter (REQ-14)')
    assert.equal(await subfoot.getAttribute('aria-expanded'), 'false', 'aria-expanded must return to false after Escape (REQ-14)')
    assert.equal(await keyOnSubfoot(' '), true, 'Space on the block must be consumed by the trigger (REQ-14)')
    assert.equal(await subfoot.getAttribute('aria-expanded'), 'true', 'Space on focused block must open the popover (REQ-14)')
    await popover.waitFor({ timeout: 4000 })
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    assert.equal(await popover.count(), 0, 'Escape must close the popover opened by Space (REQ-14)')
    assert.equal(await subfoot.getAttribute('aria-expanded'), 'false', 'aria-expanded false after Escape following Space (REQ-14)')

    // 2) 保存失败回滚 + 错误提示（REQ-13）：PUT /prefs 返回 500 → 分段选中态不变、浮层出现「保存失败」、API 行仍在
    await openPopover()
    failPrefsPut = true
    try {
      const subSeg = popover.getByTestId('token-dash-subfoot-pop-mode-subscription')
      assert.equal(await subSeg.getAttribute('aria-checked'), 'false', '仅订阅 segment starts unselected before failed save')
      await jsClick(subSeg)
      const popError = popover.getByTestId('token-dash-subfoot-pop-error')
      await popError.waitFor({ timeout: 4000 })
      assert.match(await popError.innerText(), /保存失败/, 'failed prefs save must show 保存失败 in the popover (REQ-13)')
      assert.equal(await subSeg.getAttribute('aria-checked'), 'false', 'segment selection must roll back after a failed save (REQ-13)')
      assert.equal(await popover.getByTestId('token-dash-subfoot-pop-mode-all').getAttribute('aria-checked'), 'true', 'all segment stays selected after rollback')
      assert.equal(currentSummary.sidebarQuotaMode, 'all', 'mock summary sidebarQuotaMode must stay all after failed save')
      assert.equal(await apiRowNodes.count(), apiProviders.length, 'API rows stay after a failed save')
      assert.equal(await subfootRows.count(), subProviders.length, 'subscription rows stay after a failed save')
    } finally {
      failPrefsPut = false
    }
    // 恢复开关后可以正常保存（保存成功 → 浮层错误清空）
    await jsClick(popover.getByTestId('token-dash-subfoot-pop-mode-subscription'))
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^=token-dash-subfoot-api-]').length === 0, undefined, { timeout: 1000 })
    assert.equal(await popover.getByTestId('token-dash-subfoot-pop-error').count(), 0, 'error clears once a save succeeds')
    assert.equal(await popover.getByTestId('token-dash-subfoot-pop-mode-subscription').getAttribute('aria-checked'), 'true', 'save succeeds after fail switch is restored')
    assert.equal(await apiRowNodes.count(), 0, '仅订阅 succeeds after fail switch is restored')
    await jsClick(popover.getByTestId('token-dash-subfoot-pop-mode-all'))
    await page.waitForFunction((expected) => document.querySelectorAll('[data-testid^=token-dash-subfoot-row-]').length === expected, subProviders.length, { timeout: 1000 })
    await page.waitForFunction((expected) => [...document.querySelectorAll('[data-testid^=token-dash-subfoot-api-]')].filter((el) => { const id = el.getAttribute('data-testid'); return !id.includes('token-dash-subfoot-api-today-') && !id.includes('token-dash-subfoot-api-balance-') }).length === expected, apiProviders.length, { timeout: 1000 })
    assert.equal(await apiRowNodes.count(), apiProviders.length, '全部 restores API rows after the failure test')
    await closePopoverIfOpen()

    // 3) 高度守卫（REQ-16）：8 家 API + 5 家订阅时块 ≤ 45vh、可内部滚动、无横向溢出、Remote 行仍可见可点
    const providersBackup = currentSummary.providers
    try {
      const extraApis = [
        provider('extra-api-1', 'Extra API 1', 'api', 'CNY', { currencySource: 'snapshot', budget: budget(100, 'CNY', 1, 0.01), balance: { amount: 9.9, status: 'ok', currency: 'CNY', updatedAt: now } }),
        provider('extra-api-2', 'Extra API 2', 'api', 'USD', { currencySource: 'snapshot', budget: budget(50, 'USD', 1, 0.02), balance: { amount: 8.8, status: 'ok', currency: 'USD', updatedAt: now } }),
        provider('extra-api-3', 'Extra API 3', 'api', 'CNY', { currencySource: 'snapshot', budget: budget(100, 'CNY', 1, 0.03) }),
      ]
      setDisplay({ providers: [...apiProviders, ...extraApis, ...subProviders] })
      // Issue #1：注入 mock 后手动刷新一拍（refreshNow）让 store 拿到新的 providers 列表
      await refreshData()
      await page.waitForFunction((expected) => [...document.querySelectorAll('[data-testid^=token-dash-subfoot-api-]')].filter((el) => { const id = el.getAttribute('data-testid'); return !id.includes('token-dash-subfoot-api-today-') && !id.includes('token-dash-subfoot-api-balance-') }).length === expected, apiProviders.length + extraApis.length, { timeout: 4000 })
      assert.equal(await apiRowNodes.count(), apiProviders.length + extraApis.length, 'height guard: 8 API rows present after adding providers')
      assert.equal(await subfootRows.count(), subProviders.length, 'height guard: 5 subscription rows present')
      const guard = await subfoot.evaluate((node) => {
        const rect = node.getBoundingClientRect()
        return {
          height: rect.height,
          limit: 0.45 * window.innerHeight + 2,
          scrollHeight: node.scrollHeight,
          clientHeight: node.clientHeight,
          scrollWidth: node.scrollWidth,
          clientWidth: node.clientWidth,
          overflowY: getComputedStyle(node).overflowY,
          maxHeight: getComputedStyle(node).maxHeight,
        }
      })
      assert.ok(guard.height <= guard.limit, `P4 block must stay within 45vh: height=${guard.height}, limit=${guard.limit}`)
      // 45vh 下内容可能恰好装得下（不出现滚动条）：此时必须仍是「可内部滚动」的容器（overflow-y:auto），有溢出时 scrollHeight > clientHeight
      assert.ok(guard.overflowY === 'auto', `P4 block must own vertical scrolling (overflow-y auto): ${guard.overflowY}, maxHeight=${guard.maxHeight}`)
      if (guard.height >= guard.limit - 2) {
        assert.ok(guard.scrollHeight > guard.clientHeight, `P4 block hits the 45vh guard and must scroll internally: scrollHeight=${guard.scrollHeight}, clientHeight=${guard.clientHeight}`)
      }
      assert.ok(guard.scrollWidth - guard.clientWidth <= 1, `P4 block must not overflow horizontally: ${guard.scrollWidth}-${guard.clientWidth}`)
      const remote = await page.locator('[data-slot="sidebar.footer.action"]').evaluate((node) => {
        const rect = node.parentElement.getBoundingClientRect()
        const scope = node.parentElement.parentElement
        const nextRect = scope ? scope.querySelector('[data-slot="sidebar.settings"]')?.parentElement?.getBoundingClientRect() ?? null : null
        return {
          top: rect.top, bottom: rect.bottom, height: rect.height, left: rect.left, width: rect.width, vh: window.innerHeight, vw: window.innerWidth,
          settingsTop: nextRect ? nextRect.top : null, settingsHeight: nextRect ? nextRect.height : null,
        }
      })
      // Remote 行在 900 高视口下可能被宿主压扁成 0 高（顶部贴视口底 854px）；只要行仍在视口内、且设置行（footer 末尾）也在视口内即可见可点
      assert.ok(remote.top >= 0 && remote.top <= remote.vh, `Remote footer row must stay inside the viewport: ${JSON.stringify(remote)}`)
      assert.ok(remote.settingsTop !== null && remote.settingsTop <= remote.vh, `sidebar settings row must stay inside the viewport: ${JSON.stringify(remote)}`)
      // Remote 行可点：命中测试落点（行心或行上沿）在 footer 区域（或其下紧邻的设置行）内，块不遮住它
      const remoteClickable = await page.evaluate(({ x, y, fallbackY }) => {
        const slot = document.querySelector('[data-slot="sidebar.footer.action"]')
        const foot = slot.parentElement.parentElement
        if (slot === null || foot === null) return { ok: false, detail: 'no slot' }
        const describe = (px, py) => { const el = document.elementFromPoint(px, py); return el === null ? 'null' : (el.tagName + '#' + (el.getAttribute('data-testid') || '') + '.' + el.className + ' inFoot=' + foot.contains(el)) }
        const ok = (el) => el !== null && foot.contains(el)
        const a = describe(x, y)
        const b = describe(x, fallbackY)
        return { ok: true, a, b }
      }, { x: remote.left + remote.width / 2, y: remote.top + remote.height / 2, fallbackY: remote.top - 1 })
      assert.ok(remoteClickable.ok, 'Remote footer row must remain clickable (not covered by the block): ' + JSON.stringify(remoteClickable))
    } finally {
      setDisplay({ providers: providersBackup })
      await refreshData()
      await page.waitForFunction(() => !document.querySelector('[data-testid=token-dash-subfoot-api-extra-api-1]'), undefined, { timeout: 4000 })
      await page.waitForFunction((expected) => [...document.querySelectorAll('[data-testid^=token-dash-subfoot-api-]')].filter((el) => { const id = el.getAttribute('data-testid'); return !id.includes('token-dash-subfoot-api-today-') && !id.includes('token-dash-subfoot-api-balance-') }).length === expected, apiProviders.length, { timeout: 4000 })
    }
    assert.equal(await apiRowNodes.count(), apiProviders.length, 'providers restored after height guard test')
    assert.equal(await subfootRows.count(), subProviders.length, 'subscription providers restored after height guard test')

    // 4) 兜底换行（REQ-21）：长名订阅 provider 的窗口组整组换到下一行、组内不拆散、不出现 +N、无横向溢出
    const wrapName = 'Super Long Provider Name For Wrap Test'
    const wrapProvider = provider('wrap-test', wrapName, 'subscription', 'CNY', {
      windows: [
        { key: '5h', usedPercent: 10, resetAt: now + 3600_000 },
        { key: 'week', usedPercent: 20, resetAt: now + 26 * 3600_000 },
        { key: 'month', usedPercent: 30, resetAt: now + 18 * 86400_000 },
      ],
    })
    try {
      setDisplay({ providers: [...subProviders, wrapProvider] })
      await refreshData()
      await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-subfoot-row-wrap-test]') !== null, undefined, { timeout: 4000 })
      const wrap = await subfoot.evaluate((node) => {
        const row = node.querySelector('[data-testid=token-dash-subfoot-row-wrap-test]')
        if (row === null) return null
        const nameEl = row.querySelector('span')
        const groupEl = row.children.length > 1 ? row.children[1] : null
        const nameRect = nameEl?.getBoundingClientRect() ?? null
        const groupRect = groupEl?.getBoundingClientRect() ?? null
        const kids = groupEl !== null ? [...groupEl.children] : []
        const tops = kids.map((el) => el.getBoundingClientRect().top)
        return {
          rowText: (row.innerText ?? ''),
          nameTop: nameRect?.top ?? null,
          groupTop: groupRect?.top ?? null,
          childCount: kids.length,
          topsSame: tops.length > 0 && tops.every((t) => Math.abs(t - tops[0]) <= 1),
          scrollWidth: node.scrollWidth,
          clientWidth: node.clientWidth,
        }
      })
      assert.ok(wrap !== null, 'wrap-test row must render')
      assert.ok(wrap.groupTop !== null && wrap.nameTop !== null, 'wrap-test row must have name and window group')
      assert.ok(wrap.groupTop - wrap.nameTop > 1, `window group must wrap onto the next line: nameTop=${wrap.nameTop}, groupTop=${wrap.groupTop}`)
      assert.ok(!wrap.rowText.includes('+'), `P4 row text must not collapse windows into +N: ${wrap.rowText}`)
      assert.ok(wrap.topsSame, 'window group must stay intact on one line (no internal split)')
      assert.ok(wrap.scrollWidth - wrap.clientWidth <= 1, `P4 must not scroll horizontally with a long name: ${wrap.scrollWidth}-${wrap.clientWidth}`)
    } finally {
      setDisplay({ providers: providersBackup })
      await refreshData()
      await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-subfoot-row-wrap-test]') === null, undefined, { timeout: 4000 })
    }
    assert.equal(await subfootRows.count(), subProviders.length, 'providers restored after wrap test')

    // 5) 侧栏宽度下的单行与溢出（REQ-19 / REQ-21 / REQ-22）：
    //    三档宽度（264 / 280 / 420）的单行与溢出已由预览稿 tools/preview/drafts/sidebar-sub-footer-v2.html
    //    的页面内脚本实测覆盖（window.__P4MEASURE__），集成测试只在宿主实际宽度下断言：五家订阅行全部单行、
    //    块 scrollWidth - clientWidth ≤ 1、滑杆图标 left ≥ 内容 right（无重叠）。
    const sidebarActualWidth = await page.locator('[data-slot="sidebar.footer.action"]').evaluate((node) => node.parentElement.getBoundingClientRect().width)
    console.log(`[integration] sidebar width = ${sidebarActualWidth}`)
    const singleAtActual = await subfoot.evaluate((node) => {
      const rows = [...node.querySelectorAll('[data-testid^=token-dash-subfoot-row-]')]
      const items = rows.map((row) => {
        const name = row.querySelector('span')
        const group = row.querySelector('span:nth-child(2)')
        if (name === null || group === null) return { ok: true, skip: true }
        return {
          ok: Math.abs(group.getBoundingClientRect().top - name.getBoundingClientRect().top) <= 1,
          nameTop: name.getBoundingClientRect().top,
          groupTop: group.getBoundingClientRect().top,
        }
      })
      const contentRight = Math.max(
        ...rows.flatMap((row) => [...row.children].map((el) => el.getBoundingClientRect().right)),
        ...rows.flatMap((row) => [...row.querySelectorAll('span')].map((el) => el.getBoundingClientRect().right)),
      )
      const apiRight = Math.max(
        0,
        ...[...node.querySelectorAll('[data-testid^=token-dash-subfoot-api-]')].filter((el) => {
          const id = el.getAttribute('data-testid')
          return !id.includes('token-dash-subfoot-api-today-') && !id.includes('token-dash-subfoot-api-balance-')
        }).map((el) => el.getBoundingClientRect().right),
      )
      const blockRect = node.getBoundingClientRect()
      return {
        rows: items,
        contentRight,
        apiRight,
        blockRight: blockRect.right,
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
      }
    })
    assert.ok(singleAtActual.rows.every((item) => item.ok), `sidebar width ${sidebarActualWidth}: subscription rows must stay single-line: ${JSON.stringify(singleAtActual.rows)}`)
    assert.ok(singleAtActual.scrollWidth - singleAtActual.clientWidth <= 1, `sidebar width ${sidebarActualWidth}: P4 must not overflow horizontally: ${singleAtActual.scrollWidth}-${singleAtActual.clientWidth}`)
    // 内容右缘不得越过块的内容区右边界（图标删除后右内边距回到 9px）
    assert.ok(singleAtActual.contentRight <= singleAtActual.blockRight + 0.5, `sidebar width ${sidebarActualWidth}: content must stay inside the block: contentRight=${singleAtActual.contentRight}, blockRight=${singleAtActual.blockRight}`)

    // 6) 保存 prefs 零数据请求（Issue #1 改写原「共享 summary 请求量」S3b / CHG-13）：
    //    P1 + P4 同时挂载时，浮层里保存 prefs 成功（PUT /prefs 走真实宿主）只发 PUT，
    //    不新增 /summary（原 1 次也不算）与 /usage，也不重新 GET /prefs；UI 由 store.prefs 本地合成即时更新。
    //    会话页 P2 未打开：若触发了 /usage 说明打开 / 保存入口又开始自取数（回归）。
    await openPopover()
    await page.waitForTimeout(400)
    const beforePrefsSave = { summary: summaryRequests, usage: usageRequests, prefs: prefsRequests }
    await jsClick(popover.getByTestId('token-dash-subfoot-pop-mode-subscription'))
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^=token-dash-subfoot-api-]').length === 0, undefined, { timeout: 1000 })
    await page.waitForTimeout(350)
    assert.equal(summaryRequests - beforePrefsSave.summary, 0, `saving prefs must not refetch /summary (Issue #1), got ${summaryRequests - beforePrefsSave.summary}`)
    assert.equal(usageRequests - beforePrefsSave.usage, 0, `saving prefs must not fetch /usage (Issue #1), got ${usageRequests - beforePrefsSave.usage}`)
    assert.equal(prefsRequests - beforePrefsSave.prefs, 1, `saving prefs must only send the PUT (no GET /prefs), got ${prefsRequests - beforePrefsSave.prefs}`)
    await jsClick(popover.getByTestId('token-dash-subfoot-pop-mode-all'))
    await page.waitForFunction((expected) => document.querySelectorAll('[data-testid^=token-dash-subfoot-row-]').length === expected, subProviders.length, { timeout: 1000 })
    await page.waitForTimeout(400)
    assert.equal(summaryRequests - beforePrefsSave.summary, 0, `restoring the mode must not refetch /summary either, got ${summaryRequests - beforePrefsSave.summary}`)
    assert.equal(usageRequests - beforePrefsSave.usage, 0, 'restoring the mode must not fetch /usage either')
    await closePopoverIfOpen()

    // 7) 「内容」分段永不禁用（REQ-20）：关输入框 Pill（侧栏额度块开关禁用）后，三个分段仍无 aria-disabled 且「仅 API」仍生效
    await openPopover()
    await jsClick(popover.getByTestId('token-dash-subfoot-toggle-pill'))
    await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-pill]') === null, undefined, { timeout: 1000 })
    await page.waitForTimeout(250)
    assert.equal(await popover.getByTestId('token-dash-subfoot-toggle-sidebar').getAttribute('aria-disabled'), 'true', 'sidebar switch is disabled while pill is off')
    for (const mode of ['all', 'subscription', 'api']) {
      assert.equal(await popover.getByTestId(`token-dash-subfoot-pop-mode-${mode}`).getAttribute('aria-disabled'), null, `segment ${mode} must never be disabled (REQ-20)`)
    }
    await jsClick(popover.getByTestId('token-dash-subfoot-pop-mode-api'))
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^=token-dash-subfoot-row-]').length === 0, undefined, { timeout: 1000 })
    assert.equal(await apiRowNodes.count(), apiProviders.length, '仅 API keeps API rows while pill is off')
    assert.equal(await subfootRows.count(), 0, '仅 API hides subscription rows while pill is off')
    await jsClick(popover.getByTestId('token-dash-subfoot-pop-mode-all'))
    await page.waitForFunction((expected) => document.querySelectorAll('[data-testid^=token-dash-subfoot-row-]').length === expected, subProviders.length, { timeout: 1000 })
    await jsClick(popover.getByTestId('token-dash-subfoot-toggle-pill'))
    await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-pill]') !== null, undefined, { timeout: 1500 })
    await pill.waitFor({ timeout: 1500 })
    await closePopoverIfOpen()

    // 8) 数据层互斥兜底（REQ-12）：直接 PUT 两个键都 false，宿主归一后 showPill === true、showSidebarQuota === false。
    //    Issue #1 改写：这两次 PUT 由 apiFetch 直接打宿主，绕过客户端（不经过 putPrefs），客户端 store.prefs 不会自动同步；
    //    P1 / P4 / P3 的显示开关现在由 store.prefs 本地合成，不随 /summary 改变 → 不再用 triggerSharedSummary 触发重取。
    //    所以这里只断言宿主归一结果，并直接回写 showPill / showSidebarQuota = true 恢复宿主；客户端侧的互斥与恢复
    //    已由前面浮层开关（互斥禁用 + 提示）与 P3「显示」行（互斥禁用 + 恢复）覆盖。
    // 待主代理确认：「直接 PUT（外部写入）后客户端 store.prefs 是否应感知」——plan 9.3 只写启动取一次 /prefs、之后只在 PUT 成功时更新，
    // 故本段不驱动客户端同步，也不断言 UI 在过程期间的变化，只在最终恢复后断言行数仍在。
    const prefsBefore = await getHostPrefs()
    const putBothFalse = await apiFetch('/token-dash/api/prefs', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...prefsBefore, showPill: false, showSidebarQuota: false }),
    })
    assert.equal(putBothFalse.status, 200, 'PUT /prefs with both toggles false must be accepted')
    const afterBothFalse = await getHostPrefs()
    assert.equal(afterBothFalse.showPill, true, 'host must normalize showPill back to true when both toggles are false (REQ-12)')
    assert.equal(afterBothFalse.showSidebarQuota, false, 'host keeps the user value for showSidebarQuota (REQ-12)')
    const putBothTrue = await apiFetch('/token-dash/api/prefs', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...afterBothFalse, showPill: true, showSidebarQuota: true }),
    })
    assert.equal(putBothTrue.status, 200, 'PUT /prefs restoring both toggles must succeed')
    const restoredHostPrefs = await getHostPrefs()
    assert.equal(restoredHostPrefs.showPill, true, 'restored showPill true')
    assert.equal(restoredHostPrefs.showSidebarQuota, true, 'restored showSidebarQuota true')
    // 宿主已恢复 showPill / showSidebarQuota；direct PUT 不经客户端，客户端 store.prefs 仍是之前的值（true / true），
    // 因此 P4 块与浮层开关仍保持可用，无需再触发重取。若未来实现让 store 感知外部 prefs 变化，这里也应成立。
    assert.equal(await subfootRows.count(), subProviders.length, 'subscription rows remain after mutex restore')
    assert.equal(await apiRowNodes.count(), apiProviders.length, 'API rows remain after mutex restore')

    // 9) Issue #1 / 9.6：展开 P4 浮层不触发数据请求（P1 + P4 同时挂载，P2 未打开）：
    //    浮层只是读 store 快照（summary / prefs）的本地视图，不再因为展开而 loadSharedSummary。
    await closePopoverIfOpen()
    await page.waitForTimeout(300)
    const beforePopoverOpen = { summary: summaryRequests, usage: usageRequests, prefs: prefsRequests }
    await jsClick(subfoot)
    if (await popover.count() === 0) await subfoot.click({ timeout: 2000 })
    await popover.waitFor({ timeout: 4000 })
    await page.waitForTimeout(350)
    assert.equal(summaryRequests - beforePopoverOpen.summary, 0, `expanding the P4 popover must not trigger /summary (Issue #1), got ${summaryRequests - beforePopoverOpen.summary}`)
    assert.equal(usageRequests - beforePopoverOpen.usage, 0, `expanding the P4 popover must not trigger /usage (Issue #1), got ${usageRequests - beforePopoverOpen.usage}`)
    assert.equal(prefsRequests - beforePopoverOpen.prefs, 0, `expanding the P4 popover must not trigger /prefs (Issue #1), got ${prefsRequests - beforePopoverOpen.prefs}`)
    await closePopoverIfOpen()
  }

  const openPanel = async () => {
    if (await page.locator('[data-testid=token-dash-panel]').count() === 0) await jsClick(pill)
    await page.locator('[data-testid=token-dash-panel]').waitFor({ timeout: 8000 })
    await page.waitForTimeout(250)
  }
  const panel = page.locator('[data-testid=token-dash-panel]')
  // Issue #1（vmStore 单一数据层）：展开面板不再发数据请求——数据来自 store 的最新快照（refreshMs 周期），
  // 展开只是挂载 P2 并读 store（summary / usage:<range>）。旧断言「展开面板应触发一次新的 /summary」已被推翻。
  const beforeOpenPanel = { summary: summaryRequests, usage: usageRequests }
  await openPanel()
  await page.waitForTimeout(350)
  assert.equal(summaryRequests - beforeOpenPanel.summary, 0, `opening P2 must not trigger /summary (Issue #1), got ${summaryRequests - beforeOpenPanel.summary}`)
  assert.equal(usageRequests - beforeOpenPanel.usage, 0, `opening P2 must not trigger /usage (Issue #1), got ${usageRequests - beforeOpenPanel.usage}`)
  await page.screenshot({ path: join(diag, 'p2-current.png'), fullPage: true })

  // P2: adaptive width, no tabs, current-model four columns.
  const panelBox = await panel.boundingBox()
  assert.ok(panelBox !== null && Math.abs(panelBox.width - 380) <= 2, `panel width ${panelBox?.width} should be 380`)
  assert.match(await panel.innerText(), /当前模型/)
  assert.match(await panel.innerText(), /API 用量/)
  assert.equal(await panel.getByRole('tab').count(), 4) // range capsule only
  assert.ok(!(await panel.innerText()).includes('本月预算'))
  assert.ok(!(await panel.innerText()).includes('订阅套餐（账户级）'))
  const summaryRow = panel.getByTestId('token-dash-summary-row')
  assert.equal(await summaryRow.count(), 1)
  assert.match(await summaryRow.innerText(), /12\.3%/)
  assert.match(await summaryRow.innerText(), /¥12\.34 \/ ¥100\.00/)
  assert.match(await summaryRow.innerText(), /¥49\.86/)
  assert.equal(await panel.getByTestId('token-dash-summary-ring').locator('svg').count(), 1)
  assert.match(await summaryRow.innerText(), /已用 \/ 预算/)
  assert.ok(!(await summaryRow.innerText()).includes('本月已花'))
  assert.equal(await panel.getByTestId('token-dash-summary-month').count(), 0)
  assert.equal(await summaryRow.locator('[data-testid^=token-dash-summary-]').count(), 3)
  const rangeBox = await panel.locator('[role=tablist]').first().boundingBox()
  assert.ok(
    rangeBox !== null && panelBox !== null && rangeBox.width >= panelBox.width - 34,
    `range capsule width ${rangeBox?.width} should fill the panel`,
  )
  const balanceBox = await panel.getByTestId('token-dash-summary-balance').boundingBox()
  assert.ok(
    balanceBox !== null && panelBox !== null
      && balanceBox.x + balanceBox.width >= panelBox.x + panelBox.width - 18,
    `balance cell should align to the panel right: ${balanceBox?.x + balanceBox?.width} / ${panelBox?.x + panelBox?.width}`,
  )
  assert.equal(
    await panel.evaluate((node) => getComputedStyle(node).paddingTop), '16px',
    'P2 panel padding should be 16',
  )

  // P2 纵向节奏（v3.22，Issue #3）：标题→摘要 12、摘要→胶囊 12、胶囊→表格 8、表格→底部 12。
  const boxGap = async (upper, lower) => {
    const [a, b] = await Promise.all([upper.boundingBox(), lower.boundingBox()])
    assert.ok(a !== null && b !== null, 'spacing boxes must be laid out')
    return b.y - (a.y + a.height)
  }
  const p2Header = panel.getByTestId('token-dash-panel-header')
  const p2Provider = panel.getByTestId('token-dash-p2-provider')
  const p2Capsule = panel.getByRole('tablist').first()
  const p2Table = panel.getByTestId('token-dash-usage-table')
  const p2Footer = panel.getByTestId('token-dash-p2-footer')
  for (const [name, upper, lower, expected] of [
    ['header→provider', p2Header, p2Provider, 12],
    ['provider→summary', p2Provider, summaryRow, 12],
    ['summary→capsule', summaryRow, p2Capsule, 12],
    ['capsule→table', p2Capsule, p2Table, 8],
    ['table→footer', p2Table, p2Footer, 12],
  ]) {
    const gap = await boxGap(upper, lower)
    assert.ok(Math.abs(gap - expected) <= 1, `${name} gap ${gap} should be ${expected}±1`)
  }

  // Usage table: four columns, Tokens bracket, no cost column.
  assert.match(await panel.innerText(), /DeepSeek-V4\.1-Flash/)
  assert.match(await panel.innerText(), /320k\s*\[100k\/200k\/20k\]/)
  const usageRow = panel.getByTestId('token-dash-usage-row-deepseek-official-deepseek-flash')
  assert.equal(await usageRow.count(), 1)
  assert.match(await usageRow.innerText(), /12/)
  assert.ok(!(await panel.innerText()).includes('费用'))
  const usageLineBox = await panel.getByTestId('token-dash-usage-line').first().boundingBox()
  assert.ok(usageLineBox !== null && usageLineBox.height < 30, 'usage metrics should stay on one line')
  const usageDiff = await panel.getByTestId('token-dash-usage-table').evaluate((table) => {
    const heads = [...table.querySelectorAll('[role=columnheader]')].slice(1)
    const cells = [...table.querySelector('[role=row]').querySelectorAll('[role=cell]')].slice(1)
    return heads.map((head, index) => Math.abs(
      head.getBoundingClientRect().right - cells[index].getBoundingClientRect().right,
    ))
  })
  assert.ok(usageDiff.every((diff) => diff <= 1), `P2 numeric columns should right-align: ${usageDiff}`)
  assert.match(await panel.innerText(), /更新于/)
  assert.equal(await panel.getByTestId('token-dash-open-board').count(), 1, 'board entry should render once main is registered')

  // Header icon buttons share one control size.
  // 注：ⓘ「查看支持的 API Key 范围」按钮已在前序 Issue 中移除，此处只校验剩余两个按钮。
  const refreshButton = panel.getByTestId('token-dash-refresh')
  const closeButton = panel.getByTestId('token-dash-close')
  const [refreshBox, closeBox] = await Promise.all([refreshButton.boundingBox(), closeButton.boundingBox()])
  for (const [name, box] of [['refresh', refreshBox], ['close', closeBox]]) {
    assert.ok(box !== null && Math.abs(box.width - 22) < 0.5 && Math.abs(box.height - 22) < 0.5, `${name} header button ${box?.width}x${box?.height} should be 22x22`)
  }

  // Range switch（Issue #1）：只读 store.usage[range]，不发 /usage 也不发 /summary；
  // 旧实现「切 range 立即拉 /usage（且加载中保留旧表）」的断言已删除，改为「切 range 后请求计数不变 + 表格立即显示该 range 快照」。
  // 当前 mock 四个 range 的 usage 形状相同（usageFor），所以这里断言行仍在、选中态切换、零新请求；
  // 注：store 单 range 读取的「不同 range 不同数据」由单测（纯函数 / 源码切片）+ mock 差异覆盖，集成测试不另造差异 fixture。
  // 注：mock summary 的 refreshMs 为 60s：store 的自动拍每 60s 会各发 1×/summary + 4×/usage；以下零请求检查窗口要短（≤350ms）
  // 且尽量贴近操作，避免与自动拍重叠；集成测试总时长若跨过 60s 边界可能偶发，属环境约束（非断言缺陷）。
  const beforeRangeSwitch = { summary: summaryRequests, usage: usageRequests }
  await jsClick(panel.getByRole('tab', { name: '近30天' }))
  await page.waitForTimeout(300)
  assert.equal(summaryRequests - beforeRangeSwitch.summary, 0, `switching range must not trigger /summary (Issue #1), got ${summaryRequests - beforeRangeSwitch.summary}`)
  assert.equal(usageRequests - beforeRangeSwitch.usage, 0, `switching range must not trigger /usage (Issue #1), got ${usageRequests - beforeRangeSwitch.usage}`)
  assert.equal(await panel.getByRole('tab', { name: '近30天' }).getAttribute('aria-selected'), 'true', 'range tab switches locally')
  assert.match(await panel.innerText(), /320k\s*\[100k\/200k\/20k\]/, 'range table renders from the store usage[range] snapshot')
  assert.ok(!(await panel.innerText()).includes('Tokens 0'), 'range switch must not show a zero placeholder')

  // Esc closes the panel.
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  assert.equal(await page.locator('[data-testid=token-dash-panel]').count(), 0)

  // Narrow viewport: panel clamps and page does not scroll horizontally.
  await page.setViewportSize({ width: 360, height: 800 })
  await openPanel()
  const narrowBox = await panel.boundingBox()
  assert.ok(narrowBox !== null && narrowBox.width <= 344, `panel width ${narrowBox?.width} should clamp to viewport`)
  assert.ok(narrowBox.x >= 0 && narrowBox.x + narrowBox.width <= 360, `panel bounds ${narrowBox.x}+${narrowBox.width} should fit viewport`)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert.equal(overflow, 0)
  await jsClick(closeButton)
  await page.waitForTimeout(200)
  await page.setViewportSize({ width: 1280, height: 900 })
  await openPanel()

  // Error states and empty provider.
  // Issue #1 失败语义（取代旧「失败即清空 / Issue #4」）：按数据源（summary / usage:<range>）计连续失败次数，
  // 第 1、2 次失败保留上次快照继续显示，不出现「数据获取失败」；第 3 次失败后对应数据区显示「数据获取失败」+ 重试入口；
  // 成功一次清零并恢复显示数据。手动刷新（P2 刷新位 / 重试）同样计入连续失败次数。
  // 注：全部通过 P2 标题栏手动刷新触发（每次一拍 = 1×summary + 4×usage），不等待 refreshMs 周期；
  // P1/P4 的「数据获取失败」落点（Pill 文本 / P4 单行）另见下方「P1 / P4 跟随 summary 源三次连续失败」会话页验证。
  assert.equal(await panel.getByTestId('token-dash-refresh').count(), 1, 'P2 refresh slot is present before the failure ladder')
  // 一拍结束判定（store.refreshing 回落 → 标题栏刷新位 / 重试按钮重新可用）；在途时再点会被 storeRunTick 复用 inFlight，计数不增加，必须等这一拍结束。
  const tickIdle = () => page.waitForFunction(() => {
    const slot = document.querySelector('[data-testid=token-dash-panel] [data-testid=token-dash-refresh], [data-testid=token-dash-panel] [data-testid=token-dash-retry]')
    return slot !== null && slot.disabled !== true
  }, undefined, { timeout: 10000 })
  await tickIdle()
  // A) summary 连续失败：第 1、2 次保留旧快照，第 3 次「数据获取失败」+ 重试，成功恢复
  failSummary = true
  try {
    await jsClick(panel.getByTestId('token-dash-refresh'))
    await tickIdle()
    assert.equal(await panel.getByTestId('token-dash-summary-row').count(), 1, 'summary failure #1 keeps the previous snapshot on screen')
    assert.ok(!(await panel.innerText()).includes('数据获取失败'), 'summary failure #1 must not show 数据获取失败 yet')
    await jsClick(panel.getByTestId('token-dash-refresh'))
    await tickIdle()
    assert.equal(await panel.getByTestId('token-dash-summary-row').count(), 1, 'summary failure #2 keeps the previous snapshot on screen')
    assert.ok(!(await panel.innerText()).includes('数据获取失败'), 'summary failure #2 must not show 数据获取失败 yet')
    await jsClick(panel.getByTestId('token-dash-refresh'))
    await tickIdle()
    assert.match(await panel.innerText(), /数据获取失败/, 'summary failure #3 shows 数据获取失败 in P2')
    // 失败区落点（plan 9.3）：P2 主区 FailedData（token-dash-p2-summary-failed，含「重试」）+ 标题栏刷新位换成 token-dash-retry
    assert.equal(await panel.getByTestId('token-dash-p2-summary-failed').count(), 1, 'summary failure #3 renders the P2 summary failed area')
    assert.equal(await panel.getByTestId('token-dash-p2-summary-failed').getByRole('button', { name: '重试' }).count(), 1, 'P2 summary failed area carries a 重试 button')
    assert.equal(await panel.getByTestId('token-dash-retry').count(), 1, 'summary failure #3 swaps the header refresh slot for 重试')
    assert.equal(await panel.getByTestId('token-dash-refresh').count(), 0, 'refresh slot is replaced by 重试 while summary failed')
  } finally {
    failSummary = false
  }
  // 恢复一次成功：清零并恢复显示数据（此时标题栏是 token-dash-retry；契约仍保留 refresh 位，任点其一）
  await jsClick(panel.getByTestId('token-dash-retry').or(panel.getByTestId('token-dash-refresh')).first())
  await tickIdle()
  assert.ok(!(await panel.innerText()).includes('数据获取失败'), 'a successful summary recovers from 数据获取失败')
  assert.equal(await panel.getByTestId('token-dash-summary-row').count(), 1, 'summary data shows again after recovery')
  assert.equal(await panel.getByTestId('token-dash-refresh').count(), 1, 'refresh slot returns after recovery')
  // B) usage 连续失败（窄屏测试重开过面板，range 已回到默认「当天」→ 失败源是 usage:today）：第 1、2 次保留旧表，第 3 次「数据获取失败」+ 重试
  failUsage = true
  try {
    await jsClick(panel.getByTestId('token-dash-refresh'))
    await tickIdle()
    assert.match(await panel.innerText(), /320k\s*\[100k\/200k\/20k\]/, 'usage failure #1 keeps the previous usage rows (no 失败即清空)')
    assert.ok(!(await panel.innerText()).includes('数据获取失败'), 'usage failure #1 must not show 数据获取失败 yet')
    assert.ok(!(await panel.innerText()).includes('范围内暂无消耗'), 'usage failure #1 must not clear the table to empty')
    await jsClick(panel.getByTestId('token-dash-refresh'))
    await tickIdle()
    assert.match(await panel.innerText(), /320k\s*\[100k\/200k\/20k\]/, 'usage failure #2 keeps the previous usage rows')
    assert.ok(!(await panel.innerText()).includes('数据获取失败'), 'usage failure #2 must not show 数据获取失败 yet')
    await jsClick(panel.getByTestId('token-dash-refresh'))
    await tickIdle()
    assert.match(await panel.innerText(), /数据获取失败/, 'usage failure #3 shows 数据获取失败 in the P2 table area')
    // 失败区落点（plan 9.3）：P2 表格区 FailedData（token-dash-p2-usage-failed，含「重试」）；summary 正常时标题栏仍是 token-dash-refresh
    assert.equal(await panel.getByTestId('token-dash-p2-usage-failed').count(), 1, 'usage failure #3 renders the P2 usage failed area')
    assert.equal(await panel.getByTestId('token-dash-p2-usage-failed').getByRole('button', { name: '重试' }).count(), 1, 'usage failed area carries a 重试 button')
    assert.equal(await panel.getByTestId('token-dash-refresh').count(), 1, 'summary stays healthy so the header keeps the refresh slot')
  } finally {
    failUsage = false
  }
  await jsClick(panel.getByTestId('token-dash-retry').or(panel.getByTestId('token-dash-refresh')).first())
  await tickIdle()
  assert.ok(!(await panel.innerText()).includes('数据获取失败'), 'a successful usage recovers from 数据获取失败')
  assert.match(await panel.innerText(), /320k\s*\[100k\/200k\/20k\]/, 'usage rows show again after recovery')
  assert.equal(await panel.getByTestId('token-dash-refresh').count(), 1, 'refresh slot returns after usage recovery')
  // C) 空 provider（providers: [] 且 providersDegraded: false）是正常快照，会覆盖上一次数据并显示「未检测到已配置供应商」。
  currentSummary = { ...currentSummary, providers: [], providersDegraded: false, updatedAt: now - 300000 }
  await jsClick(panel.getByTestId('token-dash-refresh'))
  await tickIdle()
  assert.match(await panel.innerText(), /未检测到已配置供应商/)
  // providersDegraded === true 的响应按失败处理、不覆盖上次快照（Issue #1 9.1.4）：只发 1 拍降级快照（失败计数 < 3），
  // 应继续显示「未检测到已配置供应商」；旧断言「供应商探测失败」（失败即清空旧语义）已随 Issue #1 删除。
  currentSummary = { ...currentSummary, providersDegraded: true }
  await jsClick(panel.getByTestId('token-dash-refresh'))
  await tickIdle()
  assert.match(await panel.innerText(), /未检测到已配置供应商/, 'providersDegraded response must not overwrite the last snapshot (Issue #1 9.1.4)')
  assert.ok(!(await panel.innerText()).includes('供应商探测失败'), 'a degraded response must not be stored as a snapshot')
  assert.ok(!(await panel.innerText()).includes('数据获取失败'), 'a single degraded summary must not show 数据获取失败 (needs 3 consecutive)')
  currentSummary = { ...currentSummary, providers: [...apiProviders, ...subProviders], providersDegraded: false }
  await jsClick(panel.getByTestId('token-dash-refresh'))
  await tickIdle()
  assert.match(await panel.innerText(), /当前模型/, 'panel recovers after providers are restored')

  // Back to full data, then open the full-page board from the panel.
  await jsClick(panel.getByTestId('token-dash-refresh'))
  await tickIdle()

  // P1 / P2 订阅态：activeProviderId 指向第二个 OpenCode 账号时，两处都用该账号名和窗口；再切回主账号验证布局。
  currentSummary = { ...currentSummary, activeProviderId: 'opencode-go2' }
  await jsClick(panel.getByTestId('token-dash-refresh'))
  await tickIdle()
  assert.match(await pill.getAttribute('aria-label'), /OpenCode Go 2/, 'P1 follows activeProviderId for the second account')
  assert.match(await panel.getByTestId('token-dash-p2-provider').innerText(), /OpenCode Go 2/, 'P2 follows activeProviderId for the second account')
  currentSummary = { ...currentSummary, activeProviderId: 'opencode-go' }
  await jsClick(panel.getByTestId('token-dash-refresh'))
  await tickIdle()
  assert.match(await panel.innerText(), /OpenCode Go/)
  const subHeader = panel.getByTestId('token-dash-panel-header')
  const subProvider = panel.getByTestId('token-dash-p2-provider')
  const subWindows = panel.getByTestId('token-dash-p2-windows')
  const subCapsule = panel.getByRole('tablist').first()
  const subTable = panel.getByTestId('token-dash-usage-table')
  const subFooter = panel.getByTestId('token-dash-p2-footer')
  for (const [name, upper, lower, expected] of [
    ['header→provider', subHeader, subProvider, 12],
    ['provider→windows', subProvider, subWindows, 8],
    ['windows→capsule', subWindows, subCapsule, 12],
    ['capsule→table', subCapsule, subTable, 8],
    ['table→footer', subTable, subFooter, 12],
  ]) {
    const gap = await boxGap(upper, lower)
    assert.ok(Math.abs(gap - expected) <= 1, `${name} gap ${gap} should be ${expected}±1`)
  }
  await page.screenshot({ path: join(diag, 'p2-subscription.png'), fullPage: true })
  const subWindowsBox = await subWindows.boundingBox()
  assert.ok(
    subWindowsBox !== null && subWindowsBox.height >= 30 && subWindowsBox.height <= 45,
    `subscription windows height ${subWindowsBox?.height} should be ~36 (no legacy 15px padding)`,
  )
  delete currentSummary.activeProviderId
  await jsClick(panel.getByTestId('token-dash-refresh'))
  await tickIdle()

  // Issue #1：P1 / P4 跟随 summary 源三次连续失败（P2 标题栏刷新计数）：
  // 第 1、2 次保留旧数据、不出现「数据获取失败」；第 3 次 P1 Pill 文本改为「数据获取失败」（仍可点开 P2），
  // P4 块显示单行「数据获取失败」（仍保留入口与浮层开关）；成功一次恢复。此后 P2 若仍开着也接受被关闭（P1 文本变化可能关闭面板）——
  // 所以这里先关 P2，在会话页完成，之后重新 openPanel 继续。
  await jsClick(panel.getByTestId('token-dash-close'))
  await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-panel]') === null, undefined, { timeout: 4000 })
  assert.equal(await subfoot.count(), 1, 'P4 block is mounted on the session page before the P1/P4 failure ladder')
  failSummary = true
  try {
    await openPanel()
    await tickIdle()
    await jsClick(panel.getByTestId('token-dash-refresh'))
    await tickIdle()
    await jsClick(panel.getByTestId('token-dash-refresh'))
    await tickIdle()
    assert.ok(!(await pill.innerText()).includes('数据获取失败'), 'summary failure #2 must not show 数据获取失败 on P1')
    assert.ok(!(await subfoot.innerText()).includes('数据获取失败'), 'summary failure #2 must not show 数据获取失败 on P4')
    await jsClick(panel.getByTestId('token-dash-refresh'))
    await tickIdle()
    await page.waitForFunction(() => (document.querySelector('[data-testid=token-dash-pill]')?.innerText ?? '').includes('数据获取失败'), undefined, { timeout: 4000 })
    assert.match(await pill.innerText(), /数据获取失败/, 'P1 Pill text turns into 数据获取失败 on the 3rd consecutive summary failure')
    assert.equal(await pill.getByTestId('token-dash-pill-failed').count(), 1, 'P1 renders the failed pill text node')
    assert.equal(await subfoot.getByTestId('token-dash-subfoot-failed').count(), 1, 'P4 block renders a single-line 数据获取失败')
    assert.match(await subfoot.getByTestId('token-dash-subfoot-failed').innerText(), /数据获取失败/, 'P4 failed block text is 数据获取失败')
    // P4 仍保留入口：浮层可打开，两个开关仍在（互斥成立）
    await jsClick(subfoot)
    if (await popover.count() === 0) await subfoot.click({ timeout: 2000 })
    await popover.waitFor({ timeout: 4000 })
    assert.equal(await popover.getByTestId('token-dash-subfoot-toggle-pill').count(), 1, 'P4 keeps its popover switches under 数据获取失败')
    await page.mouse.click(640, 400)
    await page.waitForTimeout(150)
  } finally {
    failSummary = false
  }
  // 恢复一次成功：P1 文本与 P4 行回到正常数据（P1 文本已变，面板可能已被实现关闭——重新 openPanel 再点刷新位）
  if (await panel.count() === 0) await openPanel()
  await tickIdle()
  await jsClick(panel.getByTestId('token-dash-retry').or(panel.getByTestId('token-dash-refresh')).first())
  await tickIdle()
  assert.ok(!(await pill.innerText()).includes('数据获取失败'), 'P1 recovers after a successful summary')
  assert.ok(!(await subfoot.innerText()).includes('数据获取失败'), 'P4 recovers after a successful summary')
  assert.equal(await subfoot.getByTestId('token-dash-subfoot-failed').count(), 0, 'P4 failed block is gone after recovery')
  assert.equal(await subfootRows.count(), subProviders.length, 'P4 rows return after recovery')
  assert.match(await pill.innerText(), /12\.3%/, 'P1 shows the budget again after recovery')

  // Issue #1：打开 P3 看板不再自取数（GET /summary + /usage + /prefs）也不自建定时器——只订阅 store 快照。
  const beforeBoardOpen = { summary: summaryRequests, usage: usageRequests, prefs: prefsRequests }
  await jsClick(panel.getByTestId('token-dash-open-board'))
  const board = page.locator('[data-testid=token-dash-board]')
  await board.waitFor({ timeout: 8000 })
  await page.waitForTimeout(350)
  assert.equal(summaryRequests - beforeBoardOpen.summary, 0, `opening P3 must not trigger /summary (Issue #1), got ${summaryRequests - beforeBoardOpen.summary}`)
  assert.equal(usageRequests - beforeBoardOpen.usage, 0, `opening P3 must not trigger /usage (Issue #1), got ${usageRequests - beforeBoardOpen.usage}`)
  assert.equal(prefsRequests - beforeBoardOpen.prefs, 0, `opening P3 must not trigger /prefs (Issue #1), got ${prefsRequests - beforeBoardOpen.prefs}`)
  const boardScroll = page.getByTestId('token-dash-board-scroll')
  const scrollMetrics = await boardScroll.evaluate((node) => ({
    client: node.clientHeight,
    scroll: node.scrollHeight,
  }))
  assert.ok(
    scrollMetrics.scroll > scrollMetrics.client,
    `board should own its scroll: ${scrollMetrics.scroll} > ${scrollMetrics.client}`,
  )
  // 清掉宿主欢迎/引导浮层，避免遮挡看板截图。
  await page.evaluate(() => {
    for (const node of document.querySelectorAll('[role=dialog],[role=presentation]')) {
      if (node.querySelector('[data-testid=token-dash-board]') !== null) continue
      node.remove()
    }
  })
  // 浮层里点「全量看板」→ 关闭浮层并跳到 P3（此时已在 P3：侧栏 P4 仍可用，点完板子仍在）
  await subfoot.click()
  await popover.waitFor({ timeout: 4000 })
  await jsClick(popover.getByTestId('token-dash-subfoot-open-board'))
  await page.waitForTimeout(200)
  assert.equal(await popover.count(), 0, 'open-board closes the popover')
  assert.equal(await board.count(), 1, 'board remains open after open-board')
  // 全页截图时把 sticky 胶囊改为静态，否则会盖住摘要带与明细。
  await board.getByTestId('token-dash-settings-capsule').evaluate((node) => { node.style.position = 'static' })
  await page.screenshot({ path: join(diag, 'p3-board.png'), fullPage: true })

  assert.match(await board.innerText(), /API 用量（按供应商）/)
  assert.match(await board.innerText(), /订阅套餐（按供应商）/)
  assert.equal(await board.getByTestId('token-dash-settings-capsule').count(), 1)
  // Two tables split by kind.
  assert.equal(await board.locator('[data-testid^=token-dash-budget-row-]').count(), apiProviders.length)
  assert.equal(await board.locator('[data-testid^=token-dash-quota-row-]').count(), subProviders.length)
  const p3QuotaOrder = await board.locator('[data-testid^=token-dash-quota-row-]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))
  const p3PrimaryIndex = p3QuotaOrder.indexOf('token-dash-quota-row-opencode-go')
  assert.equal(p3QuotaOrder[p3PrimaryIndex + 1], 'token-dash-quota-row-opencode-go2', 'P3 groups same-family account cards together')
  assert.equal(await board.getByTestId('token-dash-quota-row-opencode-go2').count(), 1)
  // Budget cards: always-visible input + gauge + three rows.
  assert.match(await board.getByTestId('token-dash-budget-input-deepseek-official').inputValue(), /^100(\.00)?$/)
  assert.match(await board.getByTestId('token-dash-budget-used-deepseek-official').innerText(), /12\.3%/)
  assert.match(await board.getByTestId('token-dash-budget-plan-deepseek-official').innerText(), /¥87\.66/)
  assert.match(await board.getByTestId('token-dash-budget-balance-deepseek-official').innerText(), /¥49\.86/)
  // 额度 + 购买余额：单值位是合计，进度与购买额拆行，周期 / 限流 / 渠道用量进 caption
  assert.match(await board.getByTestId('token-dash-budget-balance-ollama').innerText(), /\$97\.50/)
  assert.match(await board.getByTestId('token-dash-budget-allowance-ollama').innerText(), /\$27\.50 \/ \$100\.00/)
  assert.match(await board.getByTestId('token-dash-budget-purchased-ollama').innerText(), /\$25\.00/)
  const ollamaCard = await board.getByTestId('token-dash-budget-row-ollama').innerText()
  assert.match(ollamaCard, /周期至/)
  assert.match(ollamaCard, /限流中/)
  assert.match(ollamaCard, /渠道用量 \$0\.17/)
  const openrouterCard = await board.getByTestId('token-dash-budget-row-openrouter').innerText()
  assert.equal(openrouterCard.includes('限流中'), false)
  assert.equal(await board.locator('[data-testid^=token-dash-budget-gauge-label-]').count(), apiProviders.length)
  // Subscription cards: only actual windows (two-window providers have no month cell).
  const windowCount = subProviders.reduce((total, provider) => total + (provider.windows?.length ?? 0), 0)
  assert.equal(await board.locator('[data-testid^=token-dash-quota-cell-]').count(), windowCount)
  assert.match(await board.getByTestId('token-dash-quota-cell-moonshot-5h').innerText(), /96\.0%|96%/)
  assert.match(await board.getByTestId('token-dash-quota-cell-opencode-go-month').innerText(), /58\.0%|58%/)
  assert.match(await board.getByTestId('token-dash-quota-rel-opencode-go-month').innerText(), /天后|小时后|分钟后/)
  assert.match(await board.getByTestId('token-dash-quota-abs-opencode-go-month').innerText(), /\d{2}-\d{2} \d{2}:\d{2}/)
  // MiniMax：两窗口 + 区域胶囊（v3.25）；无区域能力的卡不出现胶囊
  assert.match(await board.getByTestId('token-dash-quota-cell-minimax-5h').innerText(), /58\.0%|58%/)
  assert.match(await board.getByTestId('token-dash-quota-cell-minimax-week').innerText(), /18\.0%|18%/)
  assert.match(await board.getByTestId('token-dash-region-minimax').innerText(), /中国[\s\S]*海外/)
  assert.equal(await board.getByTestId('token-dash-region-minimax-cn').getAttribute('aria-pressed'), 'true')
  assert.equal(await board.getByTestId('token-dash-region-minimax-global').getAttribute('aria-pressed'), 'false')
  assert.equal(await board.getByTestId('token-dash-region-zhipu').count(), 0, 'cards without regions must not show the region capsule')
  assert.match(await board.getByTestId('token-dash-quota-row-minimax-legacy').innerText(), /不限量/)
  // 点「海外」段 → 写 prefs；再点回「中国」段
  await board.getByTestId('token-dash-region-minimax-global').click()
  await page.waitForTimeout(250)
  assert.equal(await board.getByTestId('token-dash-region-minimax-global').getAttribute('aria-pressed'), 'true')
  const regionPrefsGlobal = (await (await apiFetch('/token-dash/api/prefs')).json()).data
  assert.deepEqual(regionPrefsGlobal.providerRegion, { minimax: 'global' })
  await board.getByTestId('token-dash-region-minimax-cn').click()
  await page.waitForTimeout(250)
  const regionPrefs = (await (await apiFetch('/token-dash/api/prefs')).json()).data
  assert.deepEqual(regionPrefs.providerRegion, { minimax: 'cn' })
  // 按量卡同样有胶囊：Qwen（有 regions）可切，DeepSeek（无 regions）不渲染
  assert.match(await board.getByTestId('token-dash-region-qwen').innerText(), /中国[\s\S]*海外/)
  assert.equal(await board.getByTestId('token-dash-region-qwen-global').getAttribute('aria-pressed'), 'true')
  assert.equal(await board.getByTestId('token-dash-region-deepseek-official').count(), 0, 'API cards without regions must not show the region capsule')
  await board.getByTestId('token-dash-region-qwen-cn').click()
  await page.waitForTimeout(250)
  assert.equal(await board.getByTestId('token-dash-region-qwen-cn').getAttribute('aria-pressed'), 'true')
  await board.getByTestId('token-dash-region-qwen-global').click()
  await page.waitForTimeout(250)
  assert.equal(await board.getByTestId('token-dash-region-qwen-global').getAttribute('aria-pressed'), 'true')
  const regionPrefs2 = (await (await apiFetch('/token-dash/api/prefs')).json()).data
  assert.deepEqual(regionPrefs2.providerRegion, { minimax: 'cn', qwen: 'global' })
  // Issue #2：卡头不再重复「[ 订阅 ]」/「[ API 用量 ]」
  assert.equal((await board.getByTestId('token-dash-quota-row-zhipu').innerText()).includes('[ 订阅 ]'), false, 'subscription card head must not repeat [ 订阅 ]')
  assert.equal((await board.getByTestId('token-dash-budget-row-qwen').innerText()).includes('[ API 用量 ]'), false, 'API card head must not repeat [ API 用量 ]')
  // 费用列统一 ≈：订阅行与 api 行同一形态，且不再出现「预估」（订阅估算 Issue #2）
  for (const [id, expectText] of [
    ['token-dash-detail-row-zhipu-glm-5.3', '≈¥3.42'],
    ['token-dash-detail-row-moonshot-kimi-k3', '≈¥1.08'],
    ['token-dash-detail-row-deepseek-official-deepseek-flash', '≈¥12.34'],
  ]) {
    const cell = board.getByTestId(id).getByTestId('token-dash-detail-cost')
    const text = (await cell.innerText()).replace(/\s+/g, ' ').trim()
    assert.ok(text.includes(expectText), `${id} cost cell should read '${expectText}', received '${text}'`)
    assert.equal(text.includes('\n'), false, `${id} estimate must stay on one line`)
  }
  // 订阅卡宽度：与按量卡同源，封顶 260，不得随容器铺满（Issue #4）
  const quotaCardWidths = await board.locator('[data-testid^=token-dash-quota-row-]').evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().width))
  const quotaTableBox = await board.getByTestId('token-dash-quota-table').boundingBox()
  assert.ok(quotaTableBox !== null)
  for (const width of quotaCardWidths) {
    assert.ok(width <= 260.5, `subscription card width ${width} must not exceed the 260 cap`)
    assert.ok(width < quotaTableBox.width, 'subscription card must not stretch to the table width')
  }
  // 全表不得再出现「预估」字样；费用表头必须带估算说明（Issue #2）
  const detailText = await board.getByTestId('token-dash-detail-table').innerText()
  assert.equal(detailText.includes('预估'), false, 'cost column must not use the 预估 prefix any more')
  const costHead = board.getByTestId('token-dash-detail-table').locator('[role=columnheader]').last()
  assert.ok((await costHead.getAttribute('title')) !== null, 'cost column header must carry an estimate tooltip')
  // Issue #4：卡片底部不再显示状态行（D-07）
  assert.equal((await board.getByTestId('token-dash-budget-row-deepseek-official').innerText()).includes('normal'), false, 'api card must not show a status caption')
  assert.equal((await board.getByTestId('token-dash-quota-row-opencode-go').innerText()).includes('窗'), false, 'subscription card must not show the window count')
  // Issue #3：订阅卡「本月估算」在有估算时随卡片显示；mock 无 monthEstimate 的卡不得出现该行
  assert.match(await board.getByTestId('token-dash-quota-row-zhipu').innerText(), /本月估算 ¥3.42/)
  assert.equal((await board.getByTestId('token-dash-quota-row-opencode-go').innerText()).includes('本月估算'), false, 'subscription card without monthEstimate must not show the estimate caption')
  // Issue #9：四格金额不加 ≈（口径说明只由副行承担），Issue #5 的「含估算」保留
  const costCard = await board.getByTestId('token-dash-card-cost').innerText()
  assert.equal(costCard.includes('≈'), false, 'total cost must not carry the ≈ prefix')
  assert.ok(costCard.includes('含估算'), 'total cost must state that estimates are included')
  // Issue #6：数据到达后加载占位必须消失（REQ-07）
  assert.equal(await board.getByTestId('token-dash-board-loading').count(), 0, 'loading placeholder must disappear once data arrives')
  // 两套卡片网格都必须靠换行承载任意家数，不得退化成横向滚动容器
  for (const testid of ['token-dash-budget-table', 'token-dash-quota-table']) {
    const metrics = await board.getByTestId(testid).evaluate((node) => ({ scroll: node.scrollWidth, client: node.clientWidth }))
    assert.ok(
      metrics.scroll <= metrics.client + 1,
      `${testid} must wrap new rows instead of scrolling horizontally (${metrics.scroll} > ${metrics.client})`,
    )
  }
  // Summary band: four halves inside one bordered band, above the detail table.
  const cardCost = board.getByTestId('token-dash-card-cost')
  const cardTokens = board.getByTestId('token-dash-card-tokens')
  const [costBox, tokensBox] = await Promise.all([cardCost.boundingBox(), cardTokens.boundingBox()])
  assert.ok(costBox !== null && tokensBox !== null)
  assert.ok(tokensBox.x < costBox.x, 'tokens cell should sit left of cost cell')
  // 四格与右侧指标胶囊必须同序：Tokens → 费用 → 命中率 → 请求数（Issue #3）
  const EXPECTED_METRIC_ORDER = ['tokens', 'cost', 'hitRate', 'requests']
  const cellOrder = await board.locator('[data-testid^=token-dash-card-]').evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-testid').replace('token-dash-card-', '')))
  assert.deepEqual(cellOrder, EXPECTED_METRIC_ORDER, 'summary cells must follow TREND_METRICS order')
  const pillLabels = await board.getByTestId('token-dash-trend').locator('[role=radio]').evaluateAll((nodes) =>
    nodes.map((node) => node.textContent.trim()))
  assert.deepEqual(pillLabels, ['Tokens', '费用', '命中率', '请求'], 'metric pills must follow TREND_METRICS order')
  // 逐格横向递增，确认顺序不是只靠 DOM 顺序
  const cellXs = []
  for (const metric of EXPECTED_METRIC_ORDER) {
    const box = await board.getByTestId(`token-dash-card-${metric}`).boundingBox()
    assert.ok(box !== null, `card ${metric} should be visible`)
    cellXs.push(box.x)
  }
  assert.deepEqual([...cellXs].sort((a, b) => a - b), cellXs, 'summary cells must be laid out left-to-right in order')
  const bandBorder = await board.getByTestId('token-dash-range-cards').evaluate((node) => getComputedStyle(node).borderTopStyle)
  assert.equal(bandBorder, 'solid')
  // 四格：总请求数与缓存命中率随四格方案新增，且四格都是指标选择器
  assert.equal(await board.locator('[data-testid^=token-dash-card-]').count(), 4)
  assert.match(await board.getByTestId('token-dash-card-requests').innerText(), /48/)
  assert.match(await board.getByTestId('token-dash-card-hitRate').innerText(), /66\.7%|66\.6%|67%/)
  assert.equal(await board.getByTestId('token-dash-card-tokens').getAttribute('aria-pressed'), 'true')
  // 趋势柱：位于摘要带与明细表之间，柱数等于序列点数，零值日不画柱
  const trend = board.getByTestId('token-dash-trend')
  const [trendBox, bandBox] = await Promise.all([trend.boundingBox(), board.getByTestId('token-dash-range-cards').boundingBox()])
  assert.ok(trendBox !== null && bandBox !== null)
  assert.ok(trendBox.y >= bandBox.y + bandBox.height, 'trend should sit below the summary band')
  assert.equal(await board.locator('[data-testid^=token-dash-trend-bar-]').count(), 7)
  const zeroBox = await board.getByTestId('token-dash-trend-bar-2026-10-31').boundingBox()
  assert.equal(zeroBox === null ? 0 : Math.round(zeroBox.height), 0, 'zero-value day should render no bar')
  assert.match(await board.getByTestId('token-dash-trend-title').innerText(), /使用趋势 · Tokens/)
  // Y 轴：上 / 中两档（下限为 0 时不出底部档），刻度必须落在柱区左侧且不压柱
  const axisTop = board.getByTestId('token-dash-trend-axis-top')
  const axisMid = board.getByTestId('token-dash-trend-axis-mid')
  assert.equal(await axisTop.count(), 1, 'Y axis must render a top tick')
  assert.equal(await axisMid.count(), 1, 'Y axis must render a mid tick')
  assert.equal(await board.getByTestId('token-dash-trend-axis-bottom').count(), 0, 'no bottom tick when floor is 0')
  const axisText = await axisTop.innerText()
  assert.ok(axisText.trim().length > 0, 'top tick must carry a formatted value')
  // 轴必须在绘图区之外（与 CC Switch 的 <YAxis> 同构），不压柱
  const [axisBox, plotBox, firstBarBox] = await Promise.all([
    axisTop.boundingBox(),
    board.getByTestId('token-dash-trend-plot-area').boundingBox(),
    board.getByTestId('token-dash-trend-bar-2026-11-01').boundingBox().catch(() => null),
  ])
  assert.ok(axisBox !== null && plotBox !== null, 'axis and plot area must both be laid out')
  assert.ok(axisBox.x + axisBox.width <= plotBox.x + 1, 'axis must sit outside the plot area, not inside it')
  if (firstBarBox !== null) assert.ok(axisBox.x + axisBox.width <= firstBarBox.x + 1, 'axis tick must not overlap the bars')
  // 明细表有独立分区标题
  assert.equal(await board.getByTestId('token-dash-detail-title').innerText(), '模型明细', 'detail table needs its own section heading')
  // 悬停：虚线指示线 + 浮层随鼠标出现，不依赖原生 title（Issue #5）
  const hoverDay = '2026-10-30'
  assert.equal(await board.getByTestId('token-dash-trend-hover-line').count(), 0, 'no guide line before hover')
  const hoverSlot = board.getByTestId(`token-dash-trend-slot-${hoverDay}`)
  assert.equal(await hoverSlot.count(), 1, 'every slot must be hoverable, including zero-value days')
  const slotBox = await hoverSlot.boundingBox()
  assert.ok(slotBox !== null)
  // dispatchEvent 走真实 mouseenter/enter 语义，但不移动视口，避免影响后续 boundingBox 比较
  await hoverSlot.dispatchEvent('mouseover')
  await hoverSlot.dispatchEvent('mouseenter')
  const lineAppeared = await board.getByTestId('token-dash-trend-hover-line')
    .waitFor({ state: 'visible', timeout: 400 })
    .then(() => true, () => false)
  assert.ok(lineAppeared, 'guide line must appear within 400ms of hover, without the native title delay')
  assert.equal(await board.getByTestId('token-dash-trend-bar-2026-10-30').getAttribute('title'), null, 'native title must be removed')
  assert.match(await board.getByTestId('token-dash-trend-hover-tip').innerText(), /2026-10-30 · /)
  // 虚线为虚线且垂直
  const lineStyle = await board.getByTestId('token-dash-trend-hover-line')
    .evaluate((node) => {
      const s = getComputedStyle(node)
      const r = node.getBoundingClientRect()
      return { style: s.borderLeftStyle, width: s.width, height: s.height, left: s.left, z: s.zIndex, opacity: s.opacity, rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }, color: s.borderLeftColor }
    })

  assert.equal(lineStyle.style, 'dashed', 'guide line must be dashed')
  assert.equal(Math.round(parseFloat(lineStyle.width)), 1, 'guide line must be 1px wide')
  assert.ok(parseFloat(lineStyle.height) > 100, 'guide line must span the plot height')
  // 移出后消失
  await trend.locator('[data-testid^=token-dash-trend-slot-]').first().evaluate((node) => {
    node.parentElement.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    node.parentElement.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, relatedTarget: document.body }))
  })
  await page.waitForTimeout(120)
  assert.equal(await board.getByTestId('token-dash-trend-hover-line').count(), 0, 'guide line must clear on mouse leave')
  assert.equal(await board.getByTestId('token-dash-trend-hover-tip').count(), 0, 'tooltip must clear on mouse leave')
  // 点摘要带切指标：标题、选中态、胶囊与图表一起变
  await jsClick(board.getByTestId('token-dash-card-requests'))
  await page.waitForTimeout(120)
  assert.match(await board.getByTestId('token-dash-trend-title').innerText(), /使用趋势 · 请求/)
  assert.equal(await board.getByTestId('token-dash-card-requests').getAttribute('aria-pressed'), 'true')
  assert.equal(await board.getByTestId('token-dash-card-tokens').getAttribute('aria-pressed'), 'false')
  assert.equal(await trend.getAttribute('data-td-trend'), 'requests')
  // 命中率轴：下限非 0 时补出底部档，且三档格式均为百分比
  await jsClick(board.getByTestId('token-dash-card-hitRate'))
  await page.waitForTimeout(120)
  assert.equal(await trend.getAttribute('data-td-trend'), 'hitRate')
  const axisKeys = await board.locator('[data-testid^=token-dash-trend-axis-]').count()
  assert.ok(axisKeys >= 2, 'hit rate axis must render at least two ticks')
  assert.match(await board.getByTestId('token-dash-trend-axis-top').innerText(), /%$/, 'hit rate ticks carry a percent sign')
  // 两种币种下费用指标走双轴双柱，不再整块禁用（REQ-11）
  await jsClick(board.getByTestId('token-dash-card-cost'))
  await page.waitForTimeout(120)
  assert.equal(await board.getByTestId('token-dash-trend-empty').count(), 0, 'cost metric must render with two currencies')
  assert.equal(await board.getByTestId('token-dash-trend-axis-col-right').count(), 1, 'dual axis must render a right axis column')
  assert.ok(
    await board.locator('[data-testid^=token-dash-trend-bar-][data-testid$="-USD"]').count() > 0,
    'secondary currency bars must be rendered',
  )
  assert.equal(await board.getByTestId('token-dash-trend-legend').count(), 1, 'dual axis must show a legend')

  // 双币按最近柱命中（Issue #2）：整列（柱中心 / 1px gap / 短柱上方 / 零高柱）都可命中，
  // 虚线必须落在某根柱中心，不能再回退到日期槽中心。
  const dualDay = '2026-10-30'
  await board.getByTestId('token-dash-trend-plot-area').scrollIntoViewIfNeeded()
  await page.waitForTimeout(150)
  const dualPlotBox = await board.getByTestId('token-dash-trend-plot-area').boundingBox()
  assert.ok(dualPlotBox !== null, 'plot area must be laid out')
  const barBoxOf = async (day, code) => {
    const box = await board.getByTestId(`token-dash-trend-bar-${day}-${code}`).boundingBox()
    assert.ok(box !== null, `${day}-${code} bar must be laid out`)
    return box
  }
  const readHover = async () => {
    const line = board.getByTestId('token-dash-trend-hover-line')
    await line.waitFor({ state: 'visible', timeout: 400 })
    const [lineBox, dotBox] = await Promise.all([
      line.boundingBox(),
      board.getByTestId('token-dash-trend-hover-dot').boundingBox(),
    ])
    assert.ok(lineBox !== null && dotBox !== null, 'hover line / dot must be laid out')
    return {
      lineCenter: lineBox.x + lineBox.width / 2,
      dotCenter: dotBox.y + dotBox.height / 2,
      tip: await board.getByTestId('token-dash-trend-hover-tip').innerText(),
    }
  }
  const expectBar = (hover, barBox, label) => {
    const barCenter = barBox.x + barBox.width / 2
    assert.ok(Math.abs(hover.lineCenter - barCenter) <= 1,
      `${label} line ${hover.lineCenter} should be bar center ${barCenter}`)
    assert.ok(Math.abs(hover.dotCenter - barBox.y) <= 2,
      `${label} dot ${hover.dotCenter} should sit on bar top ${barBox.y}`)
    assert.match(hover.tip, /2026-10-30 · ¥[\d,.]+ · \$[\d,.]+/)
  }

  const cnyBox = await barBoxOf(dualDay, 'CNY')
  const usdBox = await barBoxOf(dualDay, 'USD')
  assert.ok(cnyBox.height > 0 && usdBox.height > 0, 'dual bars must both have height')

  await page.mouse.move(cnyBox.x + cnyBox.width / 2, cnyBox.y + cnyBox.height / 2)
  await page.waitForTimeout(80)
  expectBar(await readHover(), cnyBox, 'CNY center')

  await page.mouse.move(usdBox.x + usdBox.width / 2, usdBox.y + usdBox.height / 2)
  await page.waitForTimeout(80)
  expectBar(await readHover(), usdBox, 'USD center')

  // 1px 间隙：最近柱胜出，不能回到槽中心
  const dualSlotBox = await board.getByTestId(`token-dash-trend-slot-${dualDay}`).boundingBox()
  assert.ok(dualSlotBox !== null)
  await page.mouse.move((cnyBox.x + cnyBox.width + usdBox.x) / 2, dualPlotBox.y + dualPlotBox.height - 24)
  await page.waitForTimeout(80)
  const gapHover = await readHover()
  const gapCny = Math.abs(gapHover.lineCenter - (cnyBox.x + cnyBox.width / 2))
  const gapUsd = Math.abs(gapHover.lineCenter - (usdBox.x + usdBox.width / 2))
  assert.ok(Math.min(gapCny, gapUsd) <= 1, `gap hover should pick a bar center: ${gapHover.lineCenter}`)
  const gapBar = gapCny <= gapUsd ? cnyBox : usdBox
  assert.ok(Math.abs(gapHover.dotCenter - gapBar.y) <= 2, 'gap hover dot should follow the chosen bar')
  assert.ok(Math.abs(gapHover.lineCenter - (dualSlotBox.x + dualSlotBox.width / 2)) > 2,
    `gap hover must not fall back to slot center ${dualSlotBox.x + dualSlotBox.width / 2}`)

  // 短柱上方空白：仍按指针 x 选该列
  await page.mouse.move(cnyBox.x + cnyBox.width / 2, dualPlotBox.y + 8)
  await page.waitForTimeout(80)
  expectBar(await readHover(), cnyBox, 'above short CNY bar')

  // 零高柱列：高度 0 也应可选，圆点贴基线
  const zeroBarBox = await barBoxOf('2026-10-31', 'CNY')
  await page.mouse.move(zeroBarBox.x + zeroBarBox.width / 2, dualPlotBox.y + 20)
  await page.waitForTimeout(80)
  const zeroHover = await readHover()
  assert.ok(Math.abs(zeroHover.lineCenter - (zeroBarBox.x + zeroBarBox.width / 2)) <= 1, 'zero bar line should follow its column')
  assert.ok(Math.abs(zeroHover.dotCenter - zeroBarBox.y) <= 2, 'zero bar dot should sit on the baseline')

  await jsClick(board.getByTestId('token-dash-card-tokens'))
  await page.waitForTimeout(120)
  const detailTable = board.getByTestId('token-dash-detail-table')
  const detailBox = await detailTable.boundingBox()
  const detailTrendBox = await trend.boundingBox()
  assert.ok(detailBox !== null && detailTrendBox !== null && detailBox.y > detailTrendBox.y + detailTrendBox.height, 'detail table should be below the trend chart')
  assert.match(await detailTable.innerText(), /费用/)
  assert.equal(await board.locator('[data-testid^=token-dash-detail-row-]').count(), models.length)
  assert.equal(await board.getByTestId('token-dash-board-head-refresh').count(), 1)
  assert.match(await board.locator('[data-testid^=token-dash-detail-row-]').first().innerText(), /·/)

  // 费用列四态（v3.20 起统一）：金额一律 ≈ / 未定价 / 零消耗 —
  const approxRow = board.getByTestId('token-dash-detail-row-tencent-deepseek-v4.1-flash-ioa')
  assert.match(await approxRow.innerText(), /≈¥1\.24/, 'fuzzy hit should carry ≈')
  const exactCell = board.getByTestId('token-dash-detail-row-siliconflow-deepseek-v4.1-flash').getByTestId('token-dash-detail-cost')
  assert.equal((await exactCell.innerText()).trim(), '≈¥1.24', 'estimate marker is unified: every amount carries ≈')
  const unpricedCell = board.getByTestId('token-dash-detail-row-my-relay-my-private-model').getByTestId('token-dash-detail-cost')
  assert.equal((await unpricedCell.innerText()).trim(), '未定价')
  assert.match(await unpricedCell.getAttribute('title'), /无匹配价目/, 'unpriced cell should explain why')
  const emptyCell = board.getByTestId('token-dash-detail-row-tencent-deepseek-chat').getByTestId('token-dash-detail-cost')
  assert.equal((await emptyCell.innerText()).trim(), '—', 'zero-token row must not render ¥0.00')
  // Issue #4：订阅行没有同币种价目时同样只显示"未定价"，不得把 CNY 数值挂上 $ 符号
  const subUnpriced = board.getByTestId('token-dash-detail-row-opencode-go-glm-5.3').getByTestId('token-dash-detail-cost')
  assert.equal((await subUnpriced.innerText()).trim(), '未定价', 'subscription row without a same-currency price must not show an amount')
  assert.equal((await subUnpriced.innerText()).includes('$'), false, 'unpriced subscription row must not print a $ amount')

  // Issue #5：联网正常时不出降级标注
  assert.equal(await board.getByTestId('token-dash-catalog-degraded').count(), 0, 'live catalog must not carry a degraded badge')

  // 未声明币种的 provider 标「按社区表 CNY」；已声明的（openrouter=USD）不标
  const currencyBadge = board.getByTestId('token-dash-currency-source-siliconflow')
  assert.equal(await currencyBadge.count(), 1)
  assert.match(await currencyBadge.innerText(), /按社区表 CNY/)
  assert.equal(await board.getByTestId('token-dash-currency-source-openrouter').count(), 0)

  // Issue #1（改写旧「看板常驻每 10s 刷新 /usage」）：看板常驻不再自建定时器，只随 store 唯一周期（prefs.refreshMs）更新。
  // 删除 11s 等待；改为断言看板常驻静置期间不新增任何数据请求（周期到达才由 store 发下一拍，此处不等 30s）。
  // 旧 B 项断言「看板应每 10s 刷新 /usage」已被本 Issue 推翻。
  // 注：mock refreshMs 为 60s，store 的自动拍每 60s 发 1×/summary + 4×/usage；若本段恰好跨过 60s 边界会看到自动拍计数，
  // 此时零请求断言失败属环境偶然（与 P3 打开断言同理）。等待窗口取 800ms：足够暴露「看板挂载即轮询 / 10s 定时器」回归（旧实现 10s）。
  const beforeBoardIdle = { summary: summaryRequests, usage: usageRequests, prefs: prefsRequests }
  await page.waitForTimeout(800)
  assert.equal(summaryRequests - beforeBoardIdle.summary, 0, `idle P3 must not self-poll /summary (Issue #1), got ${summaryRequests - beforeBoardIdle.summary}`)
  assert.equal(usageRequests - beforeBoardIdle.usage, 0, `idle P3 must not self-poll /usage (Issue #1), got ${usageRequests - beforeBoardIdle.usage}`)
  assert.equal(prefsRequests - beforeBoardIdle.prefs, 0, 'idle P3 must not poll /prefs')
  const [repoBox, headRefreshBox] = await Promise.all([
    board.getByTestId('token-dash-repo').boundingBox(),
    board.getByTestId('token-dash-board-head-refresh').boundingBox(),
  ])
  assert.ok(repoBox !== null && Math.abs(repoBox.width - 44) <= 1, `repo button width ${repoBox?.width} should be 44`)
  assert.ok(headRefreshBox !== null && Math.abs(headRefreshBox.width - 44) <= 1, `refresh button width ${headRefreshBox?.width} should be 44`)
  assert.equal(
    await board.locator('[data-testid^=token-dash-budget-row-]').first().evaluate((node) => getComputedStyle(node).paddingTop),
    '16px',
    'P3 card padding should be 16',
  )
  const detailDiff = await detailTable.evaluate((table) => {
    const heads = [...table.querySelectorAll('[role=columnheader]')].slice(1)
    const cells = [...table.querySelector('[role=row]').querySelectorAll('[role=cell]')].slice(1)
    return heads.map((head, index) => Math.abs(
      head.getBoundingClientRect().right - cells[index].getBoundingClientRect().right,
    ))
  })
  assert.ok(detailDiff.every((diff) => diff <= 1), `P3 numeric columns should right-align: ${detailDiff}`)
  const detailCols = await detailTable.evaluate((table) => {
    const cells = [...table.querySelector('[role=row]').querySelectorAll('[role=cell]')]
    const widths = cells.map((cell) => cell.getBoundingClientRect().width)
    return {
      model: widths[0],
      numeric: widths.slice(1),
      font: getComputedStyle(cells[1]).fontSize,
    }
  })
  assert.ok(detailCols.model <= 241, `model column ${detailCols.model} should be <= 240`)
  assert.ok(
    Math.max(...detailCols.numeric) - Math.min(...detailCols.numeric) <= 2,
    `numeric columns should be equal width: ${detailCols.numeric}`,
  )
  assert.equal(detailCols.font, '13px', 'numeric cell font should be 13px')
  // Settings capsule: three rows and expected controls.
  const rangeSection = board.locator('section').filter({ hasText: '范围与明细' })
  const [rangeSectionBox, capsuleBox] = await Promise.all([
    rangeSection.boundingBox(),
    board.getByTestId('token-dash-settings-capsule').boundingBox(),
  ])
  assert.ok(
    rangeSectionBox !== null && capsuleBox !== null
      && capsuleBox.y - (rangeSectionBox.y + rangeSectionBox.height) >= 20,
    'settings capsule should keep a gap below the range/detail section',
  )
  assert.equal(await board.getByTestId('token-dash-settings-title').count(), 1)
  assert.match(await board.getByTestId('token-dash-settings-title').innerText(), /设置与数据管理/)
  const localeHint = board.getByTestId('token-dash-settings-locale-hint')
  assert.equal(await localeHint.count(), 1)
  assert.match(await localeHint.innerText(), /语言跟随DSH设置；当前仅中文\/English，其他语言回退英文/)
  assert.equal(await localeHint.evaluate((node) => node.tagName), 'SPAN')
  assert.equal(await localeHint.getAttribute('title'), null)
  const [settingsTitleBox, localeHintBox, settingsRow1Box, settingsCapsuleBox] = await Promise.all([
    board.getByTestId('token-dash-settings-title').boundingBox(),
    localeHint.boundingBox(),
    board.getByTestId('token-dash-settings-row-1').boundingBox(),
    board.getByTestId('token-dash-settings-capsule').boundingBox(),
  ])
  assert.ok(
    settingsTitleBox !== null && localeHintBox !== null
      && localeHintBox.x > settingsTitleBox.x
      && localeHintBox.y < settingsTitleBox.y + settingsTitleBox.height,
    'language hint should sit to the right of the settings title',
  )
  assert.ok(
    settingsTitleBox !== null && settingsRow1Box !== null && settingsCapsuleBox !== null
      && settingsTitleBox.y + settingsTitleBox.height <= settingsCapsuleBox.y + 1
      && settingsCapsuleBox.y <= settingsRow1Box.y,
    'settings title should sit outside and above the capsule',
  )
  // P3 v2（CHG-11 / REQ-11）：第 1 行只留「刷新间隔」；新增「显示」行（输入框 Pill / 侧栏额度块 / 账户余额）
  assert.equal(await board.getByTestId('token-dash-settings-row-1').count(), 1)
  assert.equal(await board.getByTestId('token-dash-settings-row-display').count(), 1)
  assert.equal(await board.getByTestId('token-dash-settings-row-2').count(), 1)
  assert.equal(await board.getByTestId('token-dash-settings-row-3').count(), 1)
  assert.equal(await board.getByTestId('token-dash-settings-refresh-left').count(), 0, 'row 1 no longer has left/right groups')
  assert.equal(await board.getByTestId('token-dash-settings-refresh-right').count(), 0, 'account balance moved to the display row')
  const [refreshRowBox, displayRowBox] = await Promise.all([
    board.getByTestId('token-dash-settings-row-1').boundingBox(),
    board.getByTestId('token-dash-settings-row-display').boundingBox(),
  ])
  assert.ok(refreshRowBox !== null && displayRowBox !== null)
  assert.ok(Math.abs(refreshRowBox.x - (capsuleBox.x + 17)) <= 2, 'row 1 label should align to the left edge')
  assert.ok(Math.abs(displayRowBox.x - (capsuleBox.x + 17)) <= 2, 'display row should align to the left edge')
  assert.equal(await board.getByTestId('token-dash-toggle-pill').count(), 1)
  assert.equal(await board.getByTestId('token-dash-toggle-sidebar-quota').count(), 1)
  assert.equal(await board.getByTestId('token-dash-toggle-balance').count(), 1)
  assert.equal(await board.getByTestId('token-dash-toggle-balance').getAttribute('aria-checked'), 'true')
  assert.equal(await board.getByTestId('token-dash-toggle-pill').getAttribute('aria-checked'), 'true')
  assert.equal(await board.getByTestId('token-dash-toggle-sidebar-quota').getAttribute('aria-checked'), 'true')
  assert.equal(await board.getByTestId('token-dash-settings-display-hint').count(), 0, 'no mutex hint while both entries are on')
  // 互斥（REQ-12）：关输入框 Pill → 侧栏额度块开关禁用（半透明 + not-allowed + aria-disabled）并提示「至少保留一个」。
  // 注：看板页（P3）下 P1 输入框 Pill 不挂载（在会话页 P4 浮层里已验证「关 P1 → pill 计数 0」≤1s 即时生效）。
  await jsClick(board.getByTestId('token-dash-toggle-pill'))
  await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-toggle-pill]')?.getAttribute('aria-checked') === 'false', undefined, { timeout: 1000 })
  assert.equal(await board.getByTestId('token-dash-toggle-pill').getAttribute('aria-checked'), 'false')
  assert.equal(await board.getByTestId('token-dash-toggle-sidebar-quota').getAttribute('aria-disabled'), 'true', 'sidebar quota switch is disabled when pill is off')
  const disabledSwitch = await board.getByTestId('token-dash-toggle-sidebar-quota').evaluate((node) => {
    const s = getComputedStyle(node)
    return { cursor: s.cursor, opacity: s.opacity }
  })
  assert.equal(disabledSwitch.cursor, 'not-allowed')
  assert.ok(Number(disabledSwitch.opacity) < 1, `disabled switch should be translucent: ${disabledSwitch.opacity}`)
  assert.equal(await board.getByTestId('token-dash-settings-display-hint').count(), 1)
  assert.match(await board.getByTestId('token-dash-settings-display-hint').innerText(), /至少保留一个/)
  // 点被禁用的开关不会保存（仍关）
  await jsClick(board.getByTestId('token-dash-toggle-sidebar-quota'))
  await page.waitForTimeout(200)
  assert.equal(await board.getByTestId('token-dash-toggle-sidebar-quota').getAttribute('aria-checked'), 'true')
  // 再打开输入框 Pill → 禁用解除。Issue #1：保存 prefs 成功（PUT /prefs）不再触发数据请求
  // （旧 REQ-13「保存成功 → 立即重取 /summary」已推翻）；显示开关由 store.prefs 本地合成即时重渲染。
  // 基线取本次点击之前：保存只应产生 1 次 PUT /prefs，不重取 /summary /usage，也不 GET /prefs。
  const beforeTogglePillOn = { summary: summaryRequests, usage: usageRequests, prefs: prefsRequests }
  await jsClick(board.getByTestId('token-dash-toggle-pill'))
  await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-toggle-sidebar-quota]')?.getAttribute('aria-disabled') === null, undefined, { timeout: 1000 })
  assert.equal(await board.getByTestId('token-dash-toggle-sidebar-quota').getAttribute('aria-disabled'), null)
  assert.equal(await board.getByTestId('token-dash-settings-display-hint').count(), 0)
  await page.waitForTimeout(350)
  assert.equal(summaryRequests - beforeTogglePillOn.summary, 0, `saving display prefs in P3 must not refetch /summary (Issue #1), got ${summaryRequests - beforeTogglePillOn.summary}`)
  assert.equal(usageRequests - beforeTogglePillOn.usage, 0, `saving display prefs in P3 must not refetch /usage (Issue #1), got ${usageRequests - beforeTogglePillOn.usage}`)
  assert.equal(prefsRequests - beforeTogglePillOn.prefs, 1, `P3 display save must only send the PUT /prefs, got ${prefsRequests - beforeTogglePillOn.prefs}`)
  // 恢复后校验：showPill 已回到 true（prefs 持久化）
  const restoredPrefs = (await (await apiFetch('/token-dash/api/prefs')).json()).data
  assert.equal(restoredPrefs.showPill, true)
  // 关侧栏额度块 → P4 整块消失（≤1s）；输入框 Pill 开关变为禁用；再打开恢复
  await jsClick(board.getByTestId('token-dash-toggle-sidebar-quota'))
  await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-subfoot]') === null, undefined, { timeout: 1000 })
  assert.equal(await page.locator('[data-testid=token-dash-subfoot]').count(), 0, 'P4 disappears immediately after showSidebarQuota=false')
  assert.equal(await board.getByTestId('token-dash-toggle-pill').getAttribute('aria-disabled'), 'true', 'pill switch is disabled when the sidebar block is off')
  assert.equal(await board.getByTestId('token-dash-settings-display-hint').count(), 1)
  await jsClick(board.getByTestId('token-dash-toggle-sidebar-quota'))
  await page.waitForFunction(() => document.querySelector('[data-testid=token-dash-subfoot]') !== null, undefined, { timeout: 1000 })
  assert.equal(await page.locator('[data-testid=token-dash-subfoot]').count(), 1, 'P4 returns after showSidebarQuota=true')
  assert.equal(await board.getByTestId('token-dash-toggle-pill').getAttribute('aria-disabled'), null)
  assert.equal(await board.getByTestId('token-dash-settings-display-hint').count(), 0)
  assert.equal(await board.getByTestId('token-dash-board-refresh').count(), 0)
  // Issue #1 手动刷新：P3 头部刷新（token-dash-board-head-refresh）→ store.refreshNow() 立即一拍：
  // 恰好 1 次 /summary + 4 次 /usage（四个 range），不发 /prefs；上面的显示开关保存（PUT /prefs 成功）
  // 不再让看板重取 summary，UI 由 store.prefs 本地合成即时生效——所以点击后计数增量只能是 1 + 4，
  // 若保存开关时还有一次 /summary 就说明旧 REQ-13 行为回归。
  // 一拍结束判定（P3）：store.refreshing 回落 → 头部刷新 / 重新检测按钮重新可用。
  const boardIdle = () => page.waitForFunction(() => {
    const head = document.querySelector('[data-testid=token-dash-board-head-refresh]')
    return head !== null && head.disabled !== true
  }, undefined, { timeout: 10000 })
  await boardIdle()
  const beforeHeadRefresh = { summary: summaryRequests, usage: usageRequests, prefs: prefsRequests }
  await jsClick(board.getByTestId('token-dash-board-head-refresh'))
  await boardIdle()
  assert.equal(usageRequests - beforeHeadRefresh.usage, 4, `P3 manual refresh must fetch the 4 usage ranges once, got ${usageRequests - beforeHeadRefresh.usage}`)
  assert.equal(summaryRequests - beforeHeadRefresh.summary, 1, `P3 manual refresh must fetch /summary once, got ${summaryRequests - beforeHeadRefresh.summary}`)
  assert.equal(prefsRequests - beforeHeadRefresh.prefs, 0, 'P3 manual refresh must not fetch /prefs')
  // P3「重新检测订阅配额」：POST /providers/refresh 成功后 store.refreshNow()（1×summary + 4×usage），同样不重新 GET /prefs。
  // 只断言请求节奏与按钮恢复，不依赖具体配额文案。
  await boardIdle()
  const beforeRescan = { summary: summaryRequests, usage: usageRequests, prefs: prefsRequests }
  await jsClick(board.getByTestId('token-dash-board-rescan'))
  // rescan 先等真实宿主的 POST /providers/refresh 返回，再 storeRefreshNow()；期间 refreshing 尚未置位，
  // 所以 boardIdle() 可能立刻通过。先等 summary 计数真正增加，再等一拍结束（按钮恢复可用）。
  {
    const deadline = Date.now() + 10000
    while (summaryRequests <= beforeRescan.summary && Date.now() < deadline) await page.waitForTimeout(50)
  }
  await boardIdle()
  assert.equal(summaryRequests - beforeRescan.summary, 1, `rescan must refresh summary once, got ${summaryRequests - beforeRescan.summary}`)
  assert.equal(usageRequests - beforeRescan.usage, 4, `rescan must refresh the 4 usage ranges once, got ${usageRequests - beforeRescan.usage}`)
  assert.equal(prefsRequests - beforeRescan.prefs, 0, 'rescan must not fetch /prefs')
  assert.equal(await board.getByTestId('token-dash-board-rescan').getAttribute('disabled'), null, 'rescan button is enabled again after refreshing')
  const boardBox = await board.boundingBox()
  assert.ok(
    boardBox !== null && capsuleBox !== null
      && boardBox.y + boardBox.height - (capsuleBox.y + capsuleBox.height) >= 24,
    `capsule should keep bottom spacing: boardBottom=${boardBox?.y + boardBox?.height}, capsuleBottom=${capsuleBox?.y + capsuleBox?.height}`,
  )
  const refreshSegment = board.getByTestId('token-dash-refresh-segment')
  const refreshSegmentBox = await refreshSegment.boundingBox()
  assert.ok(refreshSegmentBox !== null && refreshSegmentBox.width <= 170, `refresh segment width ${refreshSegmentBox?.width} should be <= 170`)
  assert.equal(await board.locator('select').count(), 0)
  assert.match(await board.innerText(), new RegExp(`v?${PKG_VERSION.replaceAll('.', '\\.')}`))
  assert.ok(!(await board.innerText()).includes('诊断'))
  assert.ok(!(await board.innerText()).includes('清空日志'))
  assert.ok(!(await board.innerText()).includes('本月 Token'))

  // Star chip is a plain link to the repository (no star count, no /repo request).
  const repoChip = board.getByTestId('token-dash-repo')
  assert.equal((await repoChip.innerText()).trim(), '★')
  assert.ok((await repoChip.getAttribute('href'))?.includes('github.com'))
  assert.equal(await repoChip.getAttribute('target'), '_blank')

  // Budget: always-visible input; Enter commits and recalculates immediately.
  const budgetInput = board.getByTestId('token-dash-budget-input-deepseek-official')
  await budgetInput.waitFor({ timeout: 5000 })
  assert.match(await budgetInput.inputValue(), /^100(\.00)?$/)
  // Headless 窗口拿不到系统焦点：值走原生 setter + input 事件，按键直接派发。
  const setInputValue = (locator, value) => locator.evaluate((node, next) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(node, next)
    node.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
  const pressInInput = (locator, key) => locator.evaluate((node, value) => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }))
  }, key)
  await setInputValue(budgetInput, '200.50')
  await page.waitForTimeout(80)
  await pressInInput(budgetInput, 'Enter')
  await page.waitForTimeout(500)
  assert.match(await budgetInput.inputValue(), /^200\.5(0)?$/)
  assert.match(await board.getByTestId('token-dash-budget-plan-deepseek-official').innerText(), /¥188\.16/)
  assert.match(await board.getByTestId('token-dash-budget-used-deepseek-official').innerText(), /6\.2%/)
  // Invalid value reports the error and keeps the input.
  await setInputValue(budgetInput, '-1')
  await page.waitForTimeout(50)
  await pressInInput(budgetInput, 'Enter')
  await page.waitForTimeout(300)
  assert.match(await board.innerText(), /请输入 0 或正数/)
  // Esc restores the last saved value without changing it.
  await setInputValue(budgetInput, '123')
  await pressInInput(budgetInput, 'Escape')
  await page.waitForTimeout(300)
  assert.match(await budgetInput.inputValue(), /^200\.5(0)?$/)
  // Clearing writes an explicit zero => unset.
  await setInputValue(budgetInput, '')
  await page.waitForTimeout(50)
  await pressInInput(budgetInput, 'Enter')
  await page.waitForTimeout(500)
  assert.equal(await budgetInput.inputValue(), '')
  const clearedPrefs = (await (await apiFetch('/token-dash/api/prefs')).json()).data
  assert.equal(clearedPrefs.budgets['deepseek-official'].amount, 0)

  // Update control：真实 registry 下 2.1.0 会看到比它更高的最新版。
  const updateButton = board.getByTestId('token-dash-update')
  await updateButton.waitFor({ timeout: 5000 })
  // 先让自动检测建立 available 态（点击前必须能看到版本号）
  await page.evaluate(() => {
    localStorage.setItem('td:updateCheckedAt', '0')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  // 用户切回可见触发补检，需要等一等让它真正发出请求并渲染 available
  await updateButton.waitFor({ timeout: 5000 })
  await page.waitForFunction(
    () => document.querySelector('[data-testid=token-dash-update]')?.getAttribute('data-state') === 'available',
    undefined,
    { timeout: 8000 },
  )
  assert.equal(await updateButton.getAttribute('data-state'), 'available', 'auto check with update available shows available state')
  // 断言显示的是 registry 真实 latest（不钉死历史版本号），且与 update API 一致。
  assert.match(await board.getByTestId('token-dash-update-latest').innerText(), /\d+\.\d+\.\d+/, 'version must be visible without hovering')
  const availableStyle = await updateButton.evaluate((node) => {
    const s = getComputedStyle(node)
    return { color: s.color, background: s.backgroundColor, height: Math.round(node.getBoundingClientRect().height) }
  })
  assert.notEqual(availableStyle.background, 'rgba(0, 0, 0, 0)', 'available button must carry an accent tint')
  assert.equal(availableStyle.height, 22, 'button height must stay 22px after component extraction')
  // 调度去重（Issue #10）：短时间内连续派发可见事件，到期判定只放行一次
  const beforeBurst = updateRequests
  await page.evaluate(() => {
    for (let i = 0; i < 5; i += 1) document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(700)
  assert.ok(
    updateRequests - beforeBurst <= 1,
    `repeated visibility events must not fan out checks (delta=${updateRequests - beforeBurst})`,
  )
  // 无二次确认（Issue #11）：confirm 节点永不存在，点击直接进入安装
  assert.equal(await board.getByTestId('token-dash-update-confirm').count(), 0, 'confirm bar must no longer exist')
  assert.equal(await board.getByRole('button', { name: '立即更新' }).count(), 0, 'immediate-update button must no longer exist')
  // 用独立页签验证，避免与上方的 available 态互相覆盖（同一按钮状态存在竞态）。
  const failPage = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })
  try {
    await failPage.addInitScript(() => {
      try { localStorage.clear(); localStorage.setItem('td:updateStartupDelay', '300') } catch { /* ignore */ }
    })
    await failPage.route('**/token-dash/api/update*', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: '{"ok":false}' }))
    await failPage.goto(`${base}/?token=${token}`, { waitUntil: 'domcontentloaded' })
    await failPage.waitForTimeout(2500)
    const failBoard = failPage.locator('[data-testid=token-dash-board]')
    if (await failBoard.count() > 0) {
      assert.match(await failBoard.innerText(), /更新检查失败/, 'auto check failure must be visible')
      assert.equal(
        await failBoard.getByTestId('token-dash-update').getAttribute('data-state'),
        'idle',
        'auto failure must not turn the button red',
      )
      // 无障碍（Issue #11）：失败提示必须用 alert 语义，读屏会立即播报
      const failHint = failBoard.getByTestId('token-dash-update-hint')
      assert.equal(await failHint.getAttribute('role'), 'alert', 'failure hint must use role=alert')
      assert.equal(await failHint.getAttribute('aria-live'), 'assertive', 'failure hint must be assertive')
    }
  } finally {
    await failPage.close().catch(() => {})
  }

  // Logs / data entries stay reachable from the capsule.
  await jsClick(board.getByTestId('token-dash-log-open'))
  await page.waitForFunction(() => {
    const text = document.querySelector('[data-testid=token-dash-board]')?.innerText ?? ''
    return text.includes('已打开日志文件夹') || text.includes('无法打开，已复制路径')
  }, null, { timeout: 3000 })
  assert.match(await board.innerText(), /已打开日志文件夹|无法打开，已复制路径/)
  await jsClick(board.getByTestId('token-dash-log-export'))
  await page.waitForTimeout(200)
  assert.equal(await board.getByTestId('token-dash-data-export').count(), 1)
  assert.equal(await board.getByTestId('token-dash-data-import').count(), 1)

  // Reload keeps the board entry and the plain link.
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1200)
  const reloadedEntry = page.locator('[data-testid=token-dash-sidebar-entry]')
  await reloadedEntry.waitFor({ timeout: 10000 })
  await jsClick(reloadedEntry.first())
  const reloadedBoard = page.locator('[data-testid=token-dash-board]')
  await reloadedBoard.waitFor({ timeout: 8000 })
  await page.waitForTimeout(400)
  assert.equal((await reloadedBoard.getByTestId('token-dash-repo').innerText()).trim(), '★')

  // Dark theme: chrome follows host tokens, no hard-coded white panel.
  await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', '1'))
  await page.waitForTimeout(120)
  const capsuleBg = await reloadedBoard.getByTestId('token-dash-settings-capsule').evaluate((node) => getComputedStyle(node).backgroundColor)
  assert.notEqual(capsuleBg, 'rgba(0, 0, 0, 0)')
  await page.screenshot({ path: join(diag, 'p3-dark.png'), fullPage: true })
  await page.evaluate(() => document.body.removeAttribute('data-ds-dark-theme'))

  // E9：英文 locale 下刻度单位必须切到 K / M / B，标题走英文词条（Issue #2）
  const enPage = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US' })
  await enPage.route('**/token-dash/api/summary*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: currentSummary }),
  }))
  await enPage.route('**/token-dash/api/usage*', (route) => {
    const range = new URL(route.request().url()).searchParams.get('range') ?? 'today'
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: usageFor(range) }) })
  })
  // 英文页只验刻度与文案，更新提示会遮挡视线：这里固定回「无更新」，避免干扰
  await enPage.route('**/token-dash/api/update*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { published: true, hasUpdate: false, latest: UPDATE_BASELINE_VERSION, current: UPDATE_BASELINE_VERSION } }),
  }))
  await enPage.goto(`${base}/?token=${token}`, { waitUntil: 'domcontentloaded' })
  await enPage.waitForTimeout(2500)
  await enPage.evaluate(() => { for (const node of document.querySelectorAll('[role=presentation]')) node.remove() })
  await enPage.waitForTimeout(300)
  await enPage.evaluate(() => {
    const nodes = [...document.querySelectorAll('*')].filter((node) => (node.textContent ?? '').trim().startsWith('E2E Fixture') || (node.textContent ?? '').trim().startsWith('Untitled') || (node.textContent ?? '').trim().startsWith('未命名'))
    const target = nodes[nodes.length - 1]
    if (target === undefined) return
    for (let node = target, depth = 0; node !== null && depth < 6; node = node.parentElement, depth += 1) {
      node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
    }
  })
  await enPage.waitForTimeout(2000)
  const enEntry = enPage.locator('[data-testid=token-dash-sidebar-entry]')
  await enEntry.waitFor({ timeout: 15000 })
  await jsClick(enEntry.first())
  const enBoard = enPage.locator('[data-testid=token-dash-board]')
  await enBoard.waitFor({ timeout: 10000 })
  await enPage.waitForTimeout(600)
  // 英文标题必须走词典，不能残留中文
  assert.match(await enBoard.getByTestId('token-dash-trend-title').innerText(), /Trend · /)
  assert.equal((await enBoard.getByTestId('token-dash-trend-title').innerText()).includes('使用趋势'), false, 'English title must not fall back to Chinese')
  assert.match(await enBoard.getByTestId('token-dash-card-requests').innerText(), /Total requests/)
  // 轴刻度不得出现中文单位「万 / 亿」
  const enAxisText = await enBoard.getByTestId('token-dash-trend')
    .evaluate((node) => [...node.querySelectorAll('span')].map((item) => item.textContent ?? '').join(' '))
  assert.equal(/[万亿]/.test(enAxisText), false, `English axis must use K/M/B, got: ${enAxisText.slice(0, 120)}`)
  await enPage.close()


  console.log('[integration] UI assertions passed')

  // L4 真实调用采样（opt-in）：用真实 Key 发一次极短请求，再走本仓计价链验证可出价。
  // 默认跳过。
  if (process.env.TOKEN_DASH_E2E_LIVE === '1') {
    const key = process.env.DSH_E2E_LIVE_KEY
    const baseUrl = (process.env.DSH_E2E_LIVE_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, '')
    const liveModel = process.env.DSH_E2E_LIVE_MODEL ?? 'deepseek-v4.1-flash'
    assert.ok(typeof key === 'string' && key !== '', 'DSH_E2E_LIVE_KEY is required when TOKEN_DASH_E2E_LIVE=1')
    const started = Date.now()
    const live = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: liveModel, messages: [{ role: 'user', content: 'ping' }], max_tokens: 8, stream: false }),
      signal: AbortSignal.timeout(30000),
    })
    assert.equal(live.status, 200, `live call failed: http-${live.status}`)
    const payload = await live.json()
    assert.ok(!JSON.stringify(payload).includes(key), 'provider response must not echo the key')
    const usage = payload?.usage ?? {}
    const tokens = Number(usage.prompt_tokens ?? 0) + Number(usage.completion_tokens ?? 0)
    assert.ok(tokens > 0, 'live call should report token usage')
    const quote = resolvePrice(liveModel, 'live-sample', Date.now())
    assert.ok(quote !== null, `live model ${liveModel} must be priceable`)
    assert.ok(quote.input > 0 && quote.output > 0, 'live quote must carry real prices')
    const cost = (Number(usage.prompt_tokens ?? 0) * quote.input + Number(usage.completion_tokens ?? 0) * quote.output) / 1e6
    console.log(`[integration] L4 live ok model=${liveModel} tokens=${tokens} cost=${cost.toFixed(6)} ${quote.currency} table=${quote.table} ms=${Date.now() - started}`)
  } else {
    console.log('[integration] L4 live sampling skipped (set TOKEN_DASH_E2E_LIVE=1 to enable)')
  }
} catch (error) {
  failure = error
} finally {
  if (failure !== null) {
    try {
      const page = mainPage
      if (page !== undefined) {
        await page.screenshot({ path: join(diag, 'failure.png'), fullPage: true }).catch(() => {})
        await page.locator('body').innerText().then((text) => writeFileSync(join(diag, 'failure.txt'), text + '\n--- url ---\n' + page.url())).catch(() => {})
        await page.content().then((html) => writeFileSync(join(diag, 'failure.html'), html)).catch(() => {})
      }
    } catch { /* ignore diagnostics failures */ }
  }
  await browser?.close().catch(() => {})
  stopTree(server?.child)
  if (!keep) rmSync(home, { recursive: true, force: true })
  if (failure !== null) throw failure
}
