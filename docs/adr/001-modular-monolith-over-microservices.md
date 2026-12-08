# ADR-001: Modular Monolith over Microservices

- **Status:** Accepted
- **Date:** 2026-12-08

## Context
SlotForge spans four distinct domains (`identity`, `scheduling`, `billing`, `notifications`) plus an async background delivery workload. A common architectural anti-pattern is splitting a new product into four separate microservices before team size or independent scaling bottlenecks justify distributed complexity.

## Decision
Implement the HTTP backend as a **Modular Monolith** (`apps/api`) with four strictly isolated bounded contexts (`modules/identity`, `modules/scheduling`, `modules/billing`, `modules/notifications`), paired with a single independently deployable async outbox worker (`apps/worker`). Enforce module boundaries mechanically in CI using `dependency-cruiser` (`.dependency-cruiser.cjs`) and wire cross-module interactions through inverted ports in `server.ts`.

## Alternatives Considered
1. **Four Microservices + Kafka:** High operational overhead, distributed transactions across booking + invoice creation, slower local development, no benefit at early scale.
2. **Unstructured Layered Monolith (`controllers/`, `services/`, `models/`):** Fast initially, but degrades into a big ball of mud where billing queries scheduling tables directly.

## Trade-Offs
- **Pros:** ACID transactions across booking + invoice + outbox writes; zero network serialization between modules; trivial local onboarding (`docker compose up` + `npm run dev`); easy future extraction because module boundaries are already enforced.
- **Cons:** All API modules scale vertically/horizontally as one deployment unit until extracted.

## When to Revisit
Extract `notifications` first (already decoupled via `outbox_events` and `apps/worker`), or extract `scheduling` if peak booking read/write traffic requires independent scaling or a separate team owns its release cadence.
