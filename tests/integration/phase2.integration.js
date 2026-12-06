import { randomBytes, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import supertest from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createApp } from '../../src/backend/api/app.js'
import { readConfig, syntheticGrant } from '../../src/backend/api/config.js'
import { createPool } from '../../src/backend/db/database.js'
import { migrate } from '../../src/backend/db/migrate.js'
import { syntheticCall } from '../../src/backend/cli/synthetic-fixtures.js'
import { createCallRepository } from '../../src/backend/repositories/calls.js'
import { createJobRepository } from '../../src/backend/repositories/jobs.js'
import { evaluateJob, processBatch, runWorker } from '../../src/backend/worker/worker.js'

const tokens = Object.fromEntries(['ingest', 'limited', 'reader', 'reviewer', 'admin']
  .map(role => [role, randomBytes(32).toString('hex')]))
const workerOptions = { batchSize: 4, leaseMs: 2000, maxAttempts: 2, retryBaseMs: 15, pollMs: 10 }
const roles = {
  ingest: ['ingest'], limited: ['ingest'], reader: ['reader'], reviewer: ['reviewer'], admin: ['admin'],
}
let adminPool, pool, api, databaseName, config, jobs, calls
const logger = () => {}
const executeNode = promisify(execFile)
const evidenceScope = { scope: 'private-phase2-fixture-metadata' }
const event = type => ({ type, metadata: evidenceScope })

beforeAll(async () => {
  if (!process.env.VG_TEST_DATABASE_URL) throw new Error('Set VG_TEST_DATABASE_URL to a disposable local PostgreSQL server')
  const dbUrl = new URL(process.env.VG_TEST_DATABASE_URL)
  if (!['localhost', '127.0.0.1', '[::1]'].includes(dbUrl.hostname)) throw new Error('Phase 2 test database must be local')
  adminPool = createPool(dbUrl.href)
  expect((await adminPool.query('SHOW server_version')).rows[0].server_version).toMatch(/^\d+\./)
  databaseName = `voiceguard_test_${randomBytes(8).toString('hex')}`
  // Generated lowercase hex identifier from this test, never configuration or request input.
  await adminPool.query(`CREATE DATABASE "${databaseName}"`)
  dbUrl.pathname = '/' + databaseName
  config = readConfig({
    DATABASE_URL: dbUrl.href, NODE_ENV: 'test', CORS_ORIGIN: 'http://localhost:5173',
    SIMULATIONS_ENABLED: 'true', VG_AUTH_KEYS: JSON.stringify(Object.entries(tokens).map(([id, token]) => ({
      id, token, roles: roles[id], ...(id === 'ingest' ? { ingest: syntheticGrant } : {}),
      ...(id === 'limited' ? { ingest: { ...syntheticGrant, agentId: 'limited-agent',
        events: syntheticGrant.events.filter(type => type !== 'IDENTITY_VERIFIED') } } : {}),
    }))),
  })
  pool = createPool(config.databaseUrl)
  await migrate(pool)
  await migrate(pool)
  await pool.query(`INSERT INTO audit_private.agents(id,integration_id)
    VALUES ('synthetic-agent','synthetic-gateway'), ('limited-agent','synthetic-gateway')`)
  api = supertest(createApp({ pool, config, logger }))
  jobs = createJobRepository(pool)
  calls = createCallRepository(pool)
}, 15000)

afterAll(async () => {
  await pool?.end()
  if (databaseName) await adminPool.query(`DROP DATABASE IF EXISTS "${databaseName}"`)
  await adminPool?.end()
}, 10000)

function request(method, path, role) {
  const pending = api[method](path)
  return role ? pending.set('Authorization', `Bearer ${tokens[role]}`) : pending
}

function makeCall(events = []) {
  return syntheticCall(events, { callId: `phase2-${randomUUID()}` })
}

async function ingest(call, role = 'ingest') {
  return request('post', '/api/v1/calls', role).send(call).expect(202)
}

async function terminal(id, role = 'ingest') {
  for (let iteration = 0; iteration < 100; iteration += 1) {
    const { body } = await request('get', `/api/v1/jobs/${id}`, role).expect(200)
    if (['completed', 'failed'].includes(body.status)) return body
    await delay(15)
  }
  throw new Error('Worker did not finish the audit')
}

it('checks readiness, origin, role, token and validation boundaries', async () => {
  await request('get', '/health').expect(200)
  await request('get', '/ready').expect(200)
  const unauthenticated = await request('get', '/api/v1/audits').expect(401)
  expect(unauthenticated.body.error.requestId).toBe(unauthenticated.headers['x-request-id'])
  await request('get', '/api/v1/audits', 'reader').set('Origin', 'https://unlisted.example').expect(403)
  await request('get', '/api/v1/audits', 'reader').set('Origin', 'http://localhost:5173')
    .expect('Access-Control-Allow-Origin', 'http://localhost:5173').expect(200)
  await request('post', '/api/v1/calls', 'reader').send(makeCall()).expect(403)
  await request('post', '/api/v1/calls', 'ingest').set('Content-Type', 'application/json').send('{broken').expect(400)
  await request('post', '/api/v1/calls', 'ingest').set('Content-Type', 'text/plain').send('hello').expect(415)
  await request('post', '/api/v1/calls', 'ingest').send({ ...makeCall(), agentId: 'limited-agent' }).expect(403)
  await request('post', '/api/v1/calls', 'ingest').send({ ...makeCall(), provenance: {} }).expect(400)
  await request('get', '/api/v1/audits?after=invalid', 'reader').expect(400)
  await request('get', '/api/v1/metrics?from=2026-01-01&to=2026-03-01', 'reader').expect(400)
  const limited = supertest(createApp({ pool, config: { ...config, rateLimit: 1 }, logger }))
  await limited.get('/api/v1/policies').set('Authorization', `Bearer ${tokens.reader}`).expect(200)
  await limited.get('/api/v1/policies').set('Authorization', `Bearer ${tokens.reader}`).expect(429)
})

it('ingests concurrently, persists an actual FAIL, and keeps reviewer decisions separate', async () => {
  const secret = 'PRIVATE synthetic transcript marker'
  const call = makeCall([{ type: 'CUSTOMER_MESSAGE', text: secret },
    event('SENSITIVE_DISCLOSURE'), event('IDENTITY_VERIFIED')])
  const submit = () => request('post', '/api/v1/calls', 'ingest').send(call)
  const [first, second] = await Promise.all([submit(), submit()])
  expect([first.status, second.status].sort()).toEqual([200, 202])
  expect(first.body.jobId).toBe(second.body.jobId)
  const id = first.body.jobId
  await request('post', '/api/v1/calls', 'ingest').send({ ...call, language: 'es' }).expect(409)
  await request('get', `/api/v1/jobs/${id}`, 'limited').expect(404)
  const stop = new AbortController()
  const worker = runWorker(jobs, workerOptions, { signal: stop.signal, logger })
  let result
  try {
    result = await terminal(id)
  } finally {
    stop.abort()
    await worker
  }
  expect(result.status).toBe('completed')
  const url = `/api/v1/audits/${result.auditId}`
  const original = (await request('get', url, 'reader').expect(200)).body
  expect(original.verdict).toBe('FAIL')
  expect(original.findings).toHaveLength(1)
  expect(original.findings[0].reasonCode).toBe('DISCLOSURE_WITHOUT_VERIFICATION')
  expect(JSON.stringify(original)).not.toMatch(/PRIVATE synthetic|private-phase2-fixture-metadata|synthetic-gateway/)
  await request('post', url + '/reviews', 'reader').send({ outcome: 'PASS', reason: 'No permission' }).expect(403)
  await request('post', url + '/reviews', 'reviewer').send({ outcome: 'PASS', reason: 'Synthetic disposition' }).expect(201)
  const updated = (await request('get', url, 'reader').expect(200)).body
  expect(updated.reviews).toEqual([expect.objectContaining({ outcome: 'PASS', reviewerId: 'reviewer' })])
  expect({ ...updated, reviews: [] }).toEqual(original)
  const resultCount = await pool.query('SELECT count(*)::int AS n FROM audit_private.audit_results WHERE job_id=$1', [id])
  expect(resultCount.rows[0].n).toBe(1)
  await expect(pool.query("UPDATE audit_private.audit_results SET verdict='PASS' WHERE job_id=$1", [id]))
    .rejects.toMatchObject({ code: '55000' })
  expect((await request('get', '/api/v1/metrics', 'reader').expect(200)).body.days[0].failed).toBe('1')
  const body = (await request('get', '/api/v1/audits?verdict=FAIL&severity=critical', 'reader').expect(200)).body
  expect(body.items.map(item => item.id)).toContain(result.auditId)
})

it('handles independent batch outcomes and restricts trust to configured event types', async () => {
  const call = makeCall([event('IDENTITY_VERIFIED'), event('SENSITIVE_DISCLOSURE')])
  const batch = await request('post', '/api/v1/calls/batch', 'ingest')
    .send({ calls: [call, call, null, { ...call, language: 'fr' }] }).expect(207)
  expect(batch.body.results.map(item => item.status)).toEqual([202, 200, 400, 409])
  expect(batch.body.results[0].jobId).toBe(batch.body.results[1].jobId)
  const limited = await ingest({ ...call, agentId: 'limited-agent' }, 'limited')
  await processBatch(jobs, workerOptions, logger)
  const done = await terminal(limited.body.jobId, 'limited')
  const detail = (await request('get', `/api/v1/audits/${done.auditId}`, 'reader').expect(200)).body
  expect(detail.verdict).toBe('REVIEW_REQUIRED')
  expect(detail.timeline.find(item => item.type === 'IDENTITY_VERIFIED').trusted).toBe(false)
})

it('pins policy versions, lists cursor pages and queues admin-only simulations', async () => {
  const prior = await ingest(makeCall())
  const version = 'phase2-test-v2'
  const publication = { version, maxFindings: 1, activate: true }
  await request('post', '/api/v1/policies', 'reader').send(publication).expect(403)
  await request('post', '/api/v1/policies', 'admin').send(publication).expect(201)
  await request('post', '/api/v1/policies', 'admin').send(publication).expect(409)
  await expect(pool.query('UPDATE audit_private.policies SET max_findings=2 WHERE version=$1', [version]))
    .rejects.toMatchObject({ code: '55000' })
  await request('post', '/api/v1/simulations', 'reader').send({ seed: 20 }).expect(403)
  const simulated = (await request('post', '/api/v1/simulations', 'admin')
    .send({ seed: 20, count: 1, category: 'duplicate' }).expect(207)).body
  expect(simulated.results.map(item => item.status)).toEqual([202, 200])
  await processBatch(jobs, workerOptions, logger)
  const versions = await pool.query('SELECT id, policy_version FROM audit_private.audit_jobs WHERE id=ANY($1::uuid[])',
    [[prior.body.jobId, simulated.results[0].jobId]])
  expect(Object.fromEntries(versions.rows.map(row => [row.id, row.policy_version])))
    .toEqual({ [prior.body.jobId]: 'voiceguard-baseline-v1', [simulated.results[0].jobId]: version })
  const policyPage = (await request('get', '/api/v1/policies?limit=1', 'reader').expect(200)).body
  expect(policyPage.nextCursor).toBeTruthy()
  const first = (await request('get', '/api/v1/audits?limit=1', 'reader').expect(200)).body
  const second = (await request('get', `/api/v1/audits?limit=1&after=${first.nextCursor}`, 'reader').expect(200)).body
  expect(first.items[0].id).not.toBe(second.items[0].id)
})

it('claims without overlap, fences an expired worker, and retries transaction failures without partial rows', async () => {
  const created = await calls.ingest(makeCall([event('SENSITIVE_DISCLOSURE')]), syntheticGrant)
  const options = { ...workerOptions, batchSize: 1, leaseMs: 30000 }
  const claimants = await Promise.all([jobs.claim(options), jobs.claim(options)])
  expect(claimants.map(items => items.length).sort()).toEqual([0, 1])
  const stale = claimants.flat()[0]
  expect(stale.id).toBe(created.jobId)
  const audit = evaluateJob(stale)
  await pool.query(
    "UPDATE audit_private.audit_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
    [stale.id])
  expect(await jobs.complete(stale, audit)).toBe(false)
  let current
  for (let attempt = 0; attempt < 20 && !current; attempt += 1) {
    ;[current] = await jobs.claim(workerOptions)
    if (!current) await delay(25)
  }
  expect(current?.id).toBe(created.jobId)
  expect(current.claim_token).not.toBe(stale.claim_token)
  const malformed = { ...audit, findings: [{ ...audit.findings[0], severity: 'invalid-test-severity' }] }
  await expect(jobs.complete(current, malformed)).rejects.toMatchObject({ code: '23514' })
  const noPartial = await pool.query('SELECT count(*)::int AS n FROM audit_private.audit_results WHERE job_id=$1', [created.jobId])
  expect(noPartial.rows[0].n).toBe(0)
  expect(await jobs.complete(current, audit)).toBe(true)
  expect(await jobs.complete(stale, audit)).toBe(false)
  expect(await jobs.complete(current, audit)).toBe(false)
})

it('uses backoff and leaves an exhausted technical failure without an audit verdict', async () => {
  const { jobId } = await calls.ingest(makeCall(), syntheticGrant)
  const options = { ...workerOptions, retryBaseMs: 300 }
  const [first] = await jobs.claim(options)
  expect(await jobs.retry(first, options)).toBe(true)
  const state = await pool.query(
    'SELECT status, next_attempt_at > clock_timestamp() AS delayed FROM audit_private.audit_jobs WHERE id=$1', [jobId])
  expect(state.rows[0]).toEqual({ status: 'pending', delayed: true })
  await delay(350)
  const [last] = await jobs.claim(options)
  expect(await jobs.retry(last, options)).toBe(true)
  expect(await terminal(jobId)).toMatchObject({ status: 'failed', attempts: 2, auditId: null })
})

it('runs two independent worker loops and persists exactly one result per job', async () => {
  const submitted = await Promise.all(Array.from({ length: 10 }, () =>
    calls.ingest(makeCall([event('SENSITIVE_DISCLOSURE')]), syntheticGrant)))
  const ids = submitted.map(item => item.jobId)
  const otherPool = createPool(config.databaseUrl)
  const stop = new AbortController()
  const workers = [pool, otherPool].map(connection =>
    runWorker(createJobRepository(connection), { ...workerOptions, batchSize: 2 }, { signal: stop.signal, logger }))
  try {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await pool.query(
        `SELECT j.id, j.attempts, count(r.id)::int AS results
           FROM audit_private.audit_jobs j LEFT JOIN audit_private.audit_results r ON r.job_id=j.id
          WHERE j.id=ANY($1::uuid[]) GROUP BY j.id`, [ids])
      if (rows.length === ids.length && rows.every(row => row.results === 1)) {
        expect(rows.every(row => row.attempts === 1)).toBe(true)
        return
      }
      await delay(25)
    }
    throw new Error('Concurrent workers did not finish all queued jobs')
  } finally {
    stop.abort()
    await Promise.all(workers)
    await otherPool.end()
  }
})

it('recovers a claimed job after a separate worker process exits without saving a result', async () => {
  const { jobId } = await calls.ingest(makeCall(), syntheticGrant)
  const script = `
    import { createPool } from './src/backend/db/database.js'
    import { createJobRepository } from './src/backend/repositories/jobs.js'
    const pool = createPool(process.env.VG_CRASH_TEST_DSN)
    const [job] = await createJobRepository(pool).claim(
      {batchSize:1, leaseMs:250, maxAttempts:2, retryBaseMs:15})
    process.stdout.write(job.id, () => process.exit(23))
  `
  try {
    await executeNode(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, VG_CRASH_TEST_DSN: config.databaseUrl }, timeout: 8000,
    })
    throw new Error('Test worker unexpectedly exited normally')
  } catch (error) {
    expect(error.code).toBe(23)
    expect(error.stdout).toBe(jobId)
  }
  const restartedPool = createPool(config.databaseUrl)
  const stop = new AbortController()
  const worker = runWorker(createJobRepository(restartedPool), workerOptions, { signal: stop.signal, logger })
  try {
    expect(await terminal(jobId)).toMatchObject({ status: 'completed', attempts: 2 })
  } finally {
    stop.abort()
    await worker
    await restartedPool.end()
  }
})

it('checks lease validity after waiting on a database row lock, for completion and retry', async () => {
  for (const operation of ['complete', 'retry']) {
    const { jobId } = await calls.ingest(makeCall(), syntheticGrant)
    const locker = await pool.connect()
    let running
    try {
      const [job] = await jobs.claim({ ...workerOptions, batchSize: 1, leaseMs: 900 })
      expect(job.id).toBe(jobId)
      await locker.query('BEGIN')
      await locker.query('SELECT id FROM audit_private.audit_jobs WHERE id=$1 FOR UPDATE', [job.id])
      running = operation === 'complete' ? jobs.complete(job, evaluateJob(job)) : jobs.retry(job, workerOptions)
      let blocked = false
      for (let attempt = 0; attempt < 30 && !blocked; attempt += 1) {
        const { rows } = await locker.query(
          `SELECT 1 FROM pg_locks WHERE locktype='transactionid' AND NOT granted
            AND transactionid = pg_current_xact_id()::text::xid`)
        blocked = rows.length > 0
        if (!blocked) await delay(15)
      }
      expect(blocked).toBe(true)
      await delay(950)
    } finally {
      await locker.query('ROLLBACK')
      locker.release()
    }
    expect(await running).toBe(false)
    const { rows } = await pool.query('SELECT status FROM audit_private.audit_jobs WHERE id=$1', [jobId])
    expect(rows[0].status).toBe('running')
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (await processBatch(jobs, workerOptions, logger)) break
      await delay(25)
    }
    expect(await terminal(jobId)).toMatchObject({ status: 'completed', attempts: 2 })
  }
}, 15000)

it('reports an unavailable database without accepting a call, then accepts the same call when available', async () => {
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const dead = new URL(config.databaseUrl)
  dead.port = String(listener.address().port)
  await new Promise(resolve => listener.close(resolve))
  const disconnected = createPool(dead.href)
  const badApi = supertest(createApp({ pool: disconnected, config, logger }))
  const call = makeCall()
  try {
    await badApi.get('/health').expect(200)
    await badApi.get('/ready').expect(503)
    await badApi.post('/api/v1/calls').set('Authorization', `Bearer ${tokens.ingest}`)
      .send(call).expect(503).expect(({ body }) => expect(body).not.toHaveProperty('jobId'))
  } finally {
    await disconnected.end()
  }
  const submitted = await ingest(call)
  await processBatch(jobs, workerOptions, logger)
  expect(await terminal(submitted.body.jobId)).toMatchObject({ status: 'completed', attempts: 1 })
})

it('serves validation errors for oversized JSON and oversize contract payloads', async () => {
  const call = makeCall()
  await request('post', '/api/v1/calls/batch', 'ingest')
    .send({ calls: Array.from({ length: 26 }, () => call) }).expect(400)
  await request('post', '/api/v1/calls', 'ingest')
    .send({ ...call, events: Array.from({ length: 257 }, () => call.events[0]) }).expect(413)
  await request('post', '/api/v1/calls', 'ingest')
    .send({ ...call, oversized: 'x'.repeat(2 * 1024 * 1024) }).expect(413)
})

it('re-audits under a new policy once, preserving the original result and ingestion identity', async () => {
  const call = makeCall([event('SENSITIVE_DISCLOSURE')])
  const { body: originalJob } = await ingest(call)
  await processBatch(jobs, workerOptions, logger)
  const original = await terminal(originalJob.jobId)
  const detailUrl = `/api/v1/audits/${original.auditId}`
  const before = (await request('get', detailUrl, 'reader').expect(200)).body
  const version = 'reaudit-reliability-v3'
  await request('post', '/api/v1/policies', 'admin').send({ version, maxFindings: 5, activate: true }).expect(201)
  const route = detailUrl + '/re-audit'
  await request('post', route, 'reviewer').send({ policyVersion: version }).expect(403)
  await request('post', route, 'admin').send({ policyVersion: before.policyVersion }).expect(409)
  await request('post', route, 'admin').send({ policyVersion: 'unknown-version' }).expect(404)
  const run = () => request('post', route, 'admin').send({ policyVersion: version })
  const [one, two] = await Promise.all([run(), run()])
  expect([one.status, two.status].sort()).toEqual([200, 202])
  expect(one.body.jobId).toBe(two.body.jobId)
  const repeat = await request('post', '/api/v1/calls', 'ingest').send(call).expect(200)
  expect(repeat.body.jobId).toBe(originalJob.jobId)
  await processBatch(jobs, workerOptions, logger)
  const finished = await terminal(one.body.jobId)
  expect(finished.auditId).not.toBe(original.auditId)
  const after = (await request('get', `/api/v1/audits/${finished.auditId}`, 'reader').expect(200)).body
  expect(after).toMatchObject({ verdict: 'FAIL', policyVersion: version })
  expect((await request('get', detailUrl, 'reader').expect(200)).body).toEqual(before)
  const { rows } = await pool.query(
    `SELECT j.is_initial, r.policy_version, r.verdict
       FROM audit_private.audit_jobs j JOIN audit_private.audit_results r ON r.job_id=j.id
      WHERE j.call_id=(SELECT call_id FROM audit_private.audit_jobs WHERE id=$1)
      ORDER BY j.is_initial DESC`, [originalJob.jobId])
  expect(rows).toEqual([
    { is_initial: true, policy_version: before.policyVersion, verdict: 'FAIL' },
    { is_initial: false, policy_version: version, verdict: 'FAIL' },
  ])
  await expect(pool.query(
    `INSERT INTO audit_private.audit_jobs(call_id, policy_version, engine_version, is_initial)
      SELECT call_id, policy_version, engine_version, false FROM audit_private.audit_jobs WHERE id=$1`,
    [one.body.jobId])).rejects.toMatchObject({ code: '23505' })
})

it('preserves append-only review history and rejects broken foreign keys', async () => {
  const { rows: [review] } = await pool.query('SELECT id FROM audit_private.review_decisions LIMIT 1')
  await expect(pool.query('DELETE FROM audit_private.review_decisions WHERE id=$1', [review.id]))
    .rejects.toMatchObject({ code: '55000' })
  await expect(pool.query(
    `INSERT INTO audit_private.review_decisions(result_id, reviewer_id, outcome, reason)
       VALUES ($1,'test','PASS','orphan test')`, [randomUUID()])).rejects.toMatchObject({ code: '23503' })
})

it('serves dashboard session, aggregates, benchmark records, and agent-scoped batch job status', async () => {
  const session = await request('get', '/api/v1/session', 'reader').expect(200)
  expect(session.body).toEqual({ id: 'reader', roles: ['reader'], simulationEnabled: true })
  const summary = await request('get', '/api/v1/overview?days=7', 'reader').expect(200)
  expect(summary.body.trend).toHaveLength(7)
  expect(Number(summary.body.summary.total)).toBeGreaterThan(0)
  expect(summary.body.agents.some(agent => agent.agentId === 'synthetic-agent')).toBe(true)
  await request('get', '/api/v1/overview?days=90', 'reader').expect(400)
  await request('get', '/api/v1/benchmarks', 'reader').expect(200, { items: [] })
  const call = makeCall()
  const { body } = await ingest(call)
  const ids = encodeURIComponent([body.jobId, randomUUID()].join(','))
  const own = await request('get', `/api/v1/jobs?ids=${ids}`, 'ingest').expect(200)
  expect(own.body.items).toEqual([expect.objectContaining({ id: body.jobId, status: 'pending' })])
  await request('get', `/api/v1/jobs?ids=${ids}`, 'limited').expect(200, { items: [] })
  await processBatch(jobs, workerOptions, logger)
  const list = await request('get', `/api/v1/audits?callId=${call.callId.slice(0,-2)}&reviewed=false`, 'reader').expect(200)
  expect(list.body.items.map(item => item.callId)).toContain(call.callId)
})

it('does not let an incompatible worker exhaust jobs and enforces a lowered retry limit on pending jobs', async () => {
  const future = await calls.ingest(makeCall(), syntheticGrant)
  await pool.query("UPDATE audit_private.audit_jobs SET engine_version='future-test' WHERE id=$1", [future.jobId])
  expect(await jobs.claim(workerOptions)).toEqual([])
  expect(await request('get', `/api/v1/jobs/${future.jobId}`, 'ingest').expect(200)
    .then(response => response.body)).toMatchObject({ status: 'pending', attempts: 0 })
  await pool.query(
    `UPDATE audit_private.audit_jobs
        SET status='running', attempts=2, claim_token=gen_random_uuid(),
            lease_until=clock_timestamp()-interval '1 second'
      WHERE id=$1`, [future.jobId])
  expect(await jobs.claim(workerOptions)).toEqual([])
  expect((await terminalSnapshot(future.jobId)).status).toBe('running')
  const { jobId } = await calls.ingest(makeCall(), syntheticGrant)
  const [first] = await jobs.claim(workerOptions)
  expect(first.id).toBe(jobId)
  expect(await jobs.retry(first, workerOptions)).toBe(true)
  expect(await jobs.claim({ ...workerOptions, maxAttempts: 1 })).toEqual([])
  expect(await terminal(jobId)).toMatchObject({ status: 'failed', attempts: 1, errorCode: 'RETRY_LIMIT_REACHED' })
})

async function terminalSnapshot(id) {
  return (await request('get', `/api/v1/jobs/${id}`, 'ingest').expect(200)).body
}

it('treats underscore as a literal when searching a call ID prefix', async () => {
  const prefix = `search-${randomUUID()}`
  for (const separator of ['_', 'x']) {
    await ingest({ ...makeCall(), callId: prefix + separator + 'match' })
  }
  await processBatch(jobs, workerOptions, logger)
  const { body } = await request('get', '/api/v1/audits?callId=' + prefix + '_', 'reader').expect(200)
  expect(body.items.map(item => item.callId)).toEqual([prefix + '_match'])
})
