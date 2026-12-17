<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/hero-banner-light.svg">
  <img alt="SlotForge — Multi-tenant resource & appointment booking platform with boundaries enforced in CI and PostgreSQL 16" src="./docs/assets/hero-banner-dark.svg" width="100%">
</picture>

<p align="center">
  <strong>Multi-Tenant Resource &amp; Appointment Booking Platform</strong>
</p>
<p align="center">
  <a href="#system-architecture">System Architecture</a> ·
  <a href="#architectural-proof-points">Proof Points</a> ·
  <a href="#quick-start-local">Quick Start</a> ·
  <a href="#architecture-documentation">ADRs &amp; Threat Model</a> ·
  <a href="#scaling--evolution-what-breaks-first-at-10x-and-100x">Scaling at 10x/100x</a> ·
  <a href="SECURITY.md">Security Policy</a>
</p>

**SlotForge** is a full-stack **IT Architecture & Systems Engineering showcase** built as a strictly enforced **Modular Monolith** with an independently scalable **Async Outbox Worker**, **PostgreSQL 16 Row-Level Security (RLS)**, **GiST Double-Booking Exclusion Constraints**, **HMAC-Signed Idempotent Webhooks**, and **End-to-End OpenTelemetry Tracing**.

Instead of a shallow CRUD demo or premature microservice sprawl, every architectural claim in this repository is backed by **automated CI fitness functions, ADRs, a STRIDE threat model, and live PostgreSQL proof tests**.

---

## System Architecture

```mermaid
flowchart LR
    UI["apps/web<br/>React + Vite (FSD)<br/>Typed Contracts Client"] -->|"JWT + Idempotency-Key + traceparent"| API["apps/api<br/>Fastify Modular Monolith"]

    subgraph MODULES["Bounded Contexts (Strict Facades)"]
        ID["identity"]
        SCH["scheduling"]
        BIL["billing"]
        NOTIF["notifications"]
    end

    API --> MODULES
    MODULES -->|"slotforge_app (NOBYPASSRLS)<br/>SET LOCAL app.current_tenant_id"| PG[("PostgreSQL 16<br/>FORCE RLS + btree_gist<br/>outbox_events + audit_logs")]
    WORKER["apps/worker<br/>slotforge_worker (Least Privilege)"] -->|"FOR UPDATE SKIP LOCKED"| PG
    API -.->|"OTLP HTTP"| JAEGER["Jaeger UI (:16686)"]
    WORKER -.->|"OTLP HTTP"| JAEGER
```

### Architectural Proof Points

| Architectural Concern | Implementation | How It Is Proven |
| --- | --- | --- |
| **Module Boundary Integrity** | 4 bounded contexts (`identity`, `scheduling`, `billing`, `notifications`) wired via inverted ports in `server.ts` | `npm run test:arch` (`dependency-cruiser` fails CI on cross-module internal imports or impure domain layers) |
| **Multi-Tenant Isolation** | PostgreSQL `FORCE ROW LEVEL SECURITY` + non-superuser `slotforge_app` role (`NOBYPASSRLS`) | Integration test proves Tenant A cannot query Tenant B even without `WHERE tenant_id` |
| **Zero Double-Booking Under Load** | PostgreSQL `EXCLUDE USING gist (tenant_id, resource_id, tstzrange)` partial constraint | Integration test fires **20 parallel booking requests** for the same slot → asserts **1 × `201`** and **19 × `409 Conflict`** |
| **HTTP & Webhook Idempotency** | `Idempotency-Key` store + advisory tx lock + `processed_webhooks` deduplication + HMAC-SHA256 | Integration test replays identical booking key & payment webhook → zero duplicate bookings/invoices |
| **Reliable Async Delivery & DLQ** | Transactional Outbox + standalone `apps/worker` (`FOR UPDATE SKIP LOCKED`, exponential backoff + jitter) | Integration test simulates downstream 503 outage → retries → `DEAD_LETTER` → operator replay → `DELIVERED` |
| **End-to-End Traceability** | W3C `traceparent` propagated from browser → Fastify → DB outbox → Worker → Jaeger | Live trace chips in UI linking straight to `http://localhost:16686/trace/<traceId>` |

---

## Repository Structure

```text
slotforge/
├── apps/
│   ├── web/                  # React 18 + Vite frontend (Feature-Sliced Design)
│   ├── api/                  # Fastify Modular Monolith + SQL migrations & seed
│   └── worker/               # Standalone async outbox relay (least-privilege DB role)
├── packages/
│   ├── contracts/            # Shared Zod schemas + typed HTTP client
│   └── observability/        # Pino structured JSON logging + OpenTelemetry OTLP tracing
├── docs/
│   ├── architecture/
│   │   ├── c4-diagrams.md           # C4 Context/Container/Component + Flow diagrams
│   │   └── security-threat-model.md # STRIDE analysis + RBAC matrix + RLS design
│   └── adr/                         # 6 Architecture Decision Records (001–006)
├── infra/
│   ├── docker-compose.yml    # PostgreSQL 16 + Jaeger All-in-One
│   ├── postgres-init/        # Least-privilege runtime DB roles
│   └── terraform/main.tf     # Reference AWS ECS + Multi-AZ RDS blueprint
└── tests/
    ├── unit/                 # Pure domain logic tests (state machine, HMAC, backoff)
    └── integration/          # Live PostgreSQL 16 concurrency, RLS, idempotency & DLQ proofs
```

---

## Quick Start (Local)

### Prerequisites
- Node.js 22+
- Docker Desktop (for PostgreSQL 16 + Jaeger)

### 1. Start Infrastructure
```bash
docker compose -f infra/docker-compose.yml up -d
```

### 2. Install, Build, Migrate & Seed
```bash
npm install
npm run build
npm run db:migrate
npm run db:seed
```

### 3. Run the Full Stack
```bash
npm run dev
```
- **Web App:** http://localhost:5173 (One-click demo personas for *Nordic Clinic* and *Studio Zadar*; demo password: `Password123!`)
- **OpenAPI / Swagger UI:** http://localhost:3001/docs
- **Jaeger Tracing UI:** http://localhost:16686

### 4. Run All Verification Checks
```bash
npm run test:arch          # dependency-cruiser boundary fitness test
npm run test:unit          # pure domain unit tests
npm run test:integration   # live Postgres concurrency (20 parallel), RLS, idempotency & DLQ proofs
```

---

## Architecture Documentation

- [C4 Architecture & Sequence Diagrams](docs/architecture/c4-diagrams.md)
- [Security Architecture & STRIDE Threat Model](docs/architecture/security-threat-model.md)
- [ADR-001: Modular Monolith over Microservices](docs/adr/001-modular-monolith-over-microservices.md)
- [ADR-002: Shared Database Multi-Tenancy with PostgreSQL RLS](docs/adr/002-multi-tenancy-shared-db-with-rls.md)
- [ADR-003: DB Exclusion Constraints for Double-Booking](docs/adr/003-db-exclusion-constraints-for-double-booking.md)
- [ADR-004: Transactional Outbox over Dual-Writes](docs/adr/004-transactional-outbox-over-dual-writes.md)
- [ADR-005: Contract-First Zod & Typed Client Monorepo](docs/adr/005-contract-first-zod-openapi-monorepo.md)
- [ADR-006: End-to-End OpenTelemetry Trace Propagation](docs/adr/006-end-to-end-opentelemetry-trace-propagation.md)

---

## Scaling & Evolution: What Breaks First at 10x and 100x?

1. **10x Load (~100–500 tenants):**
   - *First bottleneck:* Outbox polling frequency and read-heavy calendar/ops queries on the primary database.
   - *Evolution:* Add a PostgreSQL read replica for `GET /api/ops/overview` and analytics; trigger worker polls via `LISTEN/NOTIFY` alongside the fallback interval; move rate limiting from in-memory to Redis across multiple API replicas.
2. **100x Load (~5,000+ tenants / enterprise silos):**
   - *First bottleneck:* Single-primary write IOPS, noisy-neighbor enterprise tenants, and `outbox_events` table bloat.
   - *Evolution:*
     - Extract `notifications` into its own service backed by Debezium CDC → Kafka/SQS (zero changes required inside `scheduling` or `billing`).
     - Partition `audit_logs` and `outbox_events` monthly by `created_at`.
     - Adopt a hybrid **pool + silo** database topology for regulated/high-volume enterprise tenants routed by `tenant_id`.
