# Phase 2 backend

The Express process uses PostgreSQL for ingestion, jobs, results and reviewer decisions. The same process runs bounded worker loops. The audit engine remains a pure module. This is a single-tenant service with source-scoped ingestion credentials.

## Local setup

1. Start PostgreSQL 15 or newer on loopback and create a disposable database. Copy .env.example to .env. Set DATABASE_URL and, when using separate roles, MIGRATION_DATABASE_URL. Use verified PostgreSQL TLS outside loopback.
2. Generate a separate token per principal with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Enter the full VG_AUTH_KEYS JSON array on one line in the private .env file. A principal has id, token and roles (ingest, reader, reviewer and/or admin). An ingest principal also requires an ingest object with agentId, integrationId, an events array of the structured event types it is allowed to attest, and a completeCoverage boolean. Grant complete coverage only to a producer that can attest a complete serialized call. Reader, reviewer and admin have global read access. Reviewer and admin can append decisions. Admin can publish policies and run enabled simulations.
3. Run the commands below. Agent registration is idempotent and rejects reassignment to a different integration. To enable the built-in simulator locally, register synthetic-agent with synthetic-gateway and set SIMULATIONS_ENABLED=true. Production rejects this setting.

```sh
npm ci
npm run db:migrate
npm run db:agent -- synthetic-agent synthetic-gateway
npm start
```

Example VG_AUTH_KEYS entry shape, with a placeholder that must be replaced by a generated token.

```json
{
  "id": "local-integration",
  "token": "<new-random-token>",
  "roles": ["ingest"],
  "ingest": {
    "agentId": "synthetic-agent",
    "integrationId": "synthetic-gateway",
    "events": ["CALL_STARTED", "CALL_ENDED", "IDENTITY_VERIFIED", "SENSITIVE_DISCLOSURE"],
    "completeCoverage": true
  }
}
```

Keep tokens at the integration boundary and configure bearer authentication behind TLS for deployments. If using a distinct runtime role, grant USAGE on audit_private, SELECT on the tables and view in that schema, INSERT on calls, audit_jobs, audit_results, findings, policies and review_decisions, UPDATE only on audit_jobs and active_policy, and USAGE on the result identity sequence. Keep the runtime role separate from table ownership and migration credentials. Raw normalized payloads are stored privately to replay audits. This phase is for synthetic data and has no real-customer retention workflow.

## API

| Route | Behavior |
|---|---|
| GET /health, GET /ready | Liveness and migration/database readiness |
| POST /api/v1/calls | Raw call JSON and 202 for a new job, 200 for an identical retry, 409 for conflicting payloads |
| POST /api/v1/calls/batch | JSON object with a bounded calls array, 207 with per-item outcomes. Each item is committed independently |
| GET /api/v1/jobs/:id | Pending, running, completed or failed and a durable audit ID when complete. Ingest-only credentials see jobs for their agent |
| GET /api/v1/audits | Newest first, with limit and after plus verdict, agentId, severity, policyVersion, from and to filters |
| GET /api/v1/audits/:id | Result, redacted timeline, findings, and up to 20 most recent review decisions |
| GET /api/v1/metrics | Daily UTC totals within a half-open date window, up to 31 days, with optional agentId |
| GET /api/v1/policies | Version registry with limit and after, and the current engine's rule catalog |
| POST /api/v1/policies | Publish immutable version, with maxFindings from 1 to 50 and optional activate. Rule semantics are fixed by the engine |
| POST /api/v1/audits/:id/reviews | Append outcome and reason, while preserving the original result |
| POST /api/v1/audits/:id/re-audit | Admin-only. Submit a different existing policyVersion. Returns 202 for a new audit or 200 for an existing audit identity |
| POST /api/v1/simulations | Development-only admin operation for a seed, count and category. Returns individual job outcomes |

The API assigns request IDs, excludes raw user values from logs, applies a per-process IP rate limit, and validates the configured CORS origin. URLs and credential secrets must stay outside tracked files. New calls pin the active policy and engine version. Ingestion retries return the original job, including after a policy change or re-audit. A re-audit replays the same stored payload and provenance, with one job per call, policy version and engine version. Workers claim jobs for their engine version. Keep a compatible worker available until its queue drains during a rollout.

See [Backend reliability verification](reliability.md) for the concurrency guarantees, tested failure paths, and operational limits.

## Verification

Set VG_TEST_DATABASE_URL to a local database connection with permission to create a transient test database. The integration suite creates and drops a randomly named database and exercises the actual Express app, migrations, worker and PostgreSQL. Use an isolated developer cluster.

```sh
npm test
npm run test:integration
npm run --silent audit:sample
npm run --silent evaluate -- --split held-out --diagnostics
```

The standalone deployment contract and k6 workload are covered in [Synthetic evaluation](evaluation.md).
