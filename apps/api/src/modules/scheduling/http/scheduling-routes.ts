import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { CreateBookingRequestSchema, CreateResourceRequestSchema } from '@slotforge/contracts';
import { ValidationError } from '../../../shared/errors.js';
import { requireRoles } from '../../identity/index.js';
import type { SchedulingService } from '../application/scheduling-service.js';

export function registerSchedulingRoutes(
  app: FastifyInstance,
  service: SchedulingService,
  authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
): void {
  app.get(
    '/api/resources',
    {
      preHandler: [authenticate],
      schema: { tags: ['Scheduling'], summary: 'List tenant bookable resources' }
    },
    async (request) => {
      const resources = await service.listResources(request.authUser!);
      return { resources };
    }
  );

  app.post(
    '/api/resources',
    {
      preHandler: [authenticate, requireRoles('OWNER', 'STAFF')],
      schema: { tags: ['Scheduling'], summary: 'Create a bookable resource (OWNER/STAFF only)' }
    },
    async (request, reply) => {
      const parsed = CreateResourceRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError('Invalid resource payload', parsed.error.flatten());
      }
      const resource = await service.createResource(request.authUser!, parsed.data);
      return reply.code(201).send({ resource });
    }
  );

  app.get(
    '/api/bookings',
    {
      preHandler: [authenticate],
      schema: { tags: ['Scheduling'], summary: 'List bookings in current tenant' }
    },
    async (request) => {
      const bookings = await service.listBookings(request.authUser!);
      return { bookings };
    }
  );

  app.post(
    '/api/bookings',
    {
      preHandler: [authenticate],
      schema: {
        tags: ['Scheduling'],
        summary: 'Create a booking (idempotent via Idempotency-Key; DB-enforced overlap exclusion)'
      }
    },
    async (request, reply) => {
      const parsed = CreateBookingRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError('Invalid booking payload', parsed.error.flatten());
      }
      const rawKey = request.headers['idempotency-key'];
      const idempotencyKey = typeof rawKey === 'string' && rawKey.trim().length > 0 ? rawKey.trim() : undefined;
      const result = await service.createBooking(request.authUser!, parsed.data, idempotencyKey);
      return reply.code(result.idempotentReplay ? 200 : 201).send(result);
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/bookings/:id/cancel',
    {
      preHandler: [authenticate],
      schema: { tags: ['Scheduling'], summary: 'Cancel an existing booking and void its pending invoice' }
    },
    async (request) => {
      const booking = await service.cancelBooking(request.authUser!, request.params.id);
      return { booking };
    }
  );
}
