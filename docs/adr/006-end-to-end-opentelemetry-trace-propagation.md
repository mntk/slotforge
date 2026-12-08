# ADR-006: End-to-End OpenTelemetry Trace Propagation Across HTTP & Outbox

- **Status:** Accepted
- **Date:** 2026-12-08

## Context
In async event-driven systems, debugging why a customer never received a confirmation email is painful when HTTP logs and background worker logs cannot be correlated.

## Decision
Generate a W3C `traceparent` header in `@slotforge/contracts` on every frontend API call, extract it in Fastify's `onRequest` hook, attach the `traceId` to Pino structured JSON logs, audit rows, and `x-trace-id` HTTP responses, and store the active `traceparent` in `outbox_events`. When `apps/worker` later claims the event, it restores the parent trace context so Jaeger renders **one continuous distributed trace** across `web → api → db → worker`.

## Alternatives Considered
1. **Custom `X-Correlation-ID` header only:** Useful for logs, but loses parent-child timing spans and standard OTLP tooling compatibility.
2. **Vendor-specific APM agent (Datadog/New Relic):** Vendor lock-in and requires paid SaaS accounts to run locally.

## Trade-Offs
- **Pros:** Zero vendor lock-in; runs locally with Jaeger in Docker Compose; makes latency and failure debugging visual and immediate.
- **Cons:** Slight instrumentation boilerplate around async boundary handoffs.

## When to Revisit
Add tail-based sampling via an OpenTelemetry Collector when production span volume makes 100% trace retention cost-prohibitive.
