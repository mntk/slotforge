# ADR-004: Transactional Outbox over Dual-Writes for Async Events

- **Status:** Accepted
- **Date:** 2026-12-08

## Context
When a booking is created or a payment webhook settles an invoice, downstream notifications must be sent reliably. Calling an email API or publishing to a broker directly inside the HTTP handler risks **dual-write inconsistency** (DB commits while publish fails, or publish succeeds before DB rolls back) and couples API latency to downstream health.

## Decision
Persist domain events into an `outbox_events` table **inside the exact same PostgreSQL transaction** as the domain mutation. A separate `apps/worker` process polls pending events using `SELECT ... FOR UPDATE SKIP LOCKED`, dispatches notifications, applies exponential backoff with jitter on failures, and moves poisoned/exhausted events to `DEAD_LETTER` with operator replay support.

## Alternatives Considered
1. **Direct HTTP/SMTP call inside API request:** Slow, brittle, fails bookings when email is down.
2. **Dual-write to Postgres + RabbitMQ/SQS:** Vulnerable to crash between commit and broker publish.
3. **CDC via Debezium:** Eliminates polling, but adds Kafka + Connect operational weight unnecessary for current scale.

## Trade-Offs
- **Pros:** Guaranteed at-least-once delivery; zero extra broker infrastructure needed for MVP; multi-worker safe via `SKIP LOCKED`.
- **Cons:** Introduces sub-second polling latency (~1s) and requires consumers to be idempotent.

## When to Revisit
Replace polling with PostgreSQL `LISTEN/NOTIFY` wakeup or Debezium WAL streaming once outbox volume exceeds ~500 events/sec or strict sub-100ms dispatch latency is required.
