# Reproducible engineering evaluation

## Container evaluation

From a clean checkout with Docker Engine and Compose available, run:

```sh
docker compose up --build --abort-on-container-exit --exit-code-from evaluate evaluate
```

The pinned PostgreSQL container starts first and passes its TCP healthcheck. The API entry point runs migrations and registers the synthetic integration before serving requests. It starts the API and durable workers in the same process. The evaluator submits 1,000 seeded calls through HTTP, waits for durable results, checks exact verdicts and confirmed policy IDs, and runs additional idempotency, malformed sequence, incomplete evidence, and append-only review checks. A missing or failed job, wrong expected outcome, critical miss, or failed invariant yields a nonzero exit.

The database is disposable in-memory container storage. Services use an internal bridge network with no published ports. Database trust authentication applies only to this isolated synthetic evaluation stack. The API entry point uses the migration role for setup, then switches to the restricted PostgreSQL runtime role. The diagnostic role only connects and runs version/round-trip probes. The API generates a bearer token at startup and shares it with the evaluator through a private named volume. Use verified TLS, separate authenticated roles and an explicit CORS allowlist in any other environment. Keep BENCHMARK_TELEMETRY disabled outside isolated tests.

To include build, image startup, health waits, evaluation and shutdown in the 180-second measurement, use:

```sh
npm run benchmark:compose
docker compose cp evaluate:/evidence/evaluation.json benchmark-output/evaluation.json
docker compose down --volumes --remove-orphans
```

The timing wrapper invokes the exact required Compose command and writes benchmark-output/compose-timing.json. The 180-second target is proposed. Record whether the image and package caches were cold or warm and include the environment with any result. The stack cleanup removes its temporary token and evidence volumes after export.

## Core audit benchmark

```sh
npm ci
npm run --silent benchmark:core -- --count 1000 --seed 20261204 --out benchmark-output/core-1000.json
npm run --silent benchmark:core -- --count 10000 --seed 20261204 --out benchmark-output/core-10000.json
npm run --silent benchmark:core -- --count 100000 --seed 20261204 --out benchmark-output/core-100000.json
npm run --silent benchmark:core -- --count 1000000 --seed 20261204 --out benchmark-output/core-1000000.json
```

The workload streams bounded synthetic inputs and uses fixed-size histograms. The first 250 engine calls are warm-up and are excluded from throughput and latency. Measured core latency wraps auditCall, including its validation and canonical hashing. Throughput also includes generation, trusted synthetic manifest construction and result comparison. The proposed p95 target is 50 ms for this bounded corpus. Read maxEvents in each report for the actual event bound. Peak RSS is the process maximum in KiB and includes warm-up.

## HTTP and PostgreSQL benchmark

Point VG_BENCH_URL, VG_BENCH_TOKEN (or VG_BENCH_TOKEN_FILE) and VG_BENCH_AGENT at an authorized synthetic deployment. The integration must be allowed to attest the structured event types in the fixture set. Add an administrator role for runtime RSS and the optional reviewer invariants. Set VG_BENCH_DATABASE_URL to a diagnostic PostgreSQL role to include a version and 25 sequential SELECT 1 round trips. Prepare a fresh database per comparative run so an identical seed and call identity create new jobs. Run constant-arrival and unpaced tests separately.

```sh
npm run --silent benchmark:e2e -- --count 1000 --seed 20261204 --verify --out benchmark-output/e2e-1000.json
npm run --silent benchmark:e2e -- --count 10000 --seed 20261204 --rate 25 --out benchmark-output/e2e-10000.json
npm run --silent benchmark:e2e -- --count 100000 --seed 20261204 --rate 25 --out benchmark-output/e2e-100000.json
npm run --silent benchmark:e2e -- --count 1000000 --seed 20261204 --rate 25 --out benchmark-output/e2e-1000000.json
```

The million-call run at 25 arrivals/s takes about 11 hours. Use a dedicated database, sufficient disk and a suitable retention plan. An unpaced run uses --rate 0 with bounded --concurrency. The proposed 25/s target uses a 1% throughput tolerance for final polling and requires a p95 submission lag at or below 100 ms. Check the reported actual completed rate, start lag and failure count.

The two runners use the same seed and sequence of valid sample records and independently authored expected labels. Conflict cases and duplicate submissions are verified separately and excluded from the throughput denominator. Precision, recall, F1, and critical false negatives count confirmed policies per call. The replay figures measure regression on a known cohort. The held-out evaluation commands and model diagnostics are documented separately.

| Measurement | Boundary |
|---|---|
| API acknowledgement | HTTP submission through a successful fresh-job response |
| Observed completion | Submission through the client observing the completed job. Includes polling delay |
| Queue | Database insertion timestamp through the final claim timestamp |
| Engine | Timed auditCall within the worker |
| Worker processing | Final claim through transactional result and finding writes, before the final commit returns |
| Non-engine overhead | Worker processing minus measured engine time. Includes JS, scheduling, pool/driver and persistence work |
| Database probe | Separate sequential SELECT 1 round trips. This baseline does not run in the measured workload |
| RSS | Peak of the client process and the combined API/worker process when gated runtime telemetry is enabled |

Use the same seed, fixture version, Node and PostgreSQL versions, concurrency, polling interval and host settings for comparisons. Use a fresh database per HTTP run and avoid comparing load runs made alongside other workload. GitHub Actions checks dependency installs, linting, unit tests, a real PostgreSQL integration job, production builds, dependency advisories, and the timed Compose evaluation. Container and action references are pinned by digest or commit.

