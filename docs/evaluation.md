# Synthetic evaluation

All inputs are invented. Sample scenarios are for development, reproduction, and load generation. Held-out scenarios are maintained in a separate directory and are used for evaluation. Each directory contains input recipes in scenarios.json and independently authored expectation records in labels.json. Labels describe the policy and event chronology and are never set from audit output. Freeze the held-out split for a comparison. After tuning to a held-out example, use a new holdback for an unbiased estimate.

## Engine and simulator

```sh
npm ci
npm test
npm run --silent evaluate -- --split sample
npm run --silent evaluate -- --split held-out --diagnostics
npm run --silent simulate -- --seed 41204 --count 1000 --category safe > load.ndjson
```

Use PowerShell 7 or another shell that writes redirected output as UTF-8. Use npm.cmd if required by the Windows script execution policy. The simulator emits one raw JSON payload per line, with no labels or trusted manifest. The in-process evaluation adapter issues synthetic attestations. Untrusted-event recipes carry omitted attestations internally. The raw HTTP output deliberately leaves authentication to the target integration.

Categories are safe, violation, ambiguous, incomplete, missing, conflicting, duplicate, adversarial, unicode, and multilingual. The seed controls the shuffle for each round and the position and wording of a benign customer turn. The generator preserves the ordering required by the authored label, except in explicit conflicting-order recipes. The count is logical calls. Duplicate recipes emit the same call twice, so a mixed workload can have more output lines than requested calls. Different seed and index values produce different call IDs. Use a fresh seed or disposable data for each external run.

A label can require a verdict, confirmed policy IDs, review reason codes, or a contract rejection code. REJECTED is a validation outcome outside the three engine verdicts. Evaluation counts a ground-truth violation that receives REVIEW_REQUIRED as a missed confirmation. Precision and recall count confirmed policy IDs per case and return null when the denominator is zero. The held-out French threat is diagnostic. Its independent label is FAIL/P03 and the current engine is expected to route it to review. The report includes it in precision and recall when diagnostics are requested. A diagnostic mismatch does not change the acceptance exit code. Review coverage includes all attempted cases in its denominator, including rejected inputs. These small datasets provide regression evidence. They cannot estimate production detection quality.

## Supertest and PostgreSQL

The local integration suite runs the Express application and worker against an actual PostgreSQL instance. See [backend setup](backend.md) for `npm run test:integration`. The additional external suite uses Supertest against a running deployment and pg with a read-only connection. Run `npm run test:external` when that disposable deployment is available. Missing configuration fails setup explicitly. `npm test` is the self-contained engine and simulator suite.

| Environment variable | Value |
|---|---|
| VG_EVAL_API_URL | Base URL of the disposable service, without a trailing slash |
| VG_EVAL_DATABASE_URL | Read-only PostgreSQL DSN with access to the audit tables |
| VG_EVAL_TOKEN | Token authorized for synthetic ingestion and reviewer writes |
| VG_EVAL_AGENT_ID | Agent registered for the synthetic integration |

The adapter assumes `GET /ready`, `POST /api/v1/calls` with a string jobId and 200/202 on acceptance/retry, `GET /api/v1/jobs/:id` with status completed or failed at terminal state, and `POST /api/v1/audits/:id/reviews` with outcome and reason and HTTP 201 on append. The database contract is the proposed private schema with calls.external_call_id and agent_id, audit_jobs.call_id, audit_results.job_id, and review_decisions.result_id, reason and outcome. The application must control trusted event authorization. Tests submit synthetic rows through HTTP and leave them in the disposable deployment for inspection. The SQL verifies one call/job/result, and compares the original result before and after the persisted review.

## k6 load test

Install k6 on the test runner. Generate enough fresh safe calls for the configured rate and duration. The default requests 25 arrivals per second for 30 seconds. The script fails on replayed call IDs, exhausted input, incomplete submissions, unexpected stored verdicts, or dropped iterations. It reports acknowledgement latency separately from elapsed time through durable job completion. Keep the dataset path absolute or relative to the script directory.

```sh
k6 run -e VG_LOAD_DATASET=../../load.ndjson --summary-export=load-summary.json tests/load/ingestion.k6.js
```

Supply VG_EVAL_API_URL, VG_EVAL_TOKEN, and VG_EVAL_AGENT_ID via the environment. The token needs ingestion and audit read access. Authorize the complete safe scenario event stream, including identity verification and disclosure. Optional controls are VG_LOAD_RATE, VG_LOAD_DURATION, and VG_LOAD_VUS. Run against a disposable synthetic target and size its REQUESTS_PER_MINUTE for submissions, job polling, and audit reads. The measured completion latency includes job polling. Record the seed, target revision, environment, runtime versions, workload settings and dropped iterations with results. Use a fresh seed or a disposable database for each run. Duplicate submissions have their own integration tests.
