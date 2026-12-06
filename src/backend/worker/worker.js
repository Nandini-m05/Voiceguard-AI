import { setTimeout as delay } from 'node:timers/promises'
import { auditCall, engineVersion } from '../engine/audit-call.js'

export function evaluateJob(job) {
  if (job.engine_version !== engineVersion) throw new Error('Pinned engine version unavailable')
  return auditCall(job.payload, {
    provenance: job.provenance,
    policyVersion: job.policy_version,
    policy: { version: job.policy_version, maxFindings: job.max_findings },
  })
}

export async function processBatch(repository, options, logger = console.log) {
  const jobs = await repository.claim(options)
  for (const job of jobs) {
    try {
      const started = performance.now()
      const audit = evaluateJob(job)
      const engineMs = performance.now() - started
      if (!await repository.complete(job, audit, engineMs)) logger({ event: 'audit_claim_stale', jobId: job.id })
    } catch {
      logger({ event: 'audit_processing_failed', jobId: job.id })
      // When the database is unavailable, the lease expiry path recovers the claim.
      try {
        await repository.retry(job, options)
      } catch {
        logger({ event: 'audit_retry_deferred', jobId: job.id })
      }
    }
  }
  return jobs.length
}

export async function runWorker(repository, options, { signal, logger = console.log }) {
  while (!signal.aborted) {
    try {
      if (await processBatch(repository, options, logger)) continue
    } catch {
      logger({ event: 'audit_queue_unavailable' })
    }
    try {
      await delay(options.pollMs, undefined, { signal })
    } catch (error) {
      if (error.name !== 'AbortError') throw error
    }
  }
}
