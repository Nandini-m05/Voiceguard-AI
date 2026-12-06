# VoiceGuard AI final technical review

**Decision:** ready for a controlled local demonstration on synthetic inputs. External engineering submission remains conditional on a successful clean Docker run and a frozen reviewer-accessible revision. The local review does not establish production capacity, regulatory validation, or live-provider behavior.

## Subsystem readiness

| Subsystem | Status | Evidence or remaining condition |
| --- | --- | --- |
| Deterministic engine 1.0.2 | Ready for bounded synthetic evaluation | Sequence, timestamp, trusted scope, consent, verification, policy pinning, verdict precedence, and redacted evidence tests passed. Limited speech coverage remains. |
| Express API and provenance | Ready for a controlled demo | Strict schemas, authenticated agent grants, CORS, role restrictions, duplicate identity and conflict checks exercised end to end. Deployment depends on a trusted upstream event producer. |
| PostgreSQL and worker | Ready on the tested local stack | Real PostgreSQL 18.7 tests verified worker contention, lease expiration and stale fencing, crash/restart recovery, rollback, version affinity, and immutable review history. No production failover test. |
| React dashboard | Ready for a local demo | Desktop and mobile browser checks passed against the production-mode build and real API. Publishing and review were completed in the UI. Re-audit was submitted through the API and inspected in the UI. |
| Optional semantic classifiers | Experimental | Contextual and MobileBERT adapters ran locally against the held-out labels. The default worker remains deterministic. |
| Benchmark harness | Ready for bounded local evaluation | Core and HTTP reports produced with fixture reconciliation and actual timings. The short paced run does not establish sustained production capacity. |
| Docker and CI | External verification outstanding | Compose validation passed. The exact command failed before image build because the Linux Docker daemon was unavailable. GitHub Actions configuration is included, and no remote run was verified. |
| Vercel, Render, Supabase | Configured, hosted verification pending | Production-mode local smoke passed. Provider resources, TLS paths, and free-tier behavior were not exercised. |

## Reproduced defects and corrections

1. The engine could pass a call when the transcript contained an explicit customer opt-out but the structured stream omitted it. It could also pass a recording after a transcript-only consent objection. Regression tests reproduced both false passes. Bounded English cues now create P06 or P04 review findings without modifying trusted opt-out or consent state. A third regression verifies the review cue does not erase a confirmed violation.
2. The call explorer used a SQL pattern for a literal prefix. An underscore matched any character. The parameterized query now uses literal prefix matching, with regression coverage for IDs that differ at that position.
3. An incompatible worker could reap an expired lease from another engine version and exhaust that job. Reaping now applies to the worker's own engine version. Keep a compatible worker until its pinned queue drains after an upgrade.

The original audit remains immutable when review decisions or re-audits are added. Version 1.0.2 identifies the new verdict behavior.

Before correction, the three new unit assertions failed on the previous engine and both focused PostgreSQL regressions failed against the prior review package. The complete suites passed after correction.

## Executed verification

- **148 unit, property, and adversarial tests passed**, across six files.
- **16 real PostgreSQL integration tests passed**, including database concurrency and the added regressions.
- **2 separate-server Supertest checks passed.**
- Lint, production build, and both npm dependency audit scopes passed. The npm registry was initially unreachable and succeeded on retry. The final audit reported zero known vulnerabilities in the scanned graphs.
- The production-mode demonstration opened the live dashboard, submitted safe, unsafe and ambiguous calls, inspected redacted evidence, retried a duplicate, reviewed an uncertain call, published and activated a new policy, and re-audited the original call. The final walkthrough used Chromium at 1440 × 1000 and 390 × 844, actual PostgreSQL, and an application role that could not update stored audit results.
- The required Docker command was executed after the benchmark. It exited 1 before building or starting containers. Compose configuration passed independently. The clean-container 180-second target cannot be confirmed on this host.

## Actual benchmark results

Runs used seed 20261204 on Windows x64, Node 24.19.0, an Intel i7-13650HX host with 20 logical CPUs, and PostgreSQL 18.7 for HTTP. The HTTP run used a fresh logical database, one worker, a four-connection pool, 16 client slots and 100 ms polling. The core fixture bound was seven events.

| Measurement | Core run | HTTP run |
| --- | ---: | ---: |
| Completed audits | 100,000 | 1,000 |
| Completed per second | 3,689.05 | 24.92 at 25 scheduled arrivals/s |
| Engine p50 / p95 / p99 | 0.119 / 0.189 / 0.405 ms | 0.489 / 0.716 / 0.994 ms |
| Observed completion p50 / p95 / p99 | — | 145.49 / 181.40 / 266.73 ms |
| Ingestion acknowledgement p95 | — | 29.41 ms |
| Queue p95 | — | 114.29 ms |
| Non-engine overhead p95 | — | 44.20 ms |
| PostgreSQL SELECT 1 probe p95 | — | 1.36 ms |
| Peak RSS | 106.13 MiB | 106.79 MiB API/worker, 127.07 MiB client |
| Fixture precision / recall / F1 | 100% / 100% / 100% | 100% / 100% / 100% |
| Critical false negatives | 0 | 0 |

The HTTP run completed without failures and passed the configured 1% completion tolerance. This is replay accuracy on known fixtures. The separate held-out speech evaluation reran with F1 of 16.0% for baseline rules, 90.5% for contextual rules, and 21.4% for MobileBERT. Prior engineering results include a failed paced attempt with two HTTP 503s. The earlier 50.66-second warm-cache native setup run is distinct from the Docker target.

Raw results in the review archive. [Browser workflow](final-review-evidence/voiceguard-final-workflow.json) · [Deployment smoke](final-review-evidence/voiceguard-final-deployment-smoke.json) · [Core benchmark](final-review-evidence/voiceguard-final-core-benchmark.json) · [HTTP benchmark](final-review-evidence/voiceguard-final-e2e-benchmark.json) · [Semantic evaluation](final-review-evidence/voiceguard-final-semantic-results.json) · [Docker attempt](final-review-evidence/voiceguard-final-docker-attempt.json)

## Security findings and limitations

SQL paths use bound parameters for request values. The test suite exercises body limits, schemas, conflicting sequence positions, missing credentials, agent scope, reviewer permissions, exact browser origins, and redacted evidence. The literal-prefix defect was a matching bug rather than SQL injection. In the production-mode demonstration, the restricted runtime role could read its required tables but could not update original audit results. The repository review found no committed application credentials. These checks do not replace a penetration test.

The single-tenant service relies on static bearer tokens, per-process IP rate limits and authenticated integration assertions. A grant's claimed coverage depends on the source integration reporting events accurately. A compromised or incomplete upstream source cannot be independently reconstructed from this service. Normalized raw transcripts remain in the private database. Reviewer-entered notes can contain sensitive text unless operators follow data-handling rules. Real-customer retention, secret rotation workflows, per-principal quotas, overload admission control, data deletion, backups and disaster recovery remain outside the tested scope.

## Repository status and recommendations

The starting repository commit was `5154860815ad5fc69ab4cf5377c17b8c02225874`. Review changes remain in the local checkout and the packaged source. The final external submission SHA still needs to be assigned after committing the reviewed revision.

1. Run the exact Compose command on a Docker-enabled Linux host from the frozen revision. Capture its exit status and clean timing and verify CI on that same revision.
2. Run the hosted smoke test after provisioning the optional demonstration services. Verify provider TLS, CORS and worker wake-up behavior with synthetic calls.
3. Before real data or a production pilot, add data lifecycle controls and operational alerting, harden principal rotation and abuse controls, and load-test durable processing and recovery for the intended deployment. Expand independently labelled speech coverage before relying on semantic detection.
