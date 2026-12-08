# ADR-005: Contract-First Shared Zod Schemas & Typed Client Monorepo

- **Status:** Accepted
- **Date:** 2026-12-08

## Context
Full-stack teams frequently suffer from API drift between backend routes and frontend fetch calls, causing silent runtime regressions.

## Decision
Publish all request/response DTOs, domain enums, and a typed HTTP client (`createSlotForgeClient`) in `@slotforge/contracts`, consumed by both `apps/api` (for runtime request validation) and `apps/web` (for compile-time type safety and automatic `traceparent`/`Idempotency-Key` header injection). Expose interactive OpenAPI 3.1 docs at `/docs` via `@fastify/swagger`.

## Alternatives Considered
1. **Separate repos with manual TypeScript types:** Guaranteed drift over time.
2. **GraphQL / tRPC:** Strong typing, but REST + OpenAPI remains more universally interoperable for third-party webhooks, external integrators, and enterprise API gateways.

## Trade-Offs
- **Pros:** Single source of truth for validation and types; refactoring a field breaks `npm run typecheck` immediately across web and API.
- **Cons:** Frontend and backend release together unless contracts follow backward-compatible versioning.

## When to Revisit
If external mobile apps or third-party partners consume the API independently, version routes (`/api/v1/...`) and publish `@slotforge/contracts` as a versioned npm package generated from OpenAPI.
