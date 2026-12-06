import { engineVersion, canonicalizeCall } from '../engine/audit-call.js'
import { HttpError } from '../api/errors.js'
import { transaction } from '../db/database.js'

const jobFields = `j.id, j.status, j.attempts, j.error_code AS "errorCode",
  r.id AS "auditId", r.verdict,
  CASE WHEN r.id IS NOT NULL THEN ARRAY(
    SELECT DISTINCT f.policy_id FROM audit_private.findings f
     WHERE f.result_id = r.id AND f.severity <> 'review' ORDER BY f.policy_id
  ) END AS "confirmedPolicies",
  r.engine_ms AS "engineMs",
  EXTRACT(EPOCH FROM (j.claimed_at - j.created_at))::double precision * 1000 AS "queueMs",
  EXTRACT(EPOCH FROM (j.finished_at - j.claimed_at))::double precision * 1000 AS "processingMs"`

export function createCallRepository(pool) {
  return {
    async ingest(input, grant) {
      const { call, inputHash } = canonicalizeCall(input)
      if (grant.agentId !== call.agentId) throw new HttpError(403, 'AGENT_FORBIDDEN')
      const provenance = {
        inputHash,
        completeCoverage: grant.completeCoverage,
        events: call.events.filter(event => event.source?.integrationId === grant.integrationId &&
            grant.events.includes(event.type) && !grant.exclude?.includes(event.seq))
          .map(event => ({ seq: event.seq, integrationId: grant.integrationId })),
      }
      return transaction(pool, async db => {
        const { rowCount: agentCount } = await db.query(
          'SELECT id FROM audit_private.agents WHERE id = $1 AND integration_id = $2 AND active',
          [grant.agentId, grant.integrationId])
        if (!agentCount) throw new HttpError(403, 'AGENT_FORBIDDEN')

        const { rows: [inserted] } = await db.query(
          `INSERT INTO audit_private.calls(agent_id, external_call_id, payload_hash, payload, provenance)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (agent_id, external_call_id) DO NOTHING RETURNING id`,
          [call.agentId, call.callId, inputHash, JSON.stringify(call), JSON.stringify(provenance)])
        if (!inserted) {
          const { rows: [existing] } = await db.query(
            `SELECT c.payload_hash, j.id AS job_id
               FROM audit_private.calls c
               JOIN audit_private.audit_jobs j ON j.call_id = c.id AND j.is_initial
              WHERE c.agent_id = $1 AND c.external_call_id = $2`, [call.agentId, call.callId])
          if (!existing) throw new HttpError(503, 'AUDIT_JOB_UNAVAILABLE')
          if (existing.payload_hash !== inputHash) throw new HttpError(409, 'CALL_PAYLOAD_CONFLICT')
          return { jobId: existing.job_id, duplicate: true }
        }

        const { rows: [job] } = await db.query(
          `INSERT INTO audit_private.audit_jobs(call_id, policy_version, engine_version)
           SELECT $1, version, $2 FROM audit_private.active_policy WHERE singleton
           RETURNING id`, [inserted.id, engineVersion])
        if (!job) throw new HttpError(503, 'ACTIVE_POLICY_UNAVAILABLE')
        return { jobId: job.id, duplicate: false }
      })
    },
    async reaudit(auditId, policyVersion) {
      return transaction(pool, async db => {
        const { rows: [original] } = await db.query(
          `SELECT j.call_id, j.policy_version
             FROM audit_private.audit_results r
             JOIN audit_private.audit_jobs j ON j.id = r.job_id WHERE r.id = $1`, [auditId])
        if (!original) throw new HttpError(404, 'AUDIT_NOT_FOUND')
        if (original.policy_version === policyVersion) throw new HttpError(409, 'POLICY_VERSION_UNCHANGED')
        const { rowCount } = await db.query(
          'SELECT version FROM audit_private.policies WHERE version = $1', [policyVersion])
        if (!rowCount) throw new HttpError(404, 'POLICY_NOT_FOUND')
        const parameters = [original.call_id, policyVersion, engineVersion]
        const { rows: [job] } = await db.query(
          `INSERT INTO audit_private.audit_jobs(call_id, policy_version, engine_version, is_initial)
           VALUES ($1,$2,$3,false) ON CONFLICT (call_id, policy_version, engine_version) DO NOTHING
           RETURNING id`, parameters)
        if (job) return { jobId: job.id, duplicate: false }
        const { rows: [existing] } = await db.query(
          `SELECT id FROM audit_private.audit_jobs
            WHERE call_id = $1 AND policy_version = $2 AND engine_version = $3`, parameters)
        return { jobId: existing.id, duplicate: true }
      })
    },
    async getJob(id, agentId) {
      const { rows: [job] } = await pool.query(
        `SELECT ${jobFields}
           FROM audit_private.audit_jobs j
           JOIN audit_private.calls c ON c.id = j.call_id
           LEFT JOIN audit_private.audit_results r ON r.job_id = j.id
          WHERE j.id = $1 AND ($2::text IS NULL OR c.agent_id = $2)`, [id, agentId])
      return job
    },
    async getJobs(ids, agentId) {
      const { rows } = await pool.query(
        `SELECT ${jobFields}
           FROM audit_private.audit_jobs j JOIN audit_private.calls c ON c.id = j.call_id
           LEFT JOIN audit_private.audit_results r ON r.job_id = j.id
          WHERE j.id = ANY($1::uuid[]) AND ($2::text IS NULL OR c.agent_id = $2)`, [ids, agentId])
      return { items: rows }
    },
  }
}
