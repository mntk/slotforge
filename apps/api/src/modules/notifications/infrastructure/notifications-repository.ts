import type { AuditLog, NotificationDelivery, OutboxEvent, OutboxStatus } from '@slotforge/contracts';
import type { DbClient } from '../../../shared/db.js';

interface OutboxRow {
  id: string;
  tenant_id: string;
  event_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  last_error: string | null;
  trace_id: string | null;
  created_at: Date;
  processed_at: Date | null;
}

interface DeliveryRow {
  id: string;
  tenant_id: string;
  outbox_event_id: string;
  channel: string;
  recipient: string;
  subject: string;
  status: 'DELIVERED' | 'FAILED' | 'DEAD_LETTER';
  attempt: number;
  error_message: string | null;
  trace_id: string | null;
  created_at: Date;
}

interface AuditRow {
  id: string;
  tenant_id: string;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  metadata: Record<string, unknown>;
  trace_id: string | null;
  created_at: Date;
}

function mapOutbox(r: OutboxRow): OutboxEvent {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    eventType: r.event_type,
    aggregateId: r.aggregate_id,
    payload: r.payload,
    status: r.status,
    attempts: r.attempts,
    lastError: r.last_error,
    traceId: r.trace_id,
    createdAt: r.created_at.toISOString(),
    processedAt: r.processed_at ? r.processed_at.toISOString() : null
  };
}

export class NotificationsRepository {
  async listOutboxEvents(client: DbClient, limit = 40): Promise<OutboxEvent[]> {
    const res = await client.query<OutboxRow>(
      `SELECT id, tenant_id, event_type, aggregate_id, payload, status, attempts, last_error, trace_id, created_at, processed_at
       FROM outbox_events
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit]
    );
    return res.rows.map(mapOutbox);
  }

  async listDeliveries(client: DbClient, limit = 40): Promise<NotificationDelivery[]> {
    const res = await client.query<DeliveryRow>(
      `SELECT id, tenant_id, outbox_event_id, channel, recipient, subject, status, attempt, error_message, trace_id, created_at
       FROM notification_deliveries
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      outboxEventId: r.outbox_event_id,
      channel: r.channel,
      recipient: r.recipient,
      subject: r.subject,
      status: r.status,
      attempt: r.attempt,
      errorMessage: r.error_message,
      traceId: r.trace_id,
      createdAt: r.created_at.toISOString()
    }));
  }

  async listAuditLogs(client: DbClient, limit = 40): Promise<AuditLog[]> {
    const res = await client.query<AuditRow>(
      `SELECT id, tenant_id, actor_id, actor_role, action, entity_type, entity_id, metadata, trace_id, created_at
       FROM audit_logs
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      actorId: r.actor_id,
      actorRole: r.actor_role,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      metadata: r.metadata,
      traceId: r.trace_id,
      createdAt: r.created_at.toISOString()
    }));
  }

  async getOutageSimulation(client: DbClient): Promise<boolean> {
    const res = await client.query<{ simulate_notification_outage: boolean }>(
      'SELECT simulate_notification_outage FROM tenant_settings LIMIT 1'
    );
    return res.rows[0]?.simulate_notification_outage ?? false;
  }

  async setOutageSimulation(client: DbClient, tenantId: string, enabled: boolean): Promise<boolean> {
    const res = await client.query<{ simulate_notification_outage: boolean }>(
      `INSERT INTO tenant_settings (tenant_id, simulate_notification_outage, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (tenant_id)
       DO UPDATE SET simulate_notification_outage = EXCLUDED.simulate_notification_outage, updated_at = now()
       RETURNING simulate_notification_outage`,
      [tenantId, enabled]
    );
    return res.rows[0]!.simulate_notification_outage;
  }

  async replayOutboxEvent(client: DbClient, eventId: string): Promise<OutboxEvent | null> {
    const res = await client.query<OutboxRow>(
      `UPDATE outbox_events
       SET status = 'PENDING', attempts = 0, last_error = NULL, next_attempt_at = now(), processed_at = NULL
       WHERE id = $1
       RETURNING id, tenant_id, event_type, aggregate_id, payload, status, attempts, last_error, trace_id, created_at, processed_at`,
      [eventId]
    );
    return res.rows[0] ? mapOutbox(res.rows[0]) : null;
  }
}
