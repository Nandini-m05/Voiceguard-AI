import { transaction } from '../db/database.js'
import { engineVersion } from '../engine/audit-call.js'

async function lockJob(db, id) {
  await db.query('SELECT id FROM audit_private.audit_jobs WHERE id = $1 FOR UPDATE', [id])
}

export function createJobRepository(pool) {
  return {
    async claim({ batchSize, leaseMs, maxAttempts, retryBaseMs }) {
      return transaction(pool, async db => {
        await db.query(
          `WITH expired AS (
             SELECT id FROM audit_private.audit_jobs
              WHERE status = 'running' AND lease_until <= clock_timestamp() AND engine_version = $4
              ORDER BY lease_until, id LIMIT $1 FOR UPDATE SKIP LOCKED
           )
           UPDATE audit_private.audit_jobs j
              SET status = CASE WHEN attempts >= $2 THEN 'failed' ELSE 'pending' END,
                  next_attempt_at = clock_timestamp() +
                    ($3::double precision * power(2, GREATEST(attempts - 1, 0))) * interval '1 millisecond',
                  lease_until = NULL, claim_token = NULL, error_code = 'LEASE_EXPIRED'
             FROM expired WHERE j.id = expired.id`, [batchSize, maxAttempts, retryBaseMs, engineVersion])
        await db.query(
          `WITH exhausted AS (
             SELECT id FROM audit_private.audit_jobs
              WHERE status = 'pending' AND engine_version = $1 AND attempts >= $2
              ORDER BY next_attempt_at, id LIMIT $3 FOR UPDATE SKIP LOCKED
           )
           UPDATE audit_private.audit_jobs j SET status = 'failed', error_code = 'RETRY_LIMIT_REACHED'
             FROM exhausted WHERE j.id = exhausted.id`, [engineVersion, maxAttempts, batchSize])
        const { rows } = await db.query(
          `WITH eligible AS (
             SELECT id FROM audit_private.audit_jobs
              WHERE status = 'pending' AND next_attempt_at <= clock_timestamp()
                AND engine_version = $3 AND attempts < $4
              ORDER BY next_attempt_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
           ), claimed AS (
             UPDATE audit_private.audit_jobs j
                SET status = 'running', attempts = attempts + 1, claim_token = gen_random_uuid(),
                    claimed_at = clock_timestamp(), finished_at = NULL,
                    lease_until = clock_timestamp() + $2::double precision * interval '1 millisecond',
                    error_code = NULL
               FROM eligible WHERE j.id = eligible.id
             RETURNING j.id, j.call_id, j.claim_token, j.policy_version, j.engine_version
           )
           SELECT claimed.*, c.payload, c.provenance, p.max_findings
             FROM claimed JOIN audit_private.calls c ON c.id = claimed.call_id
             JOIN audit_private.policies p ON p.version = claimed.policy_version`,
          [batchSize, leaseMs, engineVersion, maxAttempts])
        return rows
      })
    },
    async complete(job, audit, engineMs = null) {
      return transaction(pool, async db => {
        // Evaluate the lease after acquiring the row lock, even if the lock wait
        // did not produce a new row version for PostgreSQL to recheck.
        await lockJob(db, job.id)
        // The guarded transition and all result writes commit or roll back together.
        const { rowCount } = await db.query(
          `UPDATE audit_private.audit_jobs SET status = 'completed', lease_until = NULL, claim_token = NULL
            WHERE id = $1 AND claim_token = $2 AND status = 'running'
              AND lease_until > clock_timestamp() AND policy_version = $3 AND engine_version = $4`,
          [job.id, job.claim_token, audit.policyVersion, audit.engineVersion])
        if (!rowCount) return false
        const { rows: [result] } = await db.query(
          `INSERT INTO audit_private.audit_results
            (job_id, verdict, policy_version, engine_version, provenance_hash, finding_count, findings_truncated, engine_ms)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [job.id, audit.verdict, audit.policyVersion, audit.engineVersion,
            audit.provenanceHash, audit.findingCount, audit.findingsTruncated, engineMs])
        const findings = audit.findings.map((item, position) => ({
          finding_id: item.findingId, position, policy_id: item.policyId, severity: item.severity,
          event_sequences: item.eventSequences, reason_code: item.reasonCode,
          explanation: item.explanation, evidence: item.evidence,
        }))
        await db.query(
          `INSERT INTO audit_private.findings
            (result_id, finding_id, position, policy_id, severity, event_sequences, reason_code, explanation, evidence)
           SELECT $1, finding_id, position, policy_id, severity, event_sequences, reason_code, explanation, evidence
             FROM jsonb_to_recordset($2::jsonb) AS f(finding_id text, position smallint, policy_id text,
               severity text, event_sequences integer[], reason_code text, explanation text, evidence jsonb)`,
          [result.id, JSON.stringify(findings)])
        await db.query('UPDATE audit_private.audit_jobs SET finished_at = clock_timestamp() WHERE id = $1', [job.id])
        return true
      })
    },
    async retry(job, { maxAttempts, retryBaseMs }) {
      return transaction(pool, async db => {
        await lockJob(db, job.id)
        const { rowCount } = await db.query(
        `UPDATE audit_private.audit_jobs
            SET status = CASE WHEN attempts >= $3 THEN 'failed' ELSE 'pending' END,
                next_attempt_at = clock_timestamp() +
                  ($4::double precision * power(2, GREATEST(attempts - 1, 0))) * interval '1 millisecond',
                claim_token = NULL, lease_until = NULL, error_code = 'AUDIT_PROCESSING_ERROR'
          WHERE id = $1 AND claim_token = $2 AND status = 'running' AND lease_until > clock_timestamp()`,
        [job.id, job.claim_token, maxAttempts, retryBaseMs])
        return rowCount === 1
      })
    },
  }
}
