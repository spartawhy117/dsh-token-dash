import test from 'node:test'
import assert from 'node:assert/strict'
import { accountFamilyOf, accountQuotaUrls, deriveAccountFamily } from '../../src/accounts.js'
import { PROVIDER_SOURCES } from '../../src/quota-sources.js'

test('deriveAccountFamily：五家已确认 routeHosts 命中并给出 region', () => {
  assert.deepEqual(deriveAccountFamily('https://opencode.ai/zen/go/v1'), { family: 'opencode-go', region: null })
  assert.deepEqual(deriveAccountFamily('https://open.bigmodel.cn/api/coding/paas/v4'), { family: 'zhipu', region: 'cn' })
  assert.deepEqual(deriveAccountFamily('https://api.z.ai/api/coding/paas/v4'), { family: 'zhipu', region: 'global' })
  assert.deepEqual(deriveAccountFamily('https://api.kimi.com/coding/v1'), { family: 'moonshot', region: 'cn' })
  assert.deepEqual(deriveAccountFamily('https://api.kimi.ai/coding/v1'), { family: 'moonshot', region: 'global' })
  assert.deepEqual(deriveAccountFamily('https://api.commandcode.ai/provider/v1'), { family: 'command-code', region: null })
  assert.deepEqual(deriveAccountFamily('https://api.minimax.cn/v1'), { family: 'minimax', region: 'cn' })
  assert.deepEqual(deriveAccountFamily('https://api.minimax.io/v1'), { family: 'minimax', region: 'global' })
})

test('deriveAccountFamily：opencode.ai 非 /go/ 路径（Zen）不派生', () => {
  assert.equal(deriveAccountFamily('https://opencode.ai/zen/v1'), null)
  assert.equal(deriveAccountFamily('https://opencode.ai/'), null)
})

test('deriveAccountFamily：清单外主机、非 https、bigmodel.cn 别名与 moonshot 余额主机构不派生', () => {
  for (const url of [
    'http://opencode.ai/zen/go/v1',
    'https://api.openai.com/v1',
    'https://bigmodel.cn/api/coding/paas/v4',
    'https://api.moonshot.cn/v1',
    'https://api.moonshot.ai/v1',
    'https://www.minimax.cn/v1',
    'https://www.minimax.io/v1',
    'https://opencode.ai.evil.example/zen/go/v1',
    'not a url',
    '',
    null,
  ]) assert.equal(deriveAccountFamily(url), null, String(url))
})

test('deriveAccountFamily：只读 source.routeHosts，不读 quota URL；自定义 sources 生效', () => {
  // 默认源中没有任何 quota URL 被当路由 host：把 quota 地址当 baseURL 不应派生
  assert.equal(deriveAccountFamily('https://opencode.ai/api/v1/usage'.replace('/api/v1/usage', '')), null)
  const custom = [{ id: 'family-x', routeHosts: [{ host: 'api.example.test', region: 'global' }] }]
  assert.deepEqual(deriveAccountFamily('https://api.example.test/v1', custom), { family: 'family-x', region: 'global' })
  assert.equal(deriveAccountFamily('https://api.example.test/v1', []), null)
})

test('accountFamilyOf：registry 优先，否则 normalizeProvider', () => {
  const registry = { byId: { 'opencode-go2': { id: 'opencode-go2', family: 'opencode-go', primary: false } } }
  assert.equal(accountFamilyOf('opencode-go2', registry), 'opencode-go')
  assert.equal(accountFamilyOf('glm', registry), 'zhipu')
  assert.equal(accountFamilyOf('unknown-route', registry), 'unknown-route')
  assert.equal(accountFamilyOf('zhipu', undefined), 'zhipu')
})

test('accountQuotaUrls：派生账号只保留与 routeHost 同主机的 URL 并记录跳过 host', () => {
  const account = { id: 'opencode-go2', family: 'opencode-go', primary: false, allowedHost: 'opencode.ai', baseURL: 'https://opencode.ai/zen/go/v1' }
  const same = accountQuotaUrls({ id: 'opencode-go' }, ['https://opencode.ai/zen/go/v1/usage', 'https://opencode.ai/api/v1/usage'], account)
  assert.deepEqual(same, { primary: 'https://opencode.ai/zen/go/v1/usage', fallback: ['https://opencode.ai/api/v1/usage'], skipped: [] })
  const cross = accountQuotaUrls({ id: 'zhipu' }, ['https://open.bigmodel.cn/api/monitor/usage/quota/limit', 'https://bigmodel.cn/api/monitor/usage/quota/limit'], { id: 'glm2', family: 'zhipu', primary: false, allowedHost: 'open.bigmodel.cn', baseURL: 'https://open.bigmodel.cn/api/coding/paas/v4' })
  assert.equal(cross.primary, 'https://open.bigmodel.cn/api/monitor/usage/quota/limit')
  assert.deepEqual(cross.fallback, [])
  assert.deepEqual(cross.skipped, ['bigmodel.cn'])
  const main = accountQuotaUrls({ id: 'zhipu' }, ['https://open.bigmodel.cn/a', 'https://bigmodel.cn/b'], { id: 'zhipu', family: 'zhipu', primary: true })
  assert.deepEqual([main.primary, ...main.fallback], ['https://open.bigmodel.cn/a', 'https://bigmodel.cn/b'])
  assert.deepEqual(main.skipped, [])
})

test('source 契约：routeHosts 是独立声明，不含 quota URL host 反推', () => {
  for (const source of PROVIDER_SOURCES) {
    if (source.routeHosts === undefined) continue
    assert.equal(source.kind, 'subscription')
    assert.ok(Array.isArray(source.routeHosts) && source.routeHosts.length > 0)
    for (const item of source.routeHosts) {
      assert.equal(typeof item.host, 'string')
      assert.equal(item.host.includes('://'), false)
    }
  }
})
