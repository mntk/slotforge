# SlotForge — C4 Architecture & Runtime Flow Diagrams

## Level 1: System Context

```mermaid
flowchart LR
    OWNER["Tenant Owner / Staff<br/>(Manages resources & ops)"] --> SF["SlotForge Platform<br/>Multi-Tenant Booking & Billing"]
    CUST["Tenant Customer<br/>(Reserves slots & pays)"] --> SF
    PSP["Payment Provider (PSP)<br/>(Signed HMAC Webhooks)"] -->|"POST /api/webhooks/payments"| SF
    SF -->|"Async Notifications<br/>(Email / Webhooks)"| MAIL["Downstream Notification Channel"]
    SF -.->|"OTLP HTTP Traces"| OBS["Jaeger / OpenTelemetry"]
```

## Level 2: Container Architecture

```mermaid
flowchart TB
    WEB["apps/web<br/>React 18 + Vite (FSD)<br/>Typed @slotforge/contracts client"]
    API["apps/api<br/>Fastify Modular Monolith<br/>(Node.js + TypeScript)"]
    WORKER["apps/worker<br/>Async Outbox Relay<br/>(Node.js + TypeScript)"]
    PG[("PostgreSQL 16<br/>RLS + btree_gist Exclusion<br/>Outbox + Audit Log")]
    JAEGER["Jaeger All-in-One<br/>OTLP Collector + UI"]

    WEB -->|"HTTPS JSON + JWT<br/>Idempotency-Key + traceparent"| API
    API -->|"slotforge_app role<br/>NOBYPASSRLS + SET LOCAL"| PG
    WORKER -->|"slotforge_worker role<br/>FOR UPDATE SKIP LOCKED"| PG
    API -.->|"OTLP :4318"| JAEGER
    WORKER -.->|"OTLP :4318"| JAEGER
```

## Level 3: API Component Boundaries (Acyclic DAG)

```mermaid
flowchart TD
    ROOT["server.ts<br/>Composition Root"] --> ID["identity<br/>(Auth, JWT, RBAC)"]
    ROOT --> SCH["scheduling<br/>(Resources, Bookings)"]
    ROOT --> BIL["billing<br/>(Invoices, HMAC Webhooks)"]
    ROOT --> NOTIF["notifications<br/>(Ops, Audit, Outbox Replay)"]

    SCH -->|"uses auth guard"| ID
    BIL -->|"uses auth guard"| ID
    NOTIF -->|"uses auth guard"| ID
    SCH -.->|"BillingPort interface<br/>injected by Composition Root"| BIL
    BIL -.->|"SchedulingConfirmationPort<br/>injected by Composition Root"| SCH
```

> Boundary enforcement is automated in CI via `.dependency-cruiser.cjs`.

## Flow 1: Concurrent Double-Booking & Idempotency Path

```mermaid
sequenceDiagram
    participant C1 as Client A (Key K1)
    participant C2 as Client B (Key K2)
    participant API as Fastify API
    participant PG as PostgreSQL 16 (RLS + GiST)

    par Concurrent requests for exact same slot
        C1->>API: POST /api/bookings (Idempotency-Key: K1)
        C2->>API: POST /api/bookings (Idempotency-Key: K2)
    end

    API->>PG: BEGIN + SET LOCAL app.current_tenant_id
    API->>PG: INSERT INTO bookings ... (C1)
    API->>PG: INSERT INTO bookings ... (C2)
    PG-->>API: C1 succeeds (creates invoice + outbox row + idempotency key)
    PG-->>API: C2 fails with SQLSTATE 23P01 (bookings_no_overlap)
    API-->>C1: 201 Created (booking + invoice + traceId)
    API-->>C2: 409 Conflict (SLOT_ALREADY_BOOKED)
```

## Flow 2: Payment Webhook & Outbox Failure / DLQ Path

```mermaid
sequenceDiagram
    participant PSP as Payment Webhook
    participant API as Billing Module
    participant PG as PostgreSQL 16
    participant W as Outbox Worker

    PSP->>API: POST /api/webhooks/payments + X-Webhook-Signature
    API->>API: Constant-time HMAC-SHA256 verification
    API->>PG: BEGIN + INSERT processed_webhooks (ON CONFLICT DO NOTHING)
    alt Duplicate eventId
        PG-->>API: 0 rows inserted
        API-->>PSP: 200 OK (duplicate: true)
    else New eventId
        API->>PG: UPDATE invoices = PAID, UPDATE bookings = CONFIRMED
        API->>PG: INSERT outbox_events (PaymentSucceeded + traceparent)
        API->>PG: COMMIT
        API-->>PSP: 200 OK (duplicate: false)
    end

    loop Worker poll (FOR UPDATE SKIP LOCKED)
        W->>PG: Claim PENDING/FAILED outbox rows
        alt Downstream 503 outage
            W->>PG: attempts++ & schedule exponential backoff (or DEAD_LETTER at max attempts)
        else Downstream healthy
            W->>PG: INSERT notification_deliveries (DELIVERED) & mark PROCESSED
        end
    end
```
