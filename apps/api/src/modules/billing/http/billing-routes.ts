import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PaymentWebhookPayloadSchema } from '@slotforge/contracts';
import { z } from 'zod';
import { ValidationError } from '../../../shared/errors.js';
import type { BillingService } from '../application/billing-service.js';

const SimulatePaymentBodySchema = z.object({
  eventId: z.string().min(4).optional()
});

export function registerBillingRoutes(
  app: FastifyInstance,
  service: BillingService,
  authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
): void {
  app.get(
    '/api/invoices',
    {
      preHandler: [authenticate],
      schema: { tags: ['Billing'], summary: 'List invoices in current tenant' }
    },
    async (request) => {
      const invoices = await service.listInvoices(request.authUser!);
      return { invoices };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/invoices/:id/simulate-payment',
    {
      preHandler: [authenticate],
      schema: {
        tags: ['Billing'],
        summary: 'Generate and dispatch an HMAC-signed payment webhook (supports eventId replay)'
      }
    },
    async (request) => {
      const parsed = SimulatePaymentBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError('Invalid simulate-payment payload', parsed.error.flatten());
      }
      return service.simulateSignedPaymentForInvoice(
        request.authUser!,
        request.params.id,
        parsed.data.eventId
      );
    }
  );

  app.post(
    '/api/webhooks/payments',
    {
      schema: {
        tags: ['Billing'],
        summary: 'External payment provider webhook (HMAC-SHA256 verified + idempotent)'
      }
    },
    async (request) => {
      const parsed = PaymentWebhookPayloadSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError('Invalid webhook payload', parsed.error.flatten());
      }
      const rawBody = JSON.stringify(request.body);
      const signature = request.headers['x-webhook-signature'];
      return service.handleSignedPaymentWebhook(
        rawBody,
        typeof signature === 'string' ? signature : undefined,
        parsed.data
      );
    }
  );
}
