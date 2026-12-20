import test from 'node:test'
import assert from 'node:assert/strict'
import { isLoopbackRequest, isRouteAdmitted } from '../../index.js'

const request = (overrides = {}) => ({
  url: '/token-dash/api/summary',
  method: 'GET',
  socket: { remoteAddress: '127.0.0.1' },
  headers: { host: '127.0.0.1:3080' },
  ...overrides,
})

test('带宿主认证 Peer 的请求在任何 Host 下都放行（远程入口 / PWA）', () => {
  const remote = request({ headers: { host: 'mac.tail.example.ts.net' } })
  assert.equal(isLoopbackRequest(remote), false, '远程 Host 不满足回环判定')
  assert.equal(isRouteAdmitted(remote, { id: 'peer' }), true)
})

test('没有 Peer 时保持回环判定：本机放行，非回环 Host 拒绝', () => {
  assert.equal(isRouteAdmitted(request(), undefined), true)
  assert.equal(isRouteAdmitted(request({ headers: { host: 'mac.tail.example.ts.net' } }), undefined), false)
  assert.equal(isRouteAdmitted(request(), null), true, 'null 视为没有 Peer')
})

test('非本机来源即使 Host 是回环名也拒绝', () => {
  const forwarded = request({ socket: { remoteAddress: '100.64.0.2' } })
  assert.equal(isRouteAdmitted(forwarded, undefined), false)
})
