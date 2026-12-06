# Problem 4 — AI Voice Agent Safety & Invariant Verification

Candidate name: Nandini Mourya 
Institution and roll number: VIT-AP University [23BCE8920]
GitHub repository: https://github.com/Nandini-m05/Voiceguard-AI  
Frozen commit SHA: 050cddd65f422a8ba23a55526a1c170cb446f7b4

## 1. Problem Definition

Yubi asks for continuous safety auditing of voice agents at a target of 100,000 calls per day. VoiceGuard evaluates structured call events for prohibited disclosures, credential requests, coercion, unconsented recording, unauthorized commitments and ignored opt-outs. A complete verdict requires sufficient evidence and authenticated provenance for protected facts.

## 2. Solution Approach with usecase

When an agent discusses a balance before identity verification, the client submits the ordered call. VoiceGuard pins the policy and engine version, queues the audit, and records a P01 finding with the event sequence and redacted evidence. A reviewer can add a separate disposition. A later verification event does not undo the earlier violation.

## 3. User Interface Design wherever applicable

The responsive React dashboard shows audit trends, queue health, searchable calls, event timelines, policy versions, a review queue and recorded benchmarks. Administrators can publish policy versions. The development Simulation Lab generates reproducible calls. Timeline text is visible only for allowlisted safe phrases.

## 4. System Architecture & Technical Approach

Express validates submissions and commits calls and jobs together in PostgreSQL. Workers claim bounded batches with SKIP LOCKED, leases and tokens. A pure JavaScript replay engine evaluates scope and temporal rules. Results and findings commit atomically. Versioned policies and canonical hashing support repeatability. The optional local semantic interface routes suspicious or uncertain language to review while retaining the original audit.

## 5. Invariants, Concurrency & Edge Conditions

Authenticated structured events establish verification. Confirmed violations fail and incomplete evidence requires review. Identical retries return the original job; conflicting payloads return HTTP 409. Each audit identity has a unique stored result. Lease validity is checked after taking the job row lock. Tests cover concurrent claims, process exit, recovery, stale writes, rollback, opt-out, malformed sequences, transcript impersonation and immutable review history.

## 6. Empirical Benchmarks & Performance Metrics

The final measured run used seed 20261204 on Windows x64, Node 24.19.0, an Intel i7-13650HX host with 20 logical CPUs, and PostgreSQL 18.7 for HTTP. The deterministic core completed 100,000 audits at 3,689.05 audits/s; p50/p95/p99 engine latency was 0.119/0.189/0.405 ms, with peak RSS of 106.13 MiB. The HTTP run completed 1,000/1,000 audits at 24.92/s under 25 scheduled arrivals/s. Ingestion acknowledgement p95 was 29.41 ms and observed completion p95 was 181.40 ms; the API/worker peak RSS was 106.79 MiB. Fixture precision, recall and F1 were each 100%, with zero critical false negatives. These figures measure replay against known fixtures, not production accuracy. A separate held-out speech evaluation measured F1 of 16.0% for baseline rules, 90.5% for contextual rules and 21.4% for MobileBERT. An earlier paced attempt had two HTTP 503s. Compose configuration validated, but Docker execution exited before image build because the Linux Docker daemon was unavailable; no remote CI run or hosted deployment was verified.

## 7. Trade-Off Analysis & Scalability Limits

A PostgreSQL queue reduces operational complexity and provides transactional history. At 10× load, measure database write latency, index growth, connection pressure and lease delays before increasing workers or batching writes. One million pure-engine calls do not establish end-to-end capacity. Free hosting can pause the service and database. The synthetic results do not demonstrate production accuracy.

## 8. AI Assistance Audit Log

OpenAI Codex assisted with architecture, implementation, documentation and tests. A generated worker update initially checked lease expiry before waiting on a row lock. The regression reproduced a stale commit after expiry. The corrected transaction locks the row first and then checks the token and deadline against the database clock. Regression tests cover both stale completion and stale retry.
