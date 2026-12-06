import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { z } from 'zod'
import { createPool } from '../db/database.js'
import { sha256 } from '../engine/contract.js'
import { baselinePolicy } from '../policies/baseline.js'

const reference = new URL('../../../docs/benchmarks/reference/', import.meta.url)
async function load(named, provided) {
  const text = await readFile(provided ? resolve(provided) : new URL(named, reference), 'utf8')
  return { data: JSON.parse(text), hash: sha256(text) }
}
const ratio = z.number().min(0).max(1)
const count = z.number().int().nonnegative()
const duration = z.number().nonnegative()
const [loadPath, evaluationPath] = process.argv.slice(2)
const [loadReport, evaluationReport] = await Promise.all([
  load('k6-summary.json', loadPath),
  load('held-out-evaluation.json', evaluationPath),
])
const loadMetrics = z.object({
  iterations: z.object({ count, rate: duration }),
  dropped_iterations: z.object({ count }),
  http_req_failed: z.object({ value: ratio }),
  audit_verdict_matched: z.object({ value: ratio }),
  audit_completed: z.object({ value: ratio }),
  audit_completion_ms: z.object({ med: duration, 'p(95)': duration, 'p(99)': duration }),
}).parse(loadReport.data.metrics)
const evaluation = z.object({
  split: z.literal('held-out'),
  total: count, precision: ratio.nullable(), recall: ratio.nullable(), reviewCoverage: ratio.nullable(),
  cases: z.array(z.object({
    expected: z.object({ confirmedPolicies: z.array(z.string()) }),
    observed: z.object({ confirmedPolicies: z.array(z.string()) }),
  })),
}).parse(evaluationReport.data)
if (evaluation.cases.length !== evaluation.total ||
    loadMetrics.audit_completed.value !== 1 || loadMetrics.audit_verdict_matched.value !== 1 ||
    loadMetrics.dropped_iterations.count !== 0 || loadMetrics.http_req_failed.value !== 0) {
  throw new Error('Benchmark artifacts do not describe a complete, successful workload')
}
const criticalMisses = evaluation.cases.reduce((total, { expected, observed }) => total +
  expected.confirmedPolicies.filter(id => baselinePolicy.rules[id]?.severity === 'critical' &&
    !observed.confirmedPolicies.includes(id)).length, 0)
const { precision, recall, reviewCoverage } = evaluation
const f1 = precision === null || recall === null ? null :
  precision + recall === 0 ? 0 : 2 * precision * recall / (precision + recall)
const latency = loadMetrics.audit_completion_ms
const metrics = {
  completed: loadMetrics.iterations.count, throughput: loadMetrics.iterations.rate,
  p50: latency.med, p95: latency['p(95)'], p99: latency['p(99)'],
  precision, recall, f1, reviewCoverage, criticalMisses, labelledCases: evaluation.total,
}
const benchmarkConfig = {
  label: loadPath || evaluationPath ? 'Imported benchmark' : 'Local synthetic baseline',
  workload: 'Safe-call k6 run and separate held-out evaluation',
  loadSha256: loadReport.hash, evaluationSha256: evaluationReport.hash,
  ...(loadPath || evaluationPath ? {} : {
    measuredOn: '2026-12-04', seed: 20261204, scheduledRate: 25, durationSeconds: 30,
    environment: 'Windows x64 · Node 24.19.0 · PostgreSQL 18.7 · k6 2.4.0',
  }),
}
const hash = sha256(loadReport.hash + evaluationReport.hash)
const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`
const connection = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL
if (!connection) throw new Error('Set DATABASE_URL or MIGRATION_DATABASE_URL')
const pool = createPool(connection)
try {
  const { rowCount } = await pool.query(
    `INSERT INTO audit_private.benchmark_runs(id, config, metrics) VALUES ($1,$2,$3)
     ON CONFLICT (id) DO NOTHING`, [id, JSON.stringify(benchmarkConfig), JSON.stringify(metrics)])
  console.log(rowCount ? 'Recorded benchmark imported.' : 'Recorded benchmark already exists.')
} finally {
  await pool.end()
}
