import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')

/** client.js 是宿主加载的 bundle，内部函数不导出；按源码切片重建纯函数（同 client-subfoot.test.mjs 的做法）。 */
function loadPure(name, deps = {}) {
  const start = source.indexOf(`function ${name}(`)
  assert.notEqual(start, -1, `${name} must exist in client.js`)
  const end = source.indexOf('\n    }', start)
  const body = source.slice(start, end + 6)
  const names = Object.keys(deps)
  const factory = new Function(...names, `${body}\nreturn ${name}`)
  return factory(...names.map((key) => deps[key]))
}

const blockOf = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start !== -1 && end > start, `${startMarker} block must exist`)
  return source.slice(start, end)
}

/** store 段：从 vmStore 横幅注释到 ProgressRing 之前（仅源码切片，不是可独立执行的模块）。 */
const storeBlock = () => blockOf('// ───────────────────────── vmStore', 'function ProgressRing(')

const quirk = { DEFAULT_REFRESH_MS: 60_000 }
const storeRecordResult = loadPure('storeRecordResult')
const storeNextDelay = loadPure('storeNextDelay', { DEFAULT_REFRESH_MS: quirk.DEFAULT_REFRESH_MS })
const quotaModeOf = (value) => (['all', 'subscription', 'api'].includes(value) ? value : 'all')
const mergeBudgets = loadPure('mergeBudgets')
const composeSummary = loadPure('composeSummary', { mergeBudgets, quotaModeOf })
const storeFailed = (failures, key) => (failures?.[key] ?? 0) >= 3

test('失败计数（按源）：第 2 次仍保留旧数据、无错误；第 3 次才报「数据获取失败」；成功一次清零（Issue #1）', () => {
  let failures = { summary: 0 }
  // 1 次失败：保留旧快照，不显示错误
  failures = storeRecordResult(failures, 'summary', false)
  assert.equal(failures.summary, 1)
  assert.equal(storeFailed(failures, 'summary'), false)
  // 2 次失败：仍保留、无错误提示
  failures = storeRecordResult(failures, 'summary', false)
  assert.equal(failures.summary, 2)
  assert.equal(storeFailed(failures, 'summary'), false, '2 failures still keep the previous snapshot without an error')
  // 第 3 次：该源达到阈值 → 对应数据区显示「数据获取失败」+ 重试
  failures = storeRecordResult(failures, 'summary', false)
  assert.equal(failures.summary, 3)
  assert.equal(storeFailed(failures, 'summary'), true, '3 consecutive failures surface 数据获取失败')
  // 成功一次：清零并恢复
  failures = storeRecordResult(failures, 'summary', true)
  assert.equal(failures.summary, 0)
  assert.equal(storeFailed(failures, 'summary'), false)
})

test('失败计数按源隔离：usage:<range> 与 summary 互不影响，每拍每源最多 +1', () => {
  let failures = { summary: 0 }
  for (const range of ['today', '7d', '30d', 'all']) failures = storeRecordResult(failures, `usage:${range}`, false)
  assert.equal(failures.summary, 0, 'summary is untouched by usage failures')
  assert.deepEqual(Object.fromEntries(['today', '7d', '30d', 'all'].map((r) => [r, failures[`usage:${r}`]])), { today: 1, '7d': 1, '30d': 1, all: 1 })
  // 只让 7d 连续失败 3 次：其它 range 不受影响
  failures = storeRecordResult(failures, 'usage:7d', false)
  failures = storeRecordResult(failures, 'usage:7d', false)
  assert.equal(storeFailed(failures, 'usage:7d'), true)
  assert.equal(storeFailed(failures, 'usage:today'), false, 'today keeps its own counter')
  // 7d 成功一次：清零，其它 range 仍保留自己的计数
  const cleared = storeRecordResult(failures, 'usage:7d', true)
  assert.equal(cleared['usage:7d'], 0)
  assert.equal(cleared['usage:today'], 1)
  // 旧计数对象不被改写（纯函数，可直接作为新快照广播）
  assert.equal(failures['usage:7d'], 3)
})

test('链式定时：下一拍延迟 = refreshMs − 已耗时（不小于 0），缺省周期 60s', () => {
  assert.equal(storeNextDelay(30_000, 0), 30_000)
  assert.equal(storeNextDelay(60_000, 12_000), 48_000, 'a 12s request leaves 48s of a 1min period')
  assert.equal(storeNextDelay(300_000, 300_000), 0, 'an overrun request schedules the next tick immediately, no negative delay')
  assert.equal(storeNextDelay(30_000, 45_000), 0, 'elapsed beyond the period clamps to 0')
  assert.equal(storeNextDelay(undefined, 5_000), 55_000, 'missing refreshMs falls back to the 60s default')
  assert.equal(storeNextDelay(0, 1_000), 59_000)
})

test('store 唯一 timer 跟随 prefs.refreshMs，入口不各自建轮询（Issue #1）', () => {
  // 唯一建立 setTimeout 的是 store 的 scheduleNextTick（tick.then 排下一拍）
  const store = storeBlock()
  assert.ok(store.includes('storeState.timer = setTimeout('), 'chain timer lives in scheduleNextTick')
  // 唯一的 setInterval 是「更新检测」的 4h 调度（位于 update:startup 段），不属于数据轮询；vmStore 用链式 setTimeout
  // 唯一的 setInterval 在 update:startup 回调里（更新检测的 4h 调度），位于包含 setInterval 的截断之后
  const updateStart = source.indexOf("ctx.effect?.(() => {")
  const beforeUpdate = source.slice(0, updateStart)
  assert.ok(!beforeUpdate.includes('setInterval('), 'no data polling setInterval before the update schedule')
  const afterUpdate = source.slice(updateStart)
  assert.ok(afterUpdate.includes('setInterval('), 'update schedule still uses setInterval')
  assert.ok((source.match(/setInterval\(/g) ?? []).length === 1, 'setInterval exists only once (update schedule)')
  assert.ok(!store.includes('setInterval('), 'vmStore uses chained setTimeout, not setInterval')
  assert.ok(!source.includes('usePolling('), 'usePolling is removed')
  // 每拍：先 GET /summary?active=，成功后再并发 4 个 /usage?range=；失败保留旧快照
  assert.ok(store.includes('storeGet(summaryPath(activeProviderRef.current))'))
  assert.ok(store.includes("const STORE_USAGE_RANGES = ['today', '7d', '30d', 'all']"))
  assert.ok(store.includes('Promise.all(STORE_USAGE_RANGES.map('))
  // 失败不覆盖快照：只有成功才写 summary / usage
  assert.ok(store.includes("if (result.ok) storeState.usage[result.range] = result.data"))
  // providersDegraded 按失败处理、不覆盖上次快照
  assert.ok(store.includes("data?.providersDegraded === true"))
  // 重叠保护：inFlight 复用，不做重叠刷新
  assert.ok(store.includes('if (storeState.inFlight !== null) return storeState.inFlight'))
  // 请求超时 20s（store 内部），其余 getJson 保持 10s
  assert.ok(store.includes('const STORE_TIMEOUT_MS = 20_000'))
  assert.ok(source.includes('AbortSignal.timeout(10_000)'))
  // 页面隐藏停表；恢复可见仅在距上次自动拍结束满一个周期时补一拍
  assert.ok(store.includes("if (typeof document !== 'undefined' && document.hidden) return"))
  assert.ok(store.includes('const due = since === 0 || Date.now() - since >= storePeriod()'))
  assert.ok(store.includes("document.addEventListener('visibilitychange', onStoreVisibility)"))
})

test('入口零数据请求：P1 / P2 / P3 / P4 都只订阅 store，不再自取 /summary 或 /usage（Issue #1）', () => {
  const pill = blockOf('function Pill(props)', '/**\n     * P2 标题栏：仅刷新与关闭。')
  const panel = blockOf('function Panel(', '/** 重置时间标准块')
  const footer = blockOf('function SubscriptionFooter(', 'function LocaleRoot(')
  const board = blockOf('function BoardPage(', 'return {\n      name: PKG,')
  for (const [name, block] of [['Pill', pill], ['Panel', panel], ['SubscriptionFooter', footer], ['BoardPage', board]]) {
    assert.ok(block.includes('useVmStore()'), `${name} subscribes to vmStore`)
    assert.ok(!block.includes('/summary'), `${name} must not request /summary`)
    assert.ok(!block.includes('/usage'), `${name} must not request /usage on its own (range switch reads store.usage)`)
    assert.ok(!block.includes('usePolling('), `${name} must not own a polling timer`)
    assert.ok(!block.includes("getJson('/prefs')"), `${name} must not fetch prefs`)
  }
  // P2 切 range 只读 store.usage[range]；P3 同上
  assert.ok(panel.includes('const usage = store.usage[range] ?? null'))
  assert.ok(board.includes('const usage = store.usage[range] ?? null'))
  // 手动刷新 / 重试 → store.refreshNow()；P3 重新检测订阅配额 POST 成功后 store.refreshNow()
  assert.ok(pill.includes('const refreshNow = useCallback(() => { void storeRefreshNow() }, [])'))
  assert.ok(board.includes('await storeRefreshNow()'))
  assert.ok(board.includes('`${API}/providers/refresh`'))
  // P3 重新检测订阅配额：POST 成功后才 store.refreshNow()
  assert.ok(/providers\/refresh[\s\S]*await storeRefreshNow\(\)/.test(board))
  // 启动：apply 调 store.start()（立即一拍 + 起计时）；putPrefs 成功后 storeApplyPrefs（prefs 即时合成，不发数据请求）
  const applyBlock = blockOf('apply(ctx) {', 'slots.inject(')
  assert.ok(applyBlock.includes('storeStart()'))
  const putPrefs = blockOf('async function putPrefs(', 'async function postJson(')
  assert.ok(putPrefs.includes('storeApplyPrefs(body.data)'))
  assert.ok(!putPrefs.includes('emitPrefs'))
})

test('prefs 即时合成：putPrefs 成功后用 prefs 覆盖显示字段并按 budgets 重算 budget（VM 回显兜底）', () => {
  const summary = {
    providers: [
      { id: 'deepseek-official', kind: 'api', currency: 'CNY', usage: { monthCost: 12.34 }, budget: { amount: 100, used: 12.34, percent: 0.1234, state: 'ok' } },
      { id: 'zhipu', kind: 'subscription', currency: 'CNY' },
    ],
    showPill: true, showBalance: true, showSidebarQuota: true, sidebarQuotaMode: 'all',
  }
  // 切换开关：showPill / showBalance / showSidebarQuota / sidebarQuotaMode 立即取 prefs 值
  const off = composeSummary(summary, { showPill: false, showBalance: false, showSidebarQuota: false, sidebarQuotaMode: 'api' })
  assert.equal(off.showPill, false)
  assert.equal(off.showBalance, false)
  assert.equal(off.showSidebarQuota, false)
  assert.equal(off.sidebarQuotaMode, 'api')
  // 预算保存：按 budgets 重算 provider.budget（不改动其它 provider / 原快照）
  const budgeted = composeSummary(summary, { showPill: true, showBalance: true, showSidebarQuota: true, sidebarQuotaMode: 'all', budgets: { 'deepseek-official': { amount: 200.5, currency: 'CNY' } } })
  const ds = budgeted.providers.find((p) => p.id === 'deepseek-official')
  assert.equal(ds.budget.amount, 200.5)
  assert.equal(ds.budget.used, 12.34)
  assert.equal(ds.budget.remaining, 188.16)
  assert.equal(ds.budget.state, 'ok')
  assert.deepEqual(budgeted.providers.find((p) => p.id === 'zhipu'), summary.providers[1], 'other providers pass through untouched')
  assert.equal(summary.providers[0].budget.amount, 100, 'input snapshot is not mutated')
  // 清空预算 → unset
  const cleared = composeSummary(summary, { budgets: { 'deepseek-official': { amount: 0, currency: 'CNY' } } })
  assert.equal(cleared.providers[0].budget.state, 'unset')
  // 缺 prefs 时 VM 回显兜底；summary 为空时返回 null（首次加载态）
  assert.deepEqual(composeSummary(summary, null), mergeBudgets(summary, null))
  assert.equal(composeSummary(null, { showPill: false }), null)
  // 源码接线：store 广播前用 composeSummary 生成视图；storeApplyPrefs 先合并预算再广播；旧的 emitPrefs / subscribePrefs 已移除
  const store = storeBlock()
  assert.ok(store.includes('summary: composeSummary(storeState.summary, storeState.prefs)'))
  assert.ok(store.includes('storeState.summary = storeState.summary === null ? null : mergeBudgets(storeState.summary, prefs)'))
  assert.ok(!source.includes('function emitPrefs('))
  assert.ok(!source.includes('function subscribePrefs('))
  // mergeBudgets 只在 store 段定义一次（原 P3 局部实现已上移）
  assert.equal((source.match(/function mergeBudgets\(/g) ?? []).length, 1)
})
