
# Architecture Decisions

## ADR-001: Modular Monolith

Use one Node.js backend with clearly separated modules instead of introducing microservices.

Reason: Easier implementation, debugging, testing and deployment.

## ADR-002: Deterministic Core Engine

The main audit engine must not depend on an LLM.

Reason: Reproducibility, explainability and reliable structural safety checks.

## ADR-003: PostgreSQL Job Queue

Use PostgreSQL with row locking, leases and claim-token fencing for durable audit processing.

Reason: Reliable retries, concurrency management and transaction safety.

## ADR-004: Versioned Policies

Store immutable policy versions and associate every audit result with its policy and engine versions.

Reason: Reproducibility and historical traceability.

## ADR-005: Hybrid AI Architecture

Use AI-assisted semantic classification as an optional component alongside deterministic policy rules.

Reason: Contextual language analysis without allowing an AI model to override structural safeguards.

## ADR-006: Docker Evaluation

Provide a reproducible local evaluation environment.

Reason: Reviewers must be able to test the application without requiring paid cloud services or credentials.
