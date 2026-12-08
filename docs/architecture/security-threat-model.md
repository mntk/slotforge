# SlotForge — Security Architecture & STRIDE Threat Model

## Defense-in-Depth Controls

1. **Database-Enforced Multi-Tenant Isolation (PostgreSQL RLS):**
   - Runtime API connections authenticate as `slotforge_app` (`NOSUPERUSER`, `NOBYPASSRLS`).
   - All 10 tenant-scoped tables enable `FORCE ROW LEVEL SECURITY`.
   - Every transaction binds `set_config('app.current_tenant_id', $1, true)` (transaction-local) so pooled connections never leak tenant context across requests.
2. **Principle of Least Privilege for Async Workers:**
   - `apps/worker` connects as `slotforge_worker` (`NOSUPERUSER`, `BYPASSRLS` strictly so it can poll pending `outbox_events` across tenants), while PostgreSQL table-level `GRANT`s restrict it **only** to `outbox_events` (`SELECT, UPDATE`), `notification_deliveries` (`SELECT, INSERT`), and `tenant_settings`/`tenants` (`SELECT`). It cannot read or mutate `users`, `bookings`, `invoices`, or `audit_logs`.
3. **Authentication & Cryptographic Verification:**
   - Passwords hashed with per-user random salt using `crypto.scrypt` and compared with `crypto.timingSafeEqual`.
   - Stateless JWT tokens signed with HMAC-SHA256 and verified in constant time.
   - Public `POST /api/auth/register` always creates `CUSTOMER` accounts; elevated `OWNER`/`STAFF` accounts are provisioned via admin/seed flows only.
   - Showcase convenience routes (`GET /api/auth/demo-accounts`, `POST /api/auth/demo-login`) exist solely for local/demo persona switching and must be disabled or removed in production deployments.
   - Payment webhooks verified via `X-Webhook-Signature: sha256=<hex>` in constant time before any DB mutation.
4. **Immutable Audit Trail:**
   - Security-relevant mutations (`USER_REGISTERED`, `RESOURCE_CREATED`, `BOOKING_CREATED`, `BOOKING_CANCELLED`, `PAYMENT_SUCCEEDED`, `PAYMENT_FAILED`, `PAYMENT_WEBHOOK_DUPLICATE_IGNORED`, `NOTIFICATION_OUTAGE_SIMULATION_ENABLED`, `NOTIFICATION_OUTAGE_SIMULATION_DISABLED`, `OUTBOX_EVENT_REPLAYED`) are persisted atomically with actor, role, and OpenTelemetry `trace_id`.
   - PostgreSQL grants `slotforge_app` only `SELECT, INSERT` on `audit_logs` (`UPDATE` and `DELETE` are explicitly revoked at the database privilege layer).

## RBAC Authorization Matrix

| Capability | Endpoint | `OWNER` | `STAFF` | `CUSTOMER` |
| --- | --- | :---: | :---: | :---: |
| List resources & bookings | `GET /api/resources`, `GET /api/bookings` | Yes | Yes | Yes |
| Create bookable resource | `POST /api/resources` | Yes | Yes | **403** |
| Create booking | `POST /api/bookings` | Yes | Yes | Yes |
| Cancel own booking | `POST /api/bookings/:id/cancel` | Yes | Yes | Yes |
| Cancel another customer's booking | `POST /api/bookings/:id/cancel` | Yes | Yes | **403** |
| View ops & audit telemetry | `GET /api/ops/overview` | Yes | Yes | Yes (tenant-scoped) |
| Toggle outage simulation / Replay DLQ | `POST /api/ops/simulate-outage`, `POST /api/ops/outbox/:id/replay` | Yes | Yes | **403** |

## STRIDE Threat Analysis

| Category | Concrete Threat | Mitigation Implemented | Residual Risk / Next Hardening Step |
| --- | --- | --- | --- |
| **Spoofing** | Forged payment webhook marking an unpaid booking `CONFIRMED` | HMAC-SHA256 `X-Webhook-Signature` checked via `timingSafeEqual` | Add timestamp header + 5-minute replay window in production |
| **Tampering** | Cross-tenant write via tampered `resourceId` or missing `WHERE tenant_id` | PostgreSQL `FORCE ROW LEVEL SECURITY` with `WITH CHECK` policy on `slotforge_app` | Rotate DB credentials via Secrets Manager |
| **Repudiation** | Disputed booking cancellation or forced DLQ replay | Append-only `audit_logs` written in the same DB transaction with `actor_id` + `trace_id` | Export audit logs to immutable WORM storage (S3 Object Lock) |
| **Information Disclosure** | SQL bug exposing Tenant B's bookings to Tenant A | `slotforge_app` cannot see rows outside `app.current_tenant_id`; verified by integration test | Add field-level encryption for PII columns if regulated (HIPAA/GDPR) |
| **Denial of Service** | Flood of booking or login requests | `@fastify/rate-limit` per-minute throttling + bounded worker batch size (`LIMIT 10`) | Add WAF + Redis-backed distributed rate limiter for multi-instance API |
| **Elevation of Privilege** | Customer calling `POST /api/resources`, `POST /api/ops/outbox/:id/replay`, or self-registering as `OWNER` | Explicit `requireRoles('OWNER', 'STAFF')` preHandler, server-side `canCancelBooking` check, and server-enforced `CUSTOMER` role on public `POST /api/auth/register` | Disable `/api/auth/demo-*` routes in production; add short-lived access tokens + refresh token rotation |
