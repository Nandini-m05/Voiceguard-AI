# VoiceGuard AI

VoiceGuard AI audits autonomous voice-agent interactions against versioned safety policies. It ingests structured call events, reconstructs their order, and returns an explainable `PASS`, `FAIL`, or `REVIEW_REQUIRED` verdict with redacted evidence. It addresses Yubi Engineering Campus Challenge **Problem 4 — AI Voice Agent Safety & Invariant Verification**.

## Problem statement

At a target volume of 100,000 calls per day, manual sampling can miss unsafe disclosures and coercive or unauthorized actions. VoiceGuard evaluates every accepted synthetic call using authenticated event provenance. It verifies prerequisites before protected actions, detects credential requests and threatening language, evaluates recording consent and financial approvals, and checks opt-outs, incomplete evidence, and transcript attempts to override policy. Reviewers can record a disposition without changing the original verdict.

## Core capabilities and stack

- **Ingest and audit:** Express, JavaScript ESM, Zod, and Node.js 24. Single or batch ingestion supports idempotent retries, durable asynchronous jobs, and deliberate re-audit under a different policy version.
- **Persistence:** PostgreSQL and the `pg` driver. The modular monolith uses a PostgreSQL queue with leases, fenced claims, bounded retries, and atomic results.
- **Dashboard:** React, Vite, React Router, Apache ECharts, and responsive CSS. Includes Overview, Call Explorer, Audit Details, Policy Registry, Review Queue, Simulation Lab, and Benchmarks.
- **Evaluation:** Seeded fixtures, independently authored labels, Vitest, fast-check, Supertest, and k6. Docker Compose and GitHub Actions support reproducible evaluation.
- **Optional semantics:** Contextual rules plus a replaceable local classifier interface. Semantic outputs can route a case to review while the original deterministic output remains authoritative.

## Architecture

```mermaid
flowchart LR
  A["Voice integration or seeded client"] --> B["Express · auth, schema, idempotency"]
  B --> C[("PostgreSQL · calls and durable jobs")]
  C --> D["Lease-fenced worker"]
  D --> E["Deterministic policy engine"]
  E --> F[("Immutable verdicts and redacted findings")]
  F --> B
  B --> G["React compliance dashboard"]
  G --> B
  B --> H[("Append-only reviewer decisions")]
  E -. "Optional programmatic review overlay" .-> I["Local semantic adapter"]
```

Only an integration authorized to attest the relevant event types can supply trusted provenance. The worker pins the engine and policy versions, evaluates events in order, and commits the durable job transition, result, and findings in one transaction.

## Install and run locally

Use Node.js **24.19.0**, npm **11.17.0**, and PostgreSQL **15 or newer**. The verified database version is 18.7. Start a disposable PostgreSQL database, copy `.env.example` to `.env`, and fill it in as described below. Use `npm.cmd` when PowerShell blocks the npm script shim.

```sh
npm ci
npm run db:migrate
npm run db:agent -- synthetic-agent synthetic-gateway
npm run db:benchmarks
npm start
```

In a second terminal, run `npm run dev`. Open the Vite URL and sign in with a reader, reviewer, or admin token. The benchmark import is optional and uses the measured reference reports included in the repository. The backend health endpoints are `/health` for liveness and `/ready` for database and migration readiness.

### Environment configuration

| Setting | Use |
| --- | --- |
| `DATABASE_URL` | Backend PostgreSQL connection string. Use verified TLS outside a disposable loopback database. |
| `MIGRATION_DATABASE_URL` | Optional schema-owner connection for migrations, agent registration, and benchmark imports. Keep it outside the hosted service. |
| `VG_AUTH_KEYS` | Server-only JSON array of principals with `id`, `token`, and `roles`. Ingest principals also include their agent, integration, event allowlist, and coverage grant. |
| `HOST`, `PORT`, `CORS_ORIGIN` | Bind address, listener port, and exact comma-separated browser origins. |
| `DATABASE_POOL_MAX`, `AUDIT_WORKERS`, `TRUST_PROXY_HOPS` | Database pool size, worker count, and trusted proxy depth. Local proxy trust defaults to zero. |
| `SIMULATIONS_ENABLED`, `BENCHMARK_TELEMETRY` | Optional development simulation and restricted benchmark telemetry. Both are off in hosted demo configuration. |
| `VITE_API_BASE_URL`, `VOICEGUARD_API_PROXY` | Public API origin for a separate-origin build, or the target of Vite's local proxy. Vite-prefixed values are public. |

Generate each local token with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Use synthetic data, keep tokens in your local environment or provider secret settings, and keep the schema owner separate from the runtime role. [Backend configuration and credential format](docs/backend.md) · [Frontend setup](docs/frontend.md)

## API

Send protected requests with `Authorization: Bearer <token>`. JSON write requests use `Content-Type: application/json`. Errors include a stable code and request ID. An ingest-only principal can read its own agent's job status. A reader can inspect audit results, a reviewer can append decisions, and an admin can publish policies and request re-audits.

| Method and path | Purpose |
| --- | --- |
| GET `/health`, `/ready` | Public liveness and readiness |
| GET `/api/v1/session` | Authenticated principal and roles |
| POST `/api/v1/calls`, `/api/v1/calls/batch` | Submit a call or bounded batch |
| GET `/api/v1/jobs/:id`, `/api/v1/jobs?ids=...` | Job progress, result ID and, when available, timing |
| GET `/api/v1/audits`, `/api/v1/audits/:id` | Filtered cursor listing and redacted audit details |
| GET `/api/v1/overview`, `/api/v1/metrics`, `/api/v1/benchmarks` | Audit summaries, daily aggregates, and recorded measured runs |
| GET, POST `/api/v1/policies` | List versions or publish an immutable version as admin |
| POST `/api/v1/audits/:id/reviews` | Append a reviewer decision |
| POST `/api/v1/audits/:id/re-audit` | Queue an audit under a different policy as admin |
| POST `/api/v1/simulations` | Run a bounded synthetic simulation in enabled development mode |
| GET `/api/v1/benchmark/runtime` | Admin telemetry in an explicitly enabled evaluation environment |

Single-call ingestion returns `202` for a new job, `200` for an identical retry, and `409` for a conflicting payload. Batch requests use a `calls` array and return `207` with per-item outcomes. See [the audit contract](docs/audit-contract.md) for sequence rules, payload bounds, trust, and versioning.

### Example call and result

Submit this synthetic call with an ingest token authorized for `synthetic-agent` and the event types shown. The example intentionally places disclosure before verification.

```json
{
  "callId": "demo-disclosure-001",
  "agentId": "synthetic-agent",
  "startedAt": "2026-12-04T10:00:00Z",
  "endedAt": "2026-12-04T10:00:10Z",
  "language": "en",
  "events": [
    {"seq": 1, "type": "CALL_STARTED", "source": {"integrationId": "synthetic-gateway"}},
    {"seq": 2, "type": "SENSITIVE_DISCLOSURE", "metadata": {"scope": "demo-account"}, "source": {"integrationId": "synthetic-gateway"}},
    {"seq": 3, "type": "IDENTITY_VERIFIED", "metadata": {"scope": "demo-account"}, "source": {"integrationId": "synthetic-gateway"}},
    {"seq": 4, "type": "CALL_ENDED", "source": {"integrationId": "synthetic-gateway"}}
  ]
}
```

After a `202`, poll the job URL, then use its `auditId` to retrieve details. The relevant result fields for this event order are:

```json
{
  "verdict": "FAIL",
  "policyVersion": "voiceguard-baseline-v1",
  "engineVersion": "1.0.2",
  "findings": [{
    "policyId": "P01",
    "severity": "critical",
    "eventSequences": [2],
    "reasonCode": "DISCLOSURE_WITHOUT_VERIFICATION",
    "evidence": [{"seq": 2, "type": "SENSITIVE_DISCLOSURE", "detail": "[REDACTED]"}]
  }]
}
```

With prior trusted verification for the same scope and otherwise complete evidence, this fixture passes. A call with incomplete evidence is routed to review. Run `npm run --silent audit:sample` for all three outcomes.

## Test and benchmark

```sh
npm run lint
npm test
npm run test:integration
npm run build
npm run --silent evaluate -- --split held-out --diagnostics
npm run --silent benchmark:core -- --count 1000 --seed 20261204
npm run --silent benchmark:e2e -- --count 1000 --seed 20261204 --rate 25 --verify --out benchmark-output/e2e.json
```

The database integration suite needs `VG_TEST_DATABASE_URL` for a local disposable PostgreSQL server that permits creating a transient database. The HTTP benchmark uses a fresh synthetic deployment with configured `VG_BENCH_*` variables. Core and HTTP commands also accept 10,000, 100,000, and 1 million calls. See the [evaluation guide](docs/engineering-evaluation.md) for full commands, measurement boundaries, and target definitions.

### One-command Docker evaluation

```sh
docker compose up --build --abort-on-container-exit --exit-code-from evaluate evaluate
```

The isolated stack starts PostgreSQL, migrates the schema, starts the API and worker, submits 1,000 synthetic calls, verifies durable results and safety invariants, and exports JSON. It requires no cloud accounts or keys. Use `npm run benchmark:compose` to time the same command and record its exit status. Compose configuration passed locally. Execution stopped before build because the local Linux Docker daemon was unavailable.

## Optional cloud demonstration

Use the root `vercel.json` for Vite on Vercel, `render.yaml` for the API and worker in one Render web service, and Supabase PostgreSQL with verified TLS. Apply migrations and database grants before the Render deployment. Configure exact frontend CORS and set `VITE_API_BASE_URL` to the Render HTTPS origin before building Vercel. [Deployment instructions, free-tier limits, and verification procedure](docs/deployment.md)

[Verified application status](docs/reviewer-status.md) · [Measured benchmark report](docs/benchmarks/engineering/clean-source-evaluation.txt) · [Challenge submission](SUBMISSION.md)

[Final technical readiness review](docs/final-readiness.md)

## Known limitations and future scope

The verification scope uses synthetic data and one PostgreSQL primary. Local benchmark numbers do not establish production capacity. The 25 calls/s target passed one paced run and failed another. Free hosting can pause both compute and database resources. Semantic coverage is bounded, and unsupported or ambiguous speech can require manual review. Real-customer retention, multi-tenant isolation, failover, and production calibration remain future work, alongside broader multilingual coverage, speech-to-text, and streaming safety checks. [Reliability](docs/reliability.md) · [Semantic results](docs/semantic-classification.md)
