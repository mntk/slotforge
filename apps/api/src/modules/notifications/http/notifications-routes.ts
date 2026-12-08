import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ValidationError } from '../../../shared/errors.js';
import { requireRoles } from '../../identity/index.js';
import type { NotificationsService } from '../application/notifications-service.js';

const OutageToggleSchema = z.object({
  enabled: z.boolean()
});

export function registerNotificationsRoutes(
  app: FastifyInstance,
  service: NotificationsService,
  authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
): void {
  app.get(
    '/api/ops/overview',
    {
      preHandler: [authenticate],
      schema: {
        tags: ['Operations'],
        summary: 'Inspect tenant outbox events, notification deliveries, and audit logs'
      }
    },
    async (request) => service.getOpsOverview(request.authUser!)
  );

  app.post(
    '/api/ops/simulate-outage',
    {
      preHandler: [authenticate, requireRoles('OWNER', 'STAFF')],
      schema: {
        tags: ['Operations'],
        summary: 'Toggle simulated email/webhook outage to demonstrate retries & DLQ'
      }
    },
    async (request) => {
      const parsed = OutageToggleSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError('Invalid outage toggle payload', parsed.error.flatten());
      }
      return service.setOutageSimulation(request.authUser!, parsed.data.enabled);
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/ops/outbox/:id/replay',
    {
      preHandler: [authenticate, requireRoles('OWNER', 'STAFF')],
      schema: {
        tags: ['Operations'],
        summary: 'Reset a DEAD_LETTER or FAILED outbox event back to PENDING for worker retry'
      }
    },
    async (request) => service.replayOutboxEvent(request.authUser!, request.params.id)
  );
}
