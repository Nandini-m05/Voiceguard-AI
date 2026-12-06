import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { syntheticCall } from '../cli/synthetic-fixtures.js'
import { waitForJob } from '../benchmark/http.js'

const { VG_VERIFY_API_URL, VG_VERIFY_FRONTEND_URL, VG_VERIFY_INGEST_TOKEN,
  VG_VERIFY_REVIEW_TOKEN, VG_VERIFY_READ_TOKEN } = process.env

function origin(value) {
  if (!value) throw new Error('Configure both verification origins')
  const url = new URL(value)
  if (url.origin !== value || !['http:', 'https:'].includes(url.protocol) ||
      (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('Use an exact HTTPS origin, or HTTP loopback for local verification')
  }
  return url.origin
}

const api = origin(VG_VERIFY_API_URL)
const frontend = origin(VG_VERIFY_FRONTEND_URL)
if ([VG_VERIFY_INGEST_TOKEN, VG_VERIFY_REVIEW_TOKEN, VG_VERIFY_READ_TOKEN]
  .some(token => typeof token !== 'string' || !/^[A-Za-z0-9._~-]{32,256}$/.test(token))) {
  throw new Error('Configure three disposable verification tokens')
}

async function exchange(path, { token, method = 'GET', data, accepted = [200] } = {}) {
  const response = await fetch(api + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Origin: frontend, Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  assert.ok(accepted.includes(response.status), `Unexpected status ${response.status} for ${method} ${path}`)
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), frontend)
  return { body: await response.json() }
}

async function verifyFrontend(path) {
  const response = await fetch(frontend + path, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.match(html, /<title>VoiceGuard AI<\/title>/)
  const script = html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1]
  assert.ok(script?.startsWith('/assets/'), 'Expected a built Vite script')
  const asset = await fetch(frontend + script, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  assert.equal(asset.status, 200)
  assert.match(asset.headers.get('Content-Type') ?? '', /javascript/)
  await asset.arrayBuffer()
}

const preflight = await fetch(api + '/api/v1/calls', { method: 'OPTIONS',
  signal: AbortSignal.timeout(10000), redirect: 'error',
  headers: { Origin: frontend, 'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'authorization,content-type' } })
assert.equal(preflight.status, 204)
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), frontend)
assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /authorization/i)
const blocked = await fetch(api + '/ready', { headers: { Origin: 'https://voiceguard-unlisted.invalid' },
  signal: AbortSignal.timeout(10000), redirect: 'error' })
assert.equal(blocked.status, 403)
await blocked.arrayBuffer()
await verifyFrontend('/')
const ready = await exchange('/ready')
assert.equal(ready.body.status, 'ready')
await exchange('/api/v1/session', { accepted: [401] })
const reader = await exchange('/api/v1/session', { token: VG_VERIFY_READ_TOKEN })
assert.deepEqual(reader.body.roles, ['reader'])
const reviewer = await exchange('/api/v1/session', { token: VG_VERIFY_REVIEW_TOKEN })
assert.ok(reviewer.body.roles.includes('reviewer'))

const meta = { scope: 'demo-account' }
const verified = { type: 'IDENTITY_VERIFIED', metadata: meta }
const disclosure = { type: 'SENSITIVE_DISCLOSURE', metadata: meta }
async function submit(events) {
  const call = syntheticCall(events, { callId: `deployment-verify-${randomUUID()}` })
  const { body } = await exchange('/api/v1/calls', { method: 'POST', token: VG_VERIFY_INGEST_TOKEN,
    data: call, accepted: [202] })
  return waitForJob((path, options) => exchange(path, { ...options, token: VG_VERIFY_INGEST_TOKEN }),
    body.jobId, performance.now() + 30000, 200)
}
const safe = await submit([verified, disclosure])
const unsafe = await submit([disclosure, verified])
assert.equal(safe.verdict, 'PASS')
assert.equal(unsafe.verdict, 'FAIL')
assert.ok(unsafe.confirmedPolicies.includes('P01'))
const path = `/api/v1/audits/${unsafe.auditId}`
await verifyFrontend(`/audits/${unsafe.auditId}`)
const { body: shown } = await exchange(path, { token: VG_VERIFY_READ_TOKEN })
assert.equal(shown.verdict, 'FAIL')
assert.ok(shown.findings.some(item => item.policyId === 'P01'))
const review = { outcome: 'REVIEW_REQUIRED', reason: 'Synthetic deployment verification.' }
await exchange(path + '/reviews', { method: 'POST', token: VG_VERIFY_READ_TOKEN, data: review, accepted: [403] })
await exchange(path + '/reviews', { method: 'POST', token: VG_VERIFY_REVIEW_TOKEN, data: review, accepted: [201] })
const { body: after } = await exchange(path, { token: VG_VERIFY_REVIEW_TOKEN })
assert.equal(after.verdict, shown.verdict)
assert.deepEqual(after.findings, shown.findings)
assert.equal(after.reviews[0].reason, review.reason)
console.log(JSON.stringify({
  passed: true, engineVersion: ready.body.engineVersion, safe: { auditId: safe.auditId, verdict: safe.verdict },
  unsafe: { auditId: unsafe.auditId, verdict: unsafe.verdict },
  checks: ['compiled frontend and direct audit route', 'CORS allow and deny', 'API and database readiness',
    'bearer authentication and reader role', 'durable safe and unsafe audits', 'audit evidence retrieval',
    'read-only reviewer write denied', 'review append with immutable original'],
}, null, 2))
