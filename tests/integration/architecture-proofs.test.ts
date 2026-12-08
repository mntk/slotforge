import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer, type BuiltServer } from '../../apps/api/src/server.js';
import { signWebhookPayload } from '../../apps/api/src/modules/billing/index.js';
import { runMigrations } from '../../apps/api/src/scripts/migrate.js';
import { runSeed, SEED_IDS } from '../../apps/api/src/scripts/seed.js';
import { createWorkerPool, OutboxProcessor } from '../../apps/worker/src/processor.js';

const { Client } = pg;

const ADMIN_URL =
  process.env.DATABASE_ADMIN_URL ??
  'postgres://slotforge_admin:slotforge_admin_dev@127.0.0.1:5433/slotforge';
const APP_URL =
  process.env.DATABASE_URL ??
  'postgres://slotforge_app:slotforge_app_dev@127.0.0.1:5433/slotforge';
const WORKER_URL =
  process.env.WORKER_DATABASE_URL ??
  'postgres://slotforge_worker:slotforge_worker_dev@127.0.0.1:5433/slotforge';

const WEBHOOK_SECRET = 'test-webhook-secret';
const JWT_SECRET = 'test-jwt-secret-32-chars-minimum!';

describe('SlotForge Architectural Proof Tests (Live PostgreSQL 16)', () => {
  let built: BuiltServer;
  let workerPool: pg.Pool;
  let processor: OutboxProcessor;
  let nordicOwnerToken: string;
  let nordicCustomerToken: string;
  let zadarOwnerToken: string;

  beforeAll(async () => {
    await runMigrations(ADMIN_URL);
    await runSeed(ADMIN_URL);

    // Clean mutable test tables while preserving seeded tenants, users, and resources
    const admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    try {
      await admin.query(`
        TRUNCATE TABLE notification_deliveries, outbox_events, processed_webhooks,
                       idempotency_keys, invoices, bookings, audit_logs RESTART IDENTITY CASCADE;
        DELETE FROM users WHERE email LIKE 'rbac-%@nordic.demo';
        UPDATE tenant_settings SET simulate_notification_outage = false;
      `);
    } finally {
      await admin.end();
    }

    built = await buildServer({
      databaseUrl: APP_URL,
      databaseAdminUrl: ADMIN_URL,
      jwtSecret: JWT_SECRET,
      webhookSecret: WEBHOOK_SECRET
    });
    await built.app.ready();

    workerPool = createWorkerPool(WORKER_URL);
    processor = new OutboxProcessor(workerPool, 3, 10);

    const login = async (tenantSlug: string, email: string) => {
      const res = await built.app.inject({
        method: 'POST',
        url: '/api/auth/demo-login',
        payload: { tenantSlug, email }
      });
      expect(res.statusCode).toBe(200);
      return (res.json() as { token: string }).token;
    };

    nordicOwnerToken = await login('nordic-clinic', 'owner@nordic.demo');
    nordicCustomerToken = await login('nordic-clinic', 'patient@nordic.demo');
    zadarOwnerToken = await login('studio-zadar', 'owner@zadar.demo');
  });

  afterAll(async () => {
    await workerPool?.end();
    await built?.app.close();
    const admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    try {
      await admin.query("DELETE FROM users WHERE email LIKE 'rbac-%@nordic.demo'");
    } finally {
      await admin.end();
    }
  });

  it('PROOF 1 (Concurrency): 20 parallel booking requests for the same slot yield exactly 1 × 201 and 19 × 409', async () => {
    const startsAt = '2026-12-20T10:00:00.000Z';
    const endsAt = '2026-12-20T11:00:00.000Z';

    const requests = Array.from({ length: 20 }, (_, idx) =>
      built.app.inject({
        method: 'POST',
        url: '/api/bookings',
        headers: {
          authorization: `Bearer ${nordicOwnerToken}`,
          'idempotency-key': `concurrent-key-${idx}-${randomUUID()}`
        },
        payload: {
          resourceId: SEED_IDS.resources.nordicMri,
          title: `Concurrent MRI Slot #${idx}`,
          startsAt,
          endsAt
        }
      })
    );

    const responses = await Promise.all(requests);
    const created = responses.filter((r) => r.statusCode === 201);
    const conflicts = responses.filter((r) => r.statusCode === 409);

    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(19);
    expect(conflicts[0]!.json().error.code).toBe('SLOT_ALREADY_BOOKED');
  });

  it('PROOF 2 (PostgreSQL RLS Tenant Isolation): Tenant B cannot see Tenant A rows even with raw SELECT *', async () => {
    // 1. API-level isolation: Studio Zadar sees 0 bookings from Nordic Clinic
    const zadarBookingsRes = await built.app.inject({
      method: 'GET',
      url: '/api/bookings',
      headers: { authorization: `Bearer ${zadarOwnerToken}` }
    });
    expect(zadarBookingsRes.statusCode).toBe(200);
    expect(zadarBookingsRes.json().bookings).toHaveLength(0);

    // 2. Direct SQL proof under `slotforge_app` role (NOBYPASSRLS) with NO WHERE clause
    const appClient = new Client({ connectionString: APP_URL });
    await appClient.connect();
    try {
      await appClient.query('BEGIN');
      await appClient.query("SELECT set_config('app.current_tenant_id', $1, true)", [
        SEED_IDS.tenants.studioZadar
      ]);
      const leakedBookings = await appClient.query('SELECT id, tenant_id FROM bookings');
      const visibleResources = await appClient.query<{ tenant_id: string }>('SELECT tenant_id FROM resources');
      await appClient.query('COMMIT');

      expect(leakedBookings.rowCount).toBe(0);
      expect(visibleResources.rows.every((r) => r.tenant_id === SEED_IDS.tenants.studioZadar)).toBe(true);

      // 3. Direct SQL proof that `audit_logs` is append-only for `slotforge_app` (UPDATE/DELETE denied)
      await appClient.query('BEGIN');
      await appClient.query("SELECT set_config('app.current_tenant_id', $1, true)", [
        SEED_IDS.tenants.nordicClinic
      ]);
      await expect(appClient.query('DELETE FROM audit_logs')).rejects.toMatchObject({ code: '42501' });
      await appClient.query('ROLLBACK');
    } finally {
      await appClient.end();
    }
  });

  it('PROOF 3 (RBAC): CUSTOMER role is blocked with 403 from creating resources and toggling ops, and public register cannot self-escalate', async () => {
    const res = await built.app.inject({
      method: 'POST',
      url: '/api/resources',
      headers: { authorization: `Bearer ${nordicCustomerToken}` },
      payload: {
        name: 'Unauthorized Room',
        category: 'Test',
        hourlyRateCents: 5000
      }
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');

    const outageRes = await built.app.inject({
      method: 'POST',
      url: '/api/ops/simulate-outage',
      headers: { authorization: `Bearer ${nordicCustomerToken}` },
      payload: { enabled: true }
    });
    expect(outageRes.statusCode).toBe(403);
    expect(outageRes.json().error.code).toBe('FORBIDDEN');

    const replayRes = await built.app.inject({
      method: 'POST',
      url: `/api/ops/outbox/${randomUUID()}/replay`,
      headers: { authorization: `Bearer ${nordicCustomerToken}` },
      payload: {}
    });
    expect(replayRes.statusCode).toBe(403);
    expect(replayRes.json().error.code).toBe('FORBIDDEN');

    // Public registration always assigns CUSTOMER even if caller attempts to pass role: 'OWNER'
    const regRes = await built.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        tenantSlug: 'nordic-clinic',
        email: `rbac-${randomUUID().slice(0, 8)}@nordic.demo`,
        fullName: 'Public Registrant',
        password: 'Password123!',
        role: 'OWNER'
      }
    });
    expect(regRes.statusCode).toBe(201);
    expect(regRes.json().user.role).toBe('CUSTOMER');
  });

  it('PROOF 4 (Idempotency & HMAC Payment Webhook): duplicate keys & replayed webhooks produce zero duplicates', async () => {
    const idemKey = `idem-${randomUUID()}`;
    const bookingPayload = {
      resourceId: SEED_IDS.resources.nordicConsult,
      title: 'Cardiology Follow-up',
      startsAt: '2026-12-21T14:00:00.000Z',
      endsAt: '2026-12-21T15:00:00.000Z'
    };

    const first = await built.app.inject({
      method: 'POST',
      url: '/api/bookings',
      headers: { authorization: `Bearer ${nordicCustomerToken}`, 'idempotency-key': idemKey },
      payload: bookingPayload
    });
    expect(first.statusCode).toBe(201);
    const firstBody = first.json();
    expect(firstBody.idempotentReplay).toBe(false);

    // Replay exact same Idempotency-Key
    const replay = await built.app.inject({
      method: 'POST',
      url: '/api/bookings',
      headers: { authorization: `Bearer ${nordicCustomerToken}`, 'idempotency-key': idemKey },
      payload: bookingPayload
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().idempotentReplay).toBe(true);
    expect(replay.json().booking.id).toBe(firstBody.booking.id);

    // Forged webhook signature must be rejected with 401
    const webhookBody = {
      eventId: `evt_${randomUUID()}`,
      tenantId: SEED_IDS.tenants.nordicClinic,
      invoiceId: firstBody.invoice.id,
      bookingId: firstBody.booking.id,
      amountCents: firstBody.invoice.amountCents,
      externalPaymentRef: 'psp_ref_001',
      outcome: 'SUCCEEDED'
    };
    const forged = await built.app.inject({
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: { 'x-webhook-signature': 'sha256=invalid' },
      payload: webhookBody
    });
    expect(forged.statusCode).toBe(401);

    // Legitimately signed FAILED payment webhook must NOT confirm booking or mark invoice PAID
    const failedWebhookBody = {
      ...webhookBody,
      eventId: `evt_fail_${randomUUID()}`,
      outcome: 'FAILED'
    };
    const failedSig = signWebhookPayload(JSON.stringify(failedWebhookBody), WEBHOOK_SECRET);
    const failedRes = await built.app.inject({
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: { 'x-webhook-signature': failedSig },
      payload: failedWebhookBody
    });
    expect(failedRes.statusCode).toBe(200);
    expect(failedRes.json().duplicate).toBe(false);
    expect(failedRes.json().invoice.status).toBe('PENDING');
    expect(failedRes.json().bookingStatus).toBe('PENDING_PAYMENT');

    // Legitimately signed HMAC webhook confirms booking and marks invoice PAID
    const validSig = signWebhookPayload(JSON.stringify(webhookBody), WEBHOOK_SECRET);
    const accepted = await built.app.inject({
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: { 'x-webhook-signature': validSig },
      payload: webhookBody
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().duplicate).toBe(false);
    expect(accepted.json().invoice.status).toBe('PAID');
    expect(accepted.json().bookingStatus).toBe('CONFIRMED');

    // Replaying exact same webhook eventId is safely deduplicated
    const duplicate = await built.app.inject({
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: { 'x-webhook-signature': validSig },
      payload: webhookBody
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json().duplicate).toBe(true);
  });

  it('PROOF 5 (Transactional Outbox, Backoff, Dead-Letter Queue & Replay): worker handles outage and recovers', async () => {
    // Drain any previous outbox events first
    await processor.processBatch(50);

    // Enable downstream outage simulation for Studio Zadar
    const toggleOn = await built.app.inject({
      method: 'POST',
      url: '/api/ops/simulate-outage',
      headers: { authorization: `Bearer ${zadarOwnerToken}` },
      payload: { enabled: true }
    });
    expect(toggleOn.statusCode).toBe(200);

    // Create a booking in Studio Zadar -> writes BookingCreated outbox event atomically
    const bookingRes = await built.app.inject({
      method: 'POST',
      url: '/api/bookings',
      headers: {
        authorization: `Bearer ${zadarOwnerToken}`,
        'idempotency-key': `zadar-${randomUUID()}`
      },
      payload: {
        resourceId: SEED_IDS.resources.zadarStudioA,
        title: 'Live Vocal Tracking',
        startsAt: '2026-12-22T12:00:00.000Z',
        endsAt: '2026-12-22T14:00:00.000Z'
      }
    });
    expect(bookingRes.statusCode).toBe(201);

    // Run 3 worker cycles (with short 10ms base backoff configured on test processor) -> moves to DEAD_LETTER
    for (let i = 0; i < 3; i += 1) {
      await new Promise((r) => setTimeout(r, 250));
      await processor.processBatch(10);
    }

    const opsAfterFailure = await built.app.inject({
      method: 'GET',
      url: '/api/ops/overview',
      headers: { authorization: `Bearer ${zadarOwnerToken}` }
    });
    const deadEvent = opsAfterFailure.json().outbox.find(
      (e: { status: string }) => e.status === 'DEAD_LETTER'
    );
    expect(deadEvent).toBeDefined();
    expect(deadEvent.attempts).toBe(3);

    // Recover downstream, replay DEAD_LETTER event, and verify worker delivers it
    await built.app.inject({
      method: 'POST',
      url: '/api/ops/simulate-outage',
      headers: { authorization: `Bearer ${zadarOwnerToken}` },
      payload: { enabled: false }
    });
    const replayRes = await built.app.inject({
      method: 'POST',
      url: `/api/ops/outbox/${deadEvent.id}/replay`,
      headers: { authorization: `Bearer ${zadarOwnerToken}` },
      payload: {}
    });
    expect(replayRes.statusCode).toBe(200);
    expect(replayRes.json().event.status).toBe('PENDING');

    const recoveredSummary = await processor.processBatch(10);
    expect(recoveredSummary.processed).toBeGreaterThanOrEqual(1);

    const opsAfterRecovery = await built.app.inject({
      method: 'GET',
      url: '/api/ops/overview',
      headers: { authorization: `Bearer ${zadarOwnerToken}` }
    });
    const recoveredEvent = opsAfterRecovery.json().outbox.find(
      (e: { id: string }) => e.id === deadEvent.id
    );
    expect(recoveredEvent.status).toBe('PROCESSED');
    const deliveredRow = opsAfterRecovery.json().deliveries.find(
      (d: { outboxEventId: string; status: string }) =>
        d.outboxEventId === deadEvent.id && d.status === 'DELIVERED'
    );
    expect(deliveredRow).toBeDefined();
  });
});
