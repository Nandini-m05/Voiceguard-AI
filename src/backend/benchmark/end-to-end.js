import { setTimeout as delay } from 'node:timers/promises'
import { createPool } from '../db/database.js'
import { environment, quality, timer } from './metrics.js'
import { httpClient, verifyHttpInvariants, waitForJob } from './http.js'
import { createWorkload } from './workload.js'

async function databaseDiagnostics(connection) {
  if (!connection) return null
  const db = createPool(connection)
  const roundTrip = timer()
  try {
    const { rows: [row] } = await db.query('SHOW server_version')
    for (let index = 0; index < 25; index += 1) {
      const start = performance.now()
      await db.query('SELECT 1')
      roundTrip.record(performance.now() - start)
    }
    return { version: row.server_version, selectOneMs: roundTrip.summary() }
  } finally {
    await db.end()
  }
}

export async function runEndToEnd(options, connection) {
  const { url, token, agentId, dbUrl } = connection
  if (!url || !token || !agentId) throw new Error('Set VG_BENCH_URL, VG_BENCH_TOKEN and VG_BENCH_AGENT')
  const request = httpClient({ url, token })
  const readiness = await request('/ready')
  const diagnostics = await databaseDiagnostics(dbUrl)
  const workload = (await createWorkload(options))[Symbol.iterator]()
  const counters = Object.fromEntries(['ack', 'completion', 'queue', 'engine', 'processing', 'overhead', 'startLag']
    .map(label => [label, timer()]))
  const scores = quality()
  let index = 0, completed = 0, firstStart = Infinity, lastStart = 0
  let failures = 0
  const errorSamples = []
  const started = performance.now()

  async function consumer() {
    for (let next = workload.next(); !next.done; next = workload.next()) {
      const ordinal = index++
      const scheduled = started + (options.rate ? ordinal * 1000 / options.rate : 0)
      try {
        const pause = scheduled - performance.now()
        if (pause > 1) await delay(pause)
        const before = performance.now()
        firstStart = Math.min(firstStart, before)
        lastStart = Math.max(lastStart, before)
        if (options.rate) counters.startLag.record(Math.max(0, before - scheduled))
        const call = { ...next.value.call, agentId }
        const { body } = await request('/api/v1/calls', { method: 'POST', data: call, accepted: [202] })
        counters.ack.record(performance.now() - before)
        const job = await waitForJob(request, body.jobId, before + 30000, options.pollMs)
        counters.completion.record(performance.now() - before)
        for (const [key, value] of [
          ['queue', job.queueMs], ['engine', job.engineMs], ['processing', job.processingMs],
          ['overhead', Math.max(0, job.processingMs - job.engineMs)],
        ]) {
          if (!Number.isFinite(value) || job.engineMs == null) throw new Error('Missing timing telemetry')
          counters[key].record(value)
        }
        scores.record(next.value.expected, job.verdict, job.confirmedPolicies)
        completed += 1
      } catch (error) {
        failures += 1
        if (errorSamples.length < 5) errorSamples.push(error.message)
      }
    }
  }
  await Promise.all(Array.from({ length: options.concurrency }, consumer))
  const elapsedMs = performance.now() - started
  const measuredArrivalRate = options.count > 1 ? (options.count - 1) * 1000 / (lastStart - firstStart) : null
  const completedPerSecond = completed * 1000 / elapsedMs
  const sustainedTargetPassed = options.rate === 25 ?
    completedPerSecond >= 25 * 0.99 && counters.startLag.summary().p95 <= 100 : null
  const result = scores.summary(completed)
  const runtime = await request('/api/v1/benchmark/runtime', { accepted: [200, 403, 404] })
  let invariants = []
  let invariantFailure = null
  if (options.verify) {
    try {
      invariants = await verifyHttpInvariants(request, agentId)
    } catch (error) {
      invariantFailure = error.code === 'ERR_ASSERTION' ? 'Invariant assertion failed' : error.message
    }
  }
  return {
    mode: 'end-to-end', engineVersion: readiness.body.engineVersion, environment: environment(),
    ...options, completed, failures, errorSamples, elapsedMs, measuredArrivalRate,
    completedPerSecond, clientPeakRssKiB: process.resourceUsage().maxRSS,
    apiWorkerPeakRssKiB: runtime.body.peakRssKiB ?? null,
    latencyMs: Object.fromEntries(Object.entries(counters).map(([key, value]) => [key, value.summary()])),
    database: diagnostics, quality: result, invariants, invariantFailure,
    targets: { sustainedCallsPerSecond: options.rate === 25 ? 25 : null, sustainedTargetPassed },
    accepted: completed === options.count && result.matched === completed && !result.criticalFalseNegatives && !invariantFailure &&
      sustainedTargetPassed !== false,
  }
}
