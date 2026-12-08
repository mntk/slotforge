import pg from 'pg';
import { getActiveTraceId, serializeActiveTraceParent, withSpan } from '@slotforge/observability';

const { Pool } = pg;

export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;

export function createDbPool(connectionString: string): DbPool {
  return new Pool({
    connectionString,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000
  });
}

/**
 * Executes a callback inside an explicit PostgreSQL transaction with
 * `app.current_tenant_id` bound via `set_config(..., true)` (transaction-local).
 * Combined with FORCE ROW LEVEL SECURITY and the NOBYPASSRLS `slotforge_app` role,
 * PostgreSQL rejects or hides any row outside `tenantId`.
 */
export async function withTenantTransaction<T>(
  pool: DbPool,
  tenantId: string,
  fn: (client: DbClient) => Promise<T>
): Promise<T> {
  return withSpan(
    'slotforge-api',
    'db.tenant_transaction',
    { 'slotforge.tenant_id': tenantId },
    async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
  );
}

export interface OutboxInput {
  tenantId: string;
  eventType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

export async function appendOutboxEvent(client: DbClient, input: OutboxInput): Promise<string> {
  const traceparent = serializeActiveTraceParent();
  const traceId = getActiveTraceId();
  const res = await client.query<{ id: string }>(
    `INSERT INTO outbox_events (tenant_id, event_type, aggregate_id, payload, traceparent, trace_id)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)
     RETURNING id`,
    [input.tenantId, input.eventType, input.aggregateId, JSON.stringify(input.payload), traceparent, traceId]
  );
  return res.rows[0]!.id;
}

export interface AuditInput {
  tenantId: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
}

export async function appendAuditLog(client: DbClient, input: AuditInput): Promise<void> {
  const traceId = getActiveTraceId();
  await client.query(
    `INSERT INTO audit_logs (tenant_id, actor_id, actor_role, action, entity_type, entity_id, metadata, trace_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      input.tenantId,
      input.actorId,
      input.actorRole,
      input.action,
      input.entityType,
      input.entityId,
      JSON.stringify(input.metadata ?? {}),
      traceId
    ]
  );
}
