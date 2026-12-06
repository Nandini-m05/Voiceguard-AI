import { auditCall, engineVersion } from '../engine/audit-call.js'
import { syntheticProvenance } from '../cli/synthetic-fixtures.js'
import { environment, quality, timer } from './metrics.js'
import { createWorkload } from './workload.js'

export async function runCore(options) {
  const workload = await createWorkload(options)
  const warmup = await createWorkload({ ...options, count: 250 })
  for (const record of warmup) {
    auditCall(record.call, { provenance: syntheticProvenance(record.call) })
  }
  const latency = timer()
  const scores = quality()
  let maxEvents = 0
  const start = performance.now()
  for (const record of workload) {
    const provenance = syntheticProvenance(record.call)
    maxEvents = Math.max(maxEvents, record.call.events.length)
    const before = performance.now()
    const audit = auditCall(record.call, { provenance })
    latency.record(performance.now() - before)
    scores.record(record.expected, audit.verdict, audit.findings.filter(item => item.severity !== 'review')
      .map(item => item.policyId))
  }
  const elapsedMs = performance.now() - start
  const result = scores.summary(options.count)
  const engineMs = latency.summary()
  const accepted = result.matched === options.count && !result.criticalFalseNegatives && engineMs.p95 <= 50
  return {
    mode: 'core', environment: environment(), engineVersion, ...options, warmupCalls: 250, maxEvents,
    elapsedMs, completed: options.count, completedPerSecond: options.count * 1000 / elapsedMs,
    processPeakRssKiB: process.resourceUsage().maxRSS, latencyMs: { engine: engineMs },
    quality: result, targets: { engineP95Ms: 50 }, accepted,
  }
}
