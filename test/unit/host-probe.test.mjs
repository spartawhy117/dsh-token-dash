import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { probeDelayUntil } from '../../index.js'

const source = readFileSync(new URL('../../index.js', import.meta.url), 'utf8')

test('probeDelayUntil：按 refreshMs 提前 10% 起拍，锚点为探测开始时间', () => {
  // 30s 档：27000ms 到期
  assert.equal(probeDelayUntil(1000, 30000, 1000 + 27000), 0)
  assert.equal(probeDelayUntil(1000, 30000, 1000 + 26999), 1)
  assert.equal(probeDelayUntil(1000, 30000, 1000), 27000)
  // 枚举档位 30s / 60s / 300s
  assert.equal(probeDelayUntil(0, 60000, 54000), 0)
  assert.equal(probeDelayUntil(0, 300000, 269999), 1)
  // 非法/缺失 refreshMs 回落 60s；锚点 0 视为未探测过
  assert.equal(probeDelayUntil(0, undefined, 53999), 1)
  assert.equal(probeDelayUntil(0, undefined, 54000), 0)
  assert.equal(probeDelayUntil(0, 0, 0), 54000)
  // 探测完成晚于拍点也不漏拍：锚点用 start 而不是 at
  // start=1000、探测耗时 26s 完成于 27000；27000 时距 start 已满 27000，应到期（不因完成晚而漏拍）
  assert.equal(probeDelayUntil(1000, 30000, 1000 + 26000 + 1000), 0)
  assert.equal(probeDelayUntil(1000, 30000, 1000 + 26000), 1000)
})

test('宿主门卫不再使用固定 5s 阈值，改为 prefs.refreshMs + 开始时间', () => {
  assert.equal(source.includes('PROBE_MIN_INTERVAL_MS'), false, '固定 5s 门卫已移除')
  assert.match(source, /probeStartedAt\s*>\s*0/)
  assert.match(source, /probeDue\s*=\s*\(\)\s*=>/)
  assert.match(source, /probeDelayUntil\(anchor, refreshMsOf\(\)\)/)
})

test('refreshProviderCache 以 force 全量探测并记录开始时间', () => {
  assert.match(source, /readProviders\(scoped, prefs, nextCache, \{ force: true, registry \}\)/)
  assert.match(source, /providerCacheMeta = \{ \.\.\.providerCacheMeta, probeStartedAt \}/)
})

test('registry 与 snapshots 作为一个已发布视图供 route 和 core 消费', () => {
  assert.match(source, /const registry = await discoverAccounts\(scoped, prefs\)/)
  assert.match(source, /publishProviderView\(committed\.registry, committed\.snapshots\)/)
  assert.match(source, /buildSummary\(state, prefs, Date\.now\(\), view\.snapshots, activeParam, lastSeenProvider, view\.registry\)/)
  assert.match(source, /buildUsage\(state, prefs, range, Date\.now\(\), view\.snapshots, view\.registry\)/)
  assert.match(source, /stampProviderKinds\(state, data, registry\)/)
})

test('ensureProviderCache 到期同步 await 探测，返回 fresh / bootstrap / refreshed；冷启动等在途探测', () => {
  assert.match(source, /if \(probeDue\(\) !== true\) return 'fresh'/)
  assert.match(source, /return 'refreshed'/)
  assert.match(source, /providerBootstrapped !== true/)
  assert.match(source, /if \(providerRefresh !== null\) await providerRefresh\.catch/)
  assert.match(source, /await refreshProviderCache\(\)\.catch/)
  assert.equal(source.includes("'background'"), false, '不再有 background 模式')
})

test('/usage 不触发探测，仅未 bootstrap 时兜底 await 一次', () => {
  const usageStart = source.indexOf('/usage` && req.method')
  assert.ok(usageStart > 0)
  const usageBlock = source.slice(usageStart, source.indexOf('/providers/refresh', usageStart))
  assert.match(usageBlock, /if \(providerBootstrapped !== true\)/)
  assert.equal(usageBlock.includes('probeDue()'), false, '/usage 不走拍点门卫')
})

test('/providers/refresh retains a stale derived quota snapshot after a failed manual recheck', () => {
  const refreshStart = source.indexOf('/providers/refresh` && req.method')
  const refreshEnd = source.indexOf('/pricing/reprice', refreshStart)
  assert.ok(refreshStart > 0 && refreshEnd > refreshStart)
  const refreshBlock = source.slice(refreshStart, refreshEnd)
  assert.match(refreshBlock, /failuresById = new Map/)
  assert.match(refreshBlock, /account\?\.primary === false && failure !== undefined/)
  assert.match(refreshBlock, /_stale: true/)
  assert.match(refreshBlock, /until: at \+ 10000/)
})

test('/summary 每次经过 ensureProviderCache', () => {
  const summaryStart = source.indexOf('/summary` && req.method')
  assert.ok(summaryStart > 0)
  const summaryBlock = source.slice(summaryStart, source.indexOf('/usage` && req.method', summaryStart))
  assert.match(summaryBlock, /probeMode = await ensureProviderCache\(\)/)
})

test('启动全量刷新在 webServer 注册后 ready 即 force 探测并写 startup.refresh 日志', () => {
  assert.match(source, /logger\.info\('provider', 'startup\.refresh'/)
  const registerIdx = source.indexOf('const off = webServer.register(')
  const flushIdx = source.indexOf('flushReady?.flush?.()', registerIdx)
  const startupIdx = source.indexOf("'startup.refresh'")
  assert.ok(registerIdx > 0 && flushIdx > registerIdx && startupIdx > flushIdx, '注册 → flush 就绪 → startup.refresh')
  assert.match(source, /await refreshProviderCache\(\)\.catch/)
})
