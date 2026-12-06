import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { syntheticGrant } from '../api/config.js'
import { createPool } from '../db/database.js'
import { migrate } from '../db/migrate.js'

const { MIGRATION_DATABASE_URL, VG_BENCH_TOKEN_FILE } = process.env
if (!MIGRATION_DATABASE_URL || !VG_BENCH_TOKEN_FILE || !process.env.DATABASE_URL) {
  throw new Error('Evaluation API requires an isolated database and a token destination')
}
const owner = createPool(MIGRATION_DATABASE_URL)
try {
  await migrate(owner)
  await owner.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='voiceguard_runtime') THEN
        CREATE ROLE voiceguard_runtime LOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='voiceguard_benchmark') THEN
        CREATE ROLE voiceguard_benchmark LOGIN;
      END IF;
    END $$;
    GRANT USAGE ON SCHEMA audit_private TO voiceguard_runtime;
    GRANT SELECT ON ALL TABLES IN SCHEMA audit_private TO voiceguard_runtime;
    GRANT INSERT ON audit_private.calls, audit_private.audit_jobs, audit_private.audit_results,
      audit_private.findings, audit_private.review_decisions, audit_private.policies TO voiceguard_runtime;
    GRANT UPDATE ON audit_private.audit_jobs, audit_private.active_policy TO voiceguard_runtime;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA audit_private TO voiceguard_runtime;
  `)
  await owner.query(`INSERT INTO audit_private.agents(id,integration_id) VALUES($1,$2)
     ON CONFLICT (id) DO NOTHING`, [syntheticGrant.agentId, syntheticGrant.integrationId])
} finally {
  await owner.end()
}
const token = randomBytes(32).toString('hex')
await writeFile(VG_BENCH_TOKEN_FILE, token + '\n', { mode: 0o600 })
process.env.VG_AUTH_KEYS = JSON.stringify([{ id: 'isolated-evaluator', token, roles: ['admin','ingest'],
  ingest: syntheticGrant }])
// The application startup only receives the runtime DSN after privileged setup.
delete process.env.MIGRATION_DATABASE_URL
await import('../server.js')
