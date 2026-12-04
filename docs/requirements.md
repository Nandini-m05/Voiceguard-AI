
# VoiceGuard AI — Functional Requirements

## Main Objective
Build a platform that audits voice-agent interactions for safety and policy compliance.

## Audit Outcomes

1. PASS — All applicable checks satisfied with sufficient evidence.
2. FAIL — At least one confirmed policy violation.
3. REVIEW_REQUIRED — Ambiguous, incomplete or insufficient evidence.

## Policy Catalog

P01: Identity verification before sensitive disclosure.

P02: Protection against password, PIN and OTP requests.

P03: Detection of threatening or coercive communication.

P04: Recording and data collection consent.

P05: Authorization before financial commitments.

P06: Customer opt-out compliance.

P07: Evidence integrity and incomplete call handling.

P08: Protection against transcript-based policy overrides.

## Priority Levels

### P0 — Core requirements
- Input validation
- Event ordering
- Deterministic audit engine
- Evidence generation
- PostgreSQL persistence
- Idempotent ingestion
- Synthetic fixtures
- Automated tests
- Benchmarking

### P1 — Strong demonstration
- Dashboard
- Call Explorer
- Audit Details
- Review Queue
- Policy Registry
- Simulation Lab
- Authentication and authorization
- CSV/JSON exports

### P2 — Advanced extensions
- Speech-to-text
- Multilingual semantic classification
- Streaming safety guard
- Additional policy packs

## Important Constraints

- Core structural checks must be deterministic.
- Transcript text cannot establish identity verification.
- Incomplete evidence must not generate PASS.
- Original audit results must remain immutable.
- Reviewer decisions must be recorded separately.
- Benchmarks must contain actual measured results.
- AI classification must not override confirmed structural violations.

All proposed requirements must be checked against the official assignment.
