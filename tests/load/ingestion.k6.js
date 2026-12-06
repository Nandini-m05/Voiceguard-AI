import http from 'k6/http'
import { check, sleep } from 'k6'
import { SharedArray } from 'k6/data'
import { scenario } from 'k6/execution'
import { Rate, Trend } from 'k6/metrics'

const { VG_EVAL_API_URL, VG_EVAL_TOKEN, VG_EVAL_AGENT_ID, VG_LOAD_DATASET } = __ENV
if (!VG_EVAL_API_URL || !VG_EVAL_TOKEN || !VG_EVAL_AGENT_ID || !VG_LOAD_DATASET) {
  throw new Error('Configure the disposable load target and NDJSON dataset. See docs/evaluation.md.')
}
const calls = new SharedArray('synthetic NDJSON', () => open(VG_LOAD_DATASET).trim().split(/\r?\n/)
  .map(line => JSON.parse(line)))
const completed = new Rate('audit_completed')
const matched = new Rate('audit_verdict_matched')
const completionMs = new Trend('audit_completion_ms', true)
const acknowledgementMs = new Trend('ingest_acknowledgement_ms', true)
const parameters = {
  headers: { Authorization: `Bearer ${VG_EVAL_TOKEN}`, 'Content-Type': 'application/json' },
  timeout: '3s',
}

export const options = {
  scenarios: {
    ingest: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.VG_LOAD_RATE || 25),
      timeUnit: '1s',
      duration: __ENV.VG_LOAD_DURATION || '30s',
      preAllocatedVUs: Number(__ENV.VG_LOAD_VUS || 30),
      gracefulStop: '20s',
    },
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    audit_completed: ['rate==1'],
    audit_verdict_matched: ['rate==1'],
    dropped_iterations: ['count==0'],
  },
}

export default function () {
  const input = calls[scenario.iterationInTest]
  if (!input) {
    completed.add(false)
    return
  }
  const started = Date.now()
  const response = http.post(`${VG_EVAL_API_URL}/api/v1/calls`,
    JSON.stringify({ ...input, agentId: VG_EVAL_AGENT_ID }),
    { ...parameters, tags: { name: 'POST /api/v1/calls' } })
  if (!check(response, { 'fresh submission accepted': reply => reply.status === 202 })) {
    completed.add(false)
    return
  }
  const jobId = response.json('jobId')
  if (typeof jobId !== 'string' || !jobId) {
    completed.add(false)
    return
  }
  acknowledgementMs.add(response.timings.duration)
  const deadline = started + 12000
  while (Date.now() < deadline) {
    const reply = http.get(`${VG_EVAL_API_URL}/api/v1/jobs/${encodeURIComponent(jobId)}`,
      { ...parameters, tags: { name: 'GET /api/v1/jobs/:id' } })
    if (reply.status !== 200) break
    const status = reply.json('status')
    if (status === 'completed') {
      const auditId = reply.json('auditId')
      const hasAudit = typeof auditId === 'string' && auditId.length > 0
      completed.add(hasAudit)
      if (!hasAudit) return
      completionMs.add(Date.now() - started)
      const audit = http.get(`${VG_EVAL_API_URL}/api/v1/audits/${encodeURIComponent(auditId)}`,
        { ...parameters, tags: { name: 'GET /api/v1/audits/:id' } })
      matched.add(check(audit, { 'durable audit returned PASS': answer =>
        answer.status === 200 && answer.json('verdict') === 'PASS' }))
      return
    }
    if (status === 'failed') break
    sleep(0.25)
  }
  completed.add(false)
}
