# ADR-003: Database-Level Exclusion Constraints to Prevent Double-Booking

- **Status:** Accepted
- **Date:** 2026-12-08

## Context
Checking for overlapping reservations in application code (`SELECT ... WHERE overlaps` followed by `INSERT`) fails under concurrent requests due to read-committed race conditions (TOCTOU).

## Decision
Enforce non-overlapping time windows directly inside PostgreSQL using the `btree_gist` extension and a partial exclusion constraint:
```sql
EXCLUDE USING gist (
  tenant_id WITH =,
  resource_id WITH =,
  tstzrange(starts_at, ends_at, '[)') WITH &&
) WHERE (status <> 'CANCELLED')
```
Translate PostgreSQL error code `23P01` (`exclusion_violation`) into `409 Conflict` (`SLOT_ALREADY_BOOKED`).

## Alternatives Considered
1. **Application check + `SERIALIZABLE` isolation:** Works, but triggers serialization retries across unrelated transactions.
2. **Redis distributed locks (`Redlock`):** Adds infrastructure dependency and fails open/closed awkwardly across network partitions or GC pauses.

## Trade-Offs
- **Pros:** Mathematically impossible to double-book regardless of API replica count; cancelled slots immediately free up because of the partial predicate (`WHERE status <> 'CANCELLED'`).
- **Cons:** Tightly coupled to PostgreSQL; GiST index writes carry modest overhead compared to B-tree inserts.

## When to Revisit
If booking writes exceed single-primary PostgreSQL throughput (~10K+ bookings/sec), shard horizontally by `tenant_id` (e.g., Citus) while keeping the exact same exclusion constraint per shard.
