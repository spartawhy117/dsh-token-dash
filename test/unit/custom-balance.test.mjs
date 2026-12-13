import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveKeyRef, isBlockedHost, isSub2ApiShape, parseSub2ApiBalance, usageUrl } from '../../src/custom-balance.js'

test('usageUrl：根地址、/v1、尾斜杠与路径前缀', () => {
  assert.equal(usageUrl('https://relay.example.com'), 'https://relay.example.com/v1/usage')
  assert.equal(usageUrl('https://relay.example.com/'), 'https://relay.example.com/v1/usage')
  assert.equal(usageUrl('https://relay.example.com/v1'), 'https://relay.example.com/v1/usage')
  assert.equal(usageUrl('https://relay.example.com/v1/'), 'https://relay.example.com/v1/usage')
  assert.equal(usageUrl('https://relay.example.com/sub2api'), 'https://relay.example.com/sub2api/v1/usage')
  assert.equal(usageUrl('https://relay.example.com/sub2api/v1'), 'https://relay.example.com/sub2api/v1/usage')
  assert.equal(usageUrl('http://localhost:8080/v1'), 'http://localhost:8080/v1/usage')
})

test('usageUrl：拒绝非 http(s)、凭据、query、fragment 与元数据地址', () => {
  assert.equal(usageUrl('ftp://relay.example.com'), null)
  assert.equal(usageUrl('https://user:pass@relay.example.com'), null)
  assert.equal(usageUrl('https://relay.example.com/?token=1'), null)
  assert.equal(usageUrl('https://relay.example.com/#x'), null)
  assert.equal(usageUrl('http://169.254.169.254/v1'), null)
  assert.equal(usageUrl('http://metadata.google.internal'), null)
  assert.equal(usageUrl('not a url'), null)
})

test('isBlockedHost：元数据/链路本地/空主机', () => {
  assert.equal(isBlockedHost('169.254.169.254'), true)
  assert.equal(isBlockedHost('100.100.100.200'), true)
  assert.equal(isBlockedHost('metadata.google.internal'), true)
  assert.equal(isBlockedHost('relay.example.com'), false)
  assert.equal(isBlockedHost('127.0.0.1'), false)
  assert.equal(isBlockedHost(''), true)
})

test('deriveKeyRef：与 DSH Models 页同一派生规则', () => {
  assert.equal(deriveKeyRef('acme-gateway'), 'ACME_GATEWAY_API_KEY')
  assert.equal(deriveKeyRef('z.ai'), 'Z_AI_API_KEY')
  assert.equal(deriveKeyRef('relay_1'), 'RELAY_1_API_KEY')
})

test('isSub2ApiShape：mode + 至少一个余额字段', () => {
  assert.equal(isSub2ApiShape({ mode: 'quota_limited', quota: { remaining: 1 } }), true)
  assert.equal(isSub2ApiShape({ mode: 'unrestricted', balance: 0 }), true)
  assert.equal(isSub2ApiShape({ mode: 'unrestricted', remaining: '1.5' }), true)
  assert.equal(isSub2ApiShape({ mode: 'unrestricted' }), false)
  assert.equal(isSub2ApiShape({ remaining: 1 }), false)
  assert.equal(isSub2ApiShape(null), false)
})

test('parseSub2ApiBalance：quota_limited / 订阅 / 钱包', () => {
  assert.deepEqual(parseSub2ApiBalance({
    mode: 'quota_limited',
    unit: 'USD',
    quota: { limit: 9.99, used: 3.42, remaining: 6.57, unit: 'USD' },
    remaining: 6.57,
  }), { amount: 6.57, currency: 'USD', status: 'ok' })

  assert.deepEqual(parseSub2ApiBalance({
    mode: 'unrestricted',
    unit: 'USD',
    remaining: 17.31,
    subscription: { weekly_limit_usd: 63, weekly_usage_usd: 45.69 },
  }), { amount: 17.31, currency: 'USD', status: 'ok' })

  assert.deepEqual(parseSub2ApiBalance({
    mode: 'unrestricted',
    unit: 'USD',
    balance: 87.3421,
    remaining: 87.3421,
  }), { amount: 87.3421, currency: 'USD', status: 'ok' })

  assert.deepEqual(parseSub2ApiBalance({ mode: 'unrestricted', balance: 0 }), { amount: 0, currency: 'USD', status: 'ok' })
  assert.deepEqual(parseSub2ApiBalance({ mode: 'unrestricted', remaining: '12.5' }), { amount: 12.5, currency: 'USD', status: 'ok' })
})

test('parseSub2ApiBalance：-1 / isValid=false / 非 USD 都失效', () => {
  assert.equal(parseSub2ApiBalance({ mode: 'unrestricted', remaining: -1 }), null)
  assert.equal(parseSub2ApiBalance({ mode: 'unrestricted', balance: -2 }), null)
  assert.equal(parseSub2ApiBalance({ mode: 'unrestricted', balance: 1, isValid: false }), null)
  assert.equal(parseSub2ApiBalance({ mode: 'unrestricted', unit: 'CNY', balance: 1 }), null)
  assert.equal(parseSub2ApiBalance({ mode: 'unrestricted', remaining: 'abc' }), null)
})
