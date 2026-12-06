import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import pg from 'pg'
import supertest from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { syntheticCall } from '../../src/backend/cli/synthetic-fixtures.js'

const { VG_EVAL_API_URL, VG_EVAL_DATABASE_URL, VG_EVAL_TOKEN, VG_EVAL_AGENT_ID } = process.env
let db
let api

beforeAll(async () => {
  if (!VG_EVAL_API_URL || !VG_EVAL_DATABASE_URL || !VG_EVAL_TOKEN || !VG_EVAL_AGENT_ID) {
    throw new Error('Configure the disposable evaluation API, PostgreSQL, token, and agent. See docs/evaluation.md.')
  }
  api = supertest(VG_EVAL_API_URL)
  db = new pg.Pool({ connectionString: VG_EVAL_DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 })
  await db.query('SELECT 1')
  await api.get('/ready').set('Authorization', `Bearer ${VG_EVAL_TOKEN}`).expect(200)
})

afterAll(async () => db?.end())

function submit(call) {
  return api.post('/api/v1/calls').set('Authorization', `Bearer ${VG_EVAL_TOKEN}`)
    .send(call).timeout({ deadline: 5000 })
}

async function waitForAudit(jobId) {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    const { body } = await api.get(`/api/v1/jobs/${encodeURIComponent(jobId)}`)
      .set('Authorization', `Bearer ${VG_EVAL_TOKEN}`).timeout({ deadline: 4000 }).expect(200)
    if (body.status === 'completed') return
    if (body.status === 'failed') throw new Error('Audit job failed during evaluation')
    await delay(100)
  }
  throw new Error('Timed out waiting for a durable audit')
}

async function auditRows(jobId) {
  const result = await db.query(
    `SELECT to_jsonb(r) AS result
       FROM audit_private.audit_results r
      WHERE r.job_id::text = $1`, [jobId])
  return result.rows.map(row => row.result)
}

function evaluationCall() {
  return { ...syntheticCall([], { callId: `eval-${randomUUID()}` }), agentId: VG_EVAL_AGENT_ID }
}

it('deduplicates concurrent retries and rejects conflicting payloads without creating another audit', async () => {
  const call = evaluationCall()
  const [first, second] = await Promise.all([submit(call), submit(call)])
  expect([200, 202]).toContain(first.status)
  expect([200, 202]).toContain(second.status)
  expect(first.body.jobId).toEqual(expect.any(String))
  expect(second.body.jobId).toBe(first.body.jobId)
  await waitForAudit(first.body.jobId)
  const conflicting = await submit({ ...call, language: 'es' })
  expect(conflicting.status).toBe(409)
  const durable = await auditRows(first.body.jobId)
  expect(durable).toHaveLength(1)
  const { rows } = await db.query(
    `SELECT count(DISTINCT c.id)::int AS calls, count(DISTINCT j.id)::int AS jobs,
            count(DISTINCT r.id)::int AS results
       FROM audit_private.calls c
       LEFT JOIN audit_private.audit_jobs j ON j.call_id = c.id
       LEFT JOIN audit_private.audit_results r ON r.job_id = j.id
      WHERE c.external_call_id = $1 AND c.agent_id::text = $2`, [call.callId, call.agentId])
  expect(rows).toEqual([{ calls: 1, jobs: 1, results: 1 }])
})

it('appends a reviewer disposition without changing the original database result', async () => {
  const created = await submit(evaluationCall())
  expect(created.status).toBe(202)
  await waitForAudit(created.body.jobId)
  const original = await auditRows(created.body.jobId)
  expect(original).toHaveLength(1)
  const id = String(original[0].id)
  const reason = `Synthetic evaluation ${randomUUID()}`
  const appended = await api.post(`/api/v1/audits/${encodeURIComponent(id)}/reviews`)
    .set('Authorization', `Bearer ${VG_EVAL_TOKEN}`)
    .send({ outcome: 'REVIEW_REQUIRED', reason }).timeout({ deadline: 5000 })
  expect(appended.status).toBe(201)
  expect(await auditRows(created.body.jobId)).toEqual(original)
  const { rows } = await db.query(
    'SELECT outcome FROM audit_private.review_decisions WHERE result_id::text = $1 AND reason = $2',
    [id, reason])
  expect(rows).toEqual([{ outcome: 'REVIEW_REQUIRED' }])
})
