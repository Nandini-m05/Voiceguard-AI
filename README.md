
# VoiceGuard AI

### AI-Assisted Voice Agent Safety & Compliance Auditing Platform

VoiceGuard AI is an engineering platform designed to audit autonomous voice-agent interactions, identify policy violations and generate explainable safety assessments.

## Problem Statement

Autonomous voice agents can produce unsafe or non-compliant interactions, including:
- Sensitive information disclosure before identity verification.
- Unauthorized requests for passwords, PINs or OTPs.
- Threatening or coercive communication.
- Recording without required consent.
- Unauthorized financial commitments.
- Failure to respect customer opt-outs.

VoiceGuard AI aims to identify these situations through structured event processing, deterministic policy evaluation and optional AI-assisted semantic classification.

## Core Capabilities

- Structured call ingestion
- Conversation event reconstruction
- Deterministic policy evaluation
- Explainable violation detection
- PASS / FAIL / REVIEW_REQUIRED verdicts
- Evidence generation and redaction
- Versioned safety policies
- Compliance review dashboard
- Synthetic call simulation
- Performance benchmarking

## Technology Stack

**Frontend:** React, Vite, JavaScript

**Backend:** Node.js, Express.js

**Database:** PostgreSQL, Supabase

**Testing:** Vitest, Supertest, fast-check, k6

**DevOps:** Docker, GitHub Actions

## Architecture

Call Ingestion
    |
    v
Event Validation
    |
    v
PostgreSQL Job Queue
    |
    v
Background Worker
    |
    v
Deterministic Audit Engine
    |
    v
Policy Evaluation
    |
    v
Evidence and Verdict Generation
    |
    v
PostgreSQL
    |
    v
React Dashboard

## Project Status

Status: Initial development and architecture planning.

The architecture and performance targets are proposed. Features and benchmarks will be marked complete only after implementation and verification.

## Documentation

See the docs/ directory for engineering specifications and architecture decisions.

## Data and Privacy

The development and evaluation environment uses synthetic data.

No actual customer records or credentials should be committed.

## Future Scope

- Multilingual conversation classification
- Speech-to-text integration
- Context-aware semantic detection
- Real-time safety monitoring
- Additional configurable policy packs
