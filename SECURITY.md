# Security Policy & Multi-Tenant Architecture

SlotForge enforces tenant isolation, least privilege, and cryptographic request verification at both the application and PostgreSQL 16 layers.

For the full RBAC matrix and STRIDE threat analysis, see [docs/architecture/security-threat-model.md](docs/architecture/security-threat-model.md).

## Enforced Controls

| Control | Implementation | Verification |
| --- | --- | --- |
| **Multi-Tenant Isolation** | PostgreSQL `FORCE ROW LEVEL SECURITY` across all 10 tenant-scoped tables with non-superuser `slotforge_app` (`NOBYPASSRLS`) and transaction-local `set_config('app.current_tenant_id', $1, true)` | Integration test (`npm run test:integration`) |
| **Worker Least Privilege** | `apps/worker` connects as `slotforge_worker` (`NOSUPERUSER`), granted access only to `outbox_events` (`SELECT, UPDATE`), `notification_deliveries` (`SELECT, INSERT`), and `tenant_settings`/`tenants` (`SELECT`) | `infra/postgres-init/00-roles.sql` & `001_init.sql` |
| **Authentication & Passwords** | Salted `crypto.scrypt` password hashing, constant-time verification (`crypto.timingSafeEqual`), HMAC-SHA256 JWTs, and public registration locked to `CUSTOMER` | `tests/unit/domain.test.ts` |
| **Webhook Verification & Idempotency** | Payment webhooks verified via `X-Webhook-Signature: sha256=<hex>` in constant time plus `processed_webhooks` deduplication and `Idempotency-Key` locks | `tests/integration/` |
| **Append-Only Audit Trail** | `slotforge_app` has `SELECT, INSERT` only on `audit_logs` (`UPDATE` and `DELETE` revoked in SQL); entries capture actor, role, and OpenTelemetry `trace_id` | `001_init.sql` |
| **API Rate Limiting** | `@fastify/rate-limit` per-minute request throttling and bounded worker batch sizes (`LIMIT 10`) | `apps/api` |

> **Demo routes notice:** Showcase convenience routes (`GET /api/auth/demo-accounts`, `POST /api/auth/demo-login`) exist solely for local/demo persona switching and must be disabled or removed before any production deployment.

## Verification Commands

```bash
npm run test:arch          # dependency-cruiser bounded-context fitness checks
npm run test:unit          # pure domain unit tests (crypto, state machine, HMAC, backoff)
npm run test:integration   # live PostgreSQL 16 RLS, concurrency, idempotency & DLQ proof tests
```

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories / private vulnerability reporting on this repository rather than opening a public issue.

## Production database role isolation

The checked-in local demo and CI credentials are public fixtures, not production credentials. Do not reuse them or expose the demo endpoints outside an isolated development environment. The `slotforge_worker` role has `BYPASSRLS` for cross-tenant outbox processing; treat it as privileged. Provision a separate worker identity and secret, restrict network access to the worker deployment, grant only the table/operation privileges it requires, and restrict the API to the `NOBYPASSRLS` application role. Disable demo seeding and demo authentication routes before production. Audit cross-tenant worker access and use a managed secret store with rotation; the current repository is an architecture showcase, not a production deployment configuration.
