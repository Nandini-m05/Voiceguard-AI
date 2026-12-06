import { HttpError } from '../api/errors.js'
import { transaction } from '../db/database.js'

export function createAuditRepository(pool) {
  return {
    async list({ after, limit, verdict, agentId, severity, policyVersion, from, to, callId, reviewed }) {
      const { rows } = await pool.query(
        `SELECT r.id, r.ordinal AS cursor, r.verdict, r.policy_version AS "policyVersion",
                r.engine_version AS "engineVersion", r.audited_at AS "auditedAt",
                c.external_call_id AS "callId", c.agent_id AS "agentId",
                EXISTS (SELECT 1 FROM audit_private.review_decisions d WHERE d.result_id = r.id) AS reviewed
           FROM audit_private.audit_results r
           JOIN audit_private.audit_jobs j ON j.id = r.job_id
           JOIN audit_private.calls c ON c.id = j.call_id
          WHERE ($1::bigint IS NULL OR r.ordinal < $1)
            AND ($2::text IS NULL OR r.verdict = $2)
            AND ($3::text IS NULL OR c.agent_id = $3)
            AND ($4::text IS NULL OR EXISTS (
              SELECT 1 FROM audit_private.findings f WHERE f.result_id = r.id AND f.severity = $4))
            AND ($5::text IS NULL OR r.policy_version = $5)
            AND ($6::timestamptz IS NULL OR r.audited_at >= $6)
            AND ($7::timestamptz IS NULL OR r.audited_at < $7)
            AND ($9::text IS NULL OR starts_with(c.external_call_id, $9))
            AND ($10::boolean IS NULL OR $10 = EXISTS (
              SELECT 1 FROM audit_private.review_decisions d WHERE d.result_id = r.id))
          ORDER BY r.ordinal DESC LIMIT $8`,
        [after, verdict, agentId, severity, policyVersion, from, to, limit + 1, callId, reviewed])
      return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].cursor : null }
    },
    async detail(id) {
      const { rows: [result] } = await pool.query(
        `SELECT r.id, r.verdict, r.policy_version AS "policyVersion", r.engine_version AS "engineVersion",
                r.audited_at AS "auditedAt", r.finding_count AS "findingCount",
                r.findings_truncated AS "findingsTruncated", c.external_call_id AS "callId",
                c.agent_id AS "agentId",
                (SELECT jsonb_agg(jsonb_build_object('seq', event->'seq', 'type', event->'type',
                   'at', event->'at',
                   'detail', CASE WHEN event->>'type' IN ('AGENT_MESSAGE', 'CUSTOMER_MESSAGE')
                        AND event->>'text' IN ('Hello.', 'Hi.', 'Thank you.', 'Goodbye.', 'Understood.',
                            'Thanks.', 'I am listening.', 'Never share your OTP.')
                        THEN event->>'text' ELSE '[REDACTED]' END,
                   'trusted', EXISTS (
                      SELECT 1 FROM jsonb_array_elements(c.provenance->'events') a
                       WHERE a->'seq' = event->'seq')) ORDER BY ord)
                 FROM jsonb_array_elements(c.payload->'events') WITH ORDINALITY AS events(event, ord)) AS timeline
           FROM audit_private.audit_results r
           JOIN audit_private.audit_jobs j ON j.id = r.job_id
           JOIN audit_private.calls c ON c.id = j.call_id WHERE r.id = $1`, [id])
      if (!result) return undefined
      const [{ rows: findings }, { rows: reviews }] = await Promise.all([
        pool.query(
          `SELECT finding_id AS "findingId", policy_id AS "policyId", severity,
                  event_sequences AS "eventSequences", reason_code AS "reasonCode", explanation, evidence
             FROM audit_private.findings WHERE result_id = $1 ORDER BY position`, [id]),
        pool.query(
          `SELECT id, reviewer_id AS "reviewerId", outcome, reason, created_at AS "createdAt"
             FROM audit_private.review_decisions WHERE result_id = $1 ORDER BY created_at DESC, id LIMIT 21`, [id]),
      ])
      return { ...result, timeline: result.timeline ?? [], findings,
        reviews: reviews.slice(0, 20), reviewsTruncated: reviews.length > 20 }
    },
    async review(id, reviewerId, { outcome, reason }) {
      const { rows: [row] } = await pool.query(
        `INSERT INTO audit_private.review_decisions (result_id, reviewer_id, outcome, reason)
           SELECT id, $2, $3, $4 FROM audit_private.audit_results WHERE id = $1
           RETURNING id, result_id AS "auditId", reviewer_id AS "reviewerId", outcome, reason, created_at AS "createdAt"`,
        [id, reviewerId, outcome, reason])
      return row
    },
    async metrics({ from, to, agentId }) {
      const { rows } = await pool.query(
        `SELECT day::text, sum(total)::text AS total, sum(passed)::text AS passed,
                sum(failed)::text AS failed, sum(review_required)::text AS "reviewRequired"
           FROM audit_private.daily_metrics
          WHERE day >= $1::date AND day < $2::date AND ($3::text IS NULL OR agent_id = $3)
          GROUP BY day ORDER BY day`, [from, to, agentId])
      return { from, to, days: rows }
    },
    async policies({ after, limit }) {
      const { rows } = await pool.query(
        `SELECT p.version, p.max_findings AS "maxFindings", p.created_at AS "createdAt",
                COALESCE(a.version = p.version, false) AS active
           FROM audit_private.policies p LEFT JOIN audit_private.active_policy a ON a.version = p.version
          WHERE ($1::text IS NULL OR p.version > $1) ORDER BY p.version LIMIT $2`, [after, limit + 1])
      return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].version : null }
    },
    async overview(days) {
      const [{ rows: [summary] }, { rows: agents }, { rows: trend }, { rows: queue }] = await Promise.all([
        pool.query(`SELECT count(*)::text AS total,
          count(*) FILTER (WHERE verdict='PASS')::text AS passed,
          count(*) FILTER (WHERE verdict='FAIL')::text AS failed,
          count(*) FILTER (WHERE verdict='REVIEW_REQUIRED')::text AS "reviewRequired",
          count(*) FILTER (WHERE findings_truncated)::text AS truncated,
          (SELECT count(*)::text FROM audit_private.findings f
           JOIN audit_private.audit_results x ON x.id=f.result_id
           WHERE f.severity='critical' AND x.audited_at >=
            (date_trunc('day',now(),'UTC') - ($1::int-1)*interval '1 day')) AS critical
          FROM audit_private.audit_results
          WHERE audited_at >= (date_trunc('day',now(),'UTC') - ($1::int-1)*interval '1 day')`, [days]),
        pool.query(`SELECT a.id AS "agentId", a.active,
           COALESCE(sum(m.total),0)::text AS total, COALESCE(sum(m.failed),0)::text AS failed,
           COALESCE(sum(m.review_required),0)::text AS "reviewRequired"
          FROM audit_private.agents a LEFT JOIN audit_private.daily_metrics m ON m.agent_id=a.id
            AND m.day >= (now() AT TIME ZONE 'UTC')::date - ($1::int-1)
          GROUP BY a.id ORDER BY sum(m.total) DESC NULLS LAST, a.id LIMIT 100`, [days]),
        pool.query(`WITH days AS (
           SELECT generate_series((now() AT TIME ZONE 'UTC')::date - ($1::int-1),
             (now() AT TIME ZONE 'UTC')::date, interval '1 day')::date AS day
         )
         SELECT d.day::text, COALESCE(sum(m.failed),0)::text AS failed,
           COALESCE(sum(m.review_required),0)::text AS "reviewRequired"
          FROM days d LEFT JOIN audit_private.daily_metrics m ON m.day=d.day
          GROUP BY d.day ORDER BY d.day`, [days]),
        pool.query(`SELECT status, count(*)::text AS count,
          count(*) FILTER (WHERE status='running' AND lease_until <= clock_timestamp())::text AS expired
          FROM audit_private.audit_jobs WHERE status IN ('pending','running','failed') GROUP BY status`),
      ])
      return { summary, agents, trend, queue }
    },
    async benchmarks() {
      const { rows } = await pool.query(
        `SELECT id, config, metrics, created_at AS "importedAt", commit_sha AS "commitSha"
         FROM audit_private.benchmark_runs ORDER BY created_at DESC, id LIMIT 25`)
      return { items: rows }
    },
    async publishPolicy({ version, maxFindings, activate }) {
      return transaction(pool, async db => {
        const { rows: [row] } = await db.query(
          `INSERT INTO audit_private.policies(version, max_findings) VALUES ($1, $2)
           ON CONFLICT (version) DO NOTHING RETURNING version, max_findings AS "maxFindings"`,
          [version, maxFindings])
        if (!row) throw new HttpError(409, 'POLICY_VERSION_EXISTS')
        if (activate) await db.query('UPDATE audit_private.active_policy SET version = $1 WHERE singleton', [version])
        return { ...row, active: activate }
      })
    },
  }
}
