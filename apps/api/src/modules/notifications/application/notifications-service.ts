import type { AuditLog, AuthUser, NotificationDelivery, OutboxEvent } from '@slotforge/contracts';
import { appendAuditLog, withTenantTransaction, type DbPool } from '../../../shared/db.js';
import { NotFoundError } from '../../../shared/errors.js';
import { NotificationsRepository } from '../infrastructure/notifications-repository.js';

export class NotificationsService {
  private readonly repo = new NotificationsRepository();

  constructor(private readonly pool: DbPool) {}

  async getOpsOverview(actor: AuthUser): Promise<{
    outbox: OutboxEvent[];
    deliveries: NotificationDelivery[];
    auditLogs: AuditLog[];
    simulateOutage: boolean;
  }> {
    return withTenantTransaction(this.pool, actor.tenantId, async (tx) => {
      const outbox = await this.repo.listOutboxEvents(tx);
      const deliveries = await this.repo.listDeliveries(tx);
      const auditLogs = await this.repo.listAuditLogs(tx);
      const simulateOutage = await this.repo.getOutageSimulation(tx);
      return { outbox, deliveries, auditLogs, simulateOutage };
    });
  }

  async setOutageSimulation(actor: AuthUser, enabled: boolean): Promise<{ simulateOutage: boolean }> {
    return withTenantTransaction(this.pool, actor.tenantId, async (tx) => {
      const simulateOutage = await this.repo.setOutageSimulation(tx, actor.tenantId, enabled);
      await appendAuditLog(tx, {
        tenantId: actor.tenantId,
        actorId: actor.id,
        actorRole: actor.role,
        action: enabled ? 'NOTIFICATION_OUTAGE_SIMULATION_ENABLED' : 'NOTIFICATION_OUTAGE_SIMULATION_DISABLED',
        entityType: 'tenant_settings',
        entityId: actor.tenantId,
        metadata: { enabled }
      });
      return { simulateOutage };
    });
  }

  async replayOutboxEvent(actor: AuthUser, eventId: string): Promise<{ event: OutboxEvent }> {
    return withTenantTransaction(this.pool, actor.tenantId, async (tx) => {
      const event = await this.repo.replayOutboxEvent(tx, eventId);
      if (!event) {
        throw new NotFoundError('Outbox event not found in tenant');
      }
      await appendAuditLog(tx, {
        tenantId: actor.tenantId,
        actorId: actor.id,
        actorRole: actor.role,
        action: 'OUTBOX_EVENT_REPLAYED',
        entityType: 'outbox_event',
        entityId: event.id,
        metadata: { eventType: event.eventType }
      });
      return { event };
    });
  }
}
