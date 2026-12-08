# ADR-002: Shared Database Multi-Tenancy with PostgreSQL Row-Level Security

- **Status:** Accepted
- **Date:** 2026-12-08

## Context
Multiple independent organizations (e.g., *Nordic Clinic*, *Studio Zadar*) share SlotForge. Relying solely on developers remembering `WHERE tenant_id = $1` in every SQL query creates a high-severity cross-tenant data leak risk.

## Decision
Use a **shared PostgreSQL 16 database with `FORCE ROW LEVEL SECURITY`** enabled on every tenant-scoped table. Application queries execute under a dedicated `slotforge_app` role (`NOSUPERUSER`, `NOBYPASSRLS`) inside `withTenantTransaction()`, which binds `set_config('app.current_tenant_id', $1, true)` (transaction-local) before executing any statement.

## Alternatives Considered
1. **Database-per-tenant:** Strongest physical isolation, but high cost, connection pool sprawl, and painful schema migrations across hundreds of databases.
2. **Schema-per-tenant:** Better than DB-per-tenant, still complicates migrations and PostgreSQL catalog bloat past ~500 tenants.
3. **Application-only `WHERE tenant_id = ?`:** Fragile—one omitted clause leaks data across tenants.

## Trade-Offs
- **Pros:** Single migration pipeline, predictable connection pooling, and engine-level enforcement that catches developer mistakes (proven by `tests/integration/architecture-proofs.test.ts`).
- **Cons:** Requires strict discipline around transaction-scoped `set_config` and non-superuser runtime roles; noisy-neighbor workloads share IOPS.

## When to Revisit
Introduce dedicated database silos (hybrid pool + silo model) when enterprise customers contractually require physical isolation or single tenants exceed ~20% of cluster IOPS.
