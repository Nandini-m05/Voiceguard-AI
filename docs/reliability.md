# Backend reliability verification

## Durable identities and transitions

- Calls are unique by agent and external call ID. Canonical hashing distinguishes equivalent retries from conflicts. The initial job and the call commit together. A partial unique index enforces one initial job per call. Each call, policy version and engine version also has a unique audit identity. Re-audit uses the retained payload and provenance with a different immutable policy version. The original verdict and ingestion identity remain addressable.
- Queue claims lock bounded eligible batches with SKIP LOCKED. Each claim increments the attempt count and receives a fresh token and lease. Each completing or retrying worker takes the job row lock and then checks its token and deadline against the database clock. This ordering covers a worker whose request starts before its lease expires and waits behind another transaction.
- Crashed claims become eligible for bounded reap and backoff. Incompatible workers leave pinned jobs available for compatible workers. The active attempt limit also applies to pending retries after a configuration reduction. Exhaustion leaves a failed technical job without an engine verdict.
- The guarded job transition, result row and finding insertion commit together. A unique result per job, a composite foreign key back to the job's pinned versions, and unique finding IDs and positions per result provide database enforcement. A rolled-back transaction leaves the claim recoverable. Worker execution can be repeated, while the persisted result is unique for its audit identity.
- Review writes are append-only. Foreign keys reject references to missing audits, and update/delete triggers protect evidence, results, policies and review rows. Use a runtime database role with limited grants and keep migration ownership separate.

## Regression coverage

The local PostgreSQL and Supertest suite covers single calls, mixed-success batches, concurrent identical retries, conflict detection, parallel worker loops, an abrupt exit in a separate process after claiming, recovery in a fresh worker pool, lease waits, rejected stale completion and retry, atomic rollback, an unavailable database, exhausted retries, incompatible workers, concurrent re-audit requests, unauthorized review and re-audit, malformed JSON, request-size limits, and database constraints. The external suite repeats ingestion and reviewer checks against a separately running service.

Run the self-contained suite with `npm test` and the real database suite with `npm run test:integration`. See [backend setup](backend.md) for the PostgreSQL connection setting.

## Operational limits

The lock fence checks the lease at the guarded transition. A transaction that obtains the lock and passes that check can finish atomically while holding the lock. Leases are fixed duration, so size worker batches to finish within them. There is no heartbeat or operator redrive endpoint. An HTTP response can be lost after commit, and independently committed batch items can survive an interrupted request. Resubmitting identical calls returns their original job identities. This review covers one PostgreSQL primary and local process failures. Database failover, network partitions, sustained throughput, and backups require separate verification.
