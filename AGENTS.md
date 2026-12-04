
# VoiceGuard AI — Project Instructions

## Project Identity
VoiceGuard AI is an AI-assisted Voice Agent Safety and Compliance Auditing Platform.

The objective is to build a functional, reproducible and explainable engineering system.

## Mandatory Context
Before writing code, read:
- docs/reference/VoiceGuard_AI_Engineering_Blueprint.pdf
- docs/reference/Yubi_Engineering_Challenge.pdf (if available)
- docs/requirements.md
- docs/architecture-decisions.md

Distinguish official assignment requirements from proposed architecture decisions.

Do not silently assume that proposed requirements are official specifications.

## Technology Stack
- Frontend: React, Vite, JavaScript
- Backend: Node.js, Express.js
- Database: PostgreSQL, optional Supabase
- Testing: Vitest, Supertest, fast-check
- Load Testing: k6
- DevOps: Docker, Docker Compose, GitHub Actions

Use JavaScript ES Modules and pinned dependencies.

## Architecture Principles
1. Use a modular monolithic architecture.
2. Keep the deterministic audit engine independent of APIs and databases.
3. Use PostgreSQL for durable job processing and audit history.
4. Implement versioned policies.
5. Implement idempotency and transaction safety.
6. Keep AI-assisted semantic classification separate from structural rule evaluation.

## Critical Safety Invariants
- Transcript text must never establish identity verification.
- Only authenticated, trusted events can establish verification.
- An approval after a prohibited action cannot retroactively validate it.
- Confirmed violations must never receive PASS.
- Incomplete or insufficient evidence must not receive PASS.
- Ambiguous cases should receive REVIEW_REQUIRED.
- Identical canonical input, policy version and engine version must produce deterministic results.

## Development Rules
- Inspect existing files before modifying them.
- Do not overwrite existing working implementations unnecessarily.
- Do not fabricate test results or benchmark metrics.
- Do not use hardcoded dashboard data after API integration.
- Do not create empty modules and mark features complete.
- Do not introduce unnecessary infrastructure.
- Never commit credentials or secrets.
- Use database migrations.
- Add automated tests for every core feature.

## Development Sequence
Phase 1: Project foundation and deterministic audit engine.
Phase 2: Backend APIs and PostgreSQL.
Phase 3: Synthetic simulator and testing.
Phase 4: React dashboard.
Phase 5: AI-assisted semantic classification.
Phase 6: Benchmarking, Docker and CI.
Phase 7: Documentation and deployment.

Complete and verify each phase before moving to the next.

Always report:
1. Files created or modified.
2. Features implemented.
3. Tests executed and their actual results.
4. Errors and their resolutions.
5. Remaining limitations.
6. Exact commands to run the application.

Prioritise correctness, security, maintainability and reproducibility over visual polish.
