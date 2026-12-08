import { randomUUID } from 'node:crypto';
import type { AuthUser, Booking, Invoice, PaymentWebhookPayload } from '@slotforge/contracts';
import {
  appendAuditLog,
  appendOutboxEvent,
  withTenantTransaction,
  type DbClient,
  type DbPool
} from '../../../shared/db.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../../../shared/errors.js';
import { signWebhookPayload, verifyWebhookSignature } from '../domain/webhook-signature.js';
import { BillingRepository } from '../infrastructure/billing-repository.js';

export interface SchedulingConfirmationPort {
  confirmBookingInTx(tx: DbClient, bookingId: string): Promise<Booking>;
}

export class BillingService {
  private readonly repo = new BillingRepository();

  constructor(
    private readonly pool: DbPool,
    private readonly webhookSecret: string,
    private readonly schedulingPort: SchedulingConfirmationPort
  ) {}

  async createInvoiceInTx(
    tx: DbClient,
    input: { tenantId: string; bookingId: string; amountCents: number; currency: string }
  ): Promise<Invoice> {
    return this.repo.createInvoice(tx, input);
  }

  async voidInvoiceInTx(tx: DbClient, bookingId: string): Promise<void> {
    await this.repo.voidInvoiceByBookingId(tx, bookingId);
  }

  async listInvoices(actor: AuthUser): Promise<Invoice[]> {
    return withTenantTransaction(this.pool, actor.tenantId, (tx) => this.repo.listInvoices(tx));
  }

  async handleSignedPaymentWebhook(
    rawBody: string,
    signatureHeader: string | undefined,
    payload: PaymentWebhookPayload
  ): Promise<{ duplicate: boolean; eventId: string; invoice: Invoice; bookingStatus: string }> {
    if (!verifyWebhookSignature(rawBody, signatureHeader, this.webhookSecret)) {
      throw new UnauthorizedError('Invalid X-Webhook-Signature HMAC');
    }

    return withTenantTransaction(this.pool, payload.tenantId, async (tx) => {
      const invoice = await this.repo.findInvoiceByIdForUpdate(tx, payload.invoiceId);
      if (!invoice) {
        throw new NotFoundError('Invoice not found in tenant');
      }

      const isNew = await this.repo.recordWebhookEventIfNew(
        tx,
        payload.tenantId,
        payload.eventId,
        invoice.id
      );

      if (!isNew) {
        await appendAuditLog(tx, {
          tenantId: payload.tenantId,
          actorId: null,
          actorRole: 'WEBHOOK',
          action: 'PAYMENT_WEBHOOK_DUPLICATE_IGNORED',
          entityType: 'invoice',
          entityId: invoice.id,
          metadata: { eventId: payload.eventId }
        });
        return {
          duplicate: true,
          eventId: payload.eventId,
          invoice,
          bookingStatus: invoice.status === 'PAID' ? 'CONFIRMED' : 'PENDING_PAYMENT'
        };
      }

      if (invoice.status === 'VOID') {
        throw new ConflictError('Cannot pay a voided invoice', 'INVOICE_VOID');
      }

      if (payload.outcome === 'FAILED') {
        await appendAuditLog(tx, {
          tenantId: payload.tenantId,
          actorId: null,
          actorRole: 'WEBHOOK',
          action: 'PAYMENT_FAILED',
          entityType: 'invoice',
          entityId: invoice.id,
          metadata: {
            eventId: payload.eventId,
            bookingId: invoice.bookingId,
            externalPaymentRef: payload.externalPaymentRef
          }
        });

        return {
          duplicate: false,
          eventId: payload.eventId,
          invoice,
          bookingStatus: invoice.status === 'PAID' ? 'CONFIRMED' : 'PENDING_PAYMENT'
        };
      }

      const paidInvoice =
        invoice.status === 'PAID'
          ? invoice
          : await this.repo.markInvoicePaid(tx, invoice.id, payload.externalPaymentRef);

      const confirmedBooking = await this.schedulingPort.confirmBookingInTx(tx, invoice.bookingId);

      await appendOutboxEvent(tx, {
        tenantId: payload.tenantId,
        eventType: 'PaymentSucceeded',
        aggregateId: paidInvoice.id,
        payload: {
          invoiceId: paidInvoice.id,
          bookingId: confirmedBooking.id,
          resourceName: confirmedBooking.resourceName ?? 'Resource',
          customerEmail: confirmedBooking.customerEmail ?? 'customer@tenant.local',
          amountCents: paidInvoice.amountCents,
          currency: paidInvoice.currency,
          externalPaymentRef: payload.externalPaymentRef
        }
      });

      await appendAuditLog(tx, {
        tenantId: payload.tenantId,
        actorId: null,
        actorRole: 'WEBHOOK',
        action: 'PAYMENT_SUCCEEDED',
        entityType: 'invoice',
        entityId: paidInvoice.id,
        metadata: {
          eventId: payload.eventId,
          bookingId: confirmedBooking.id,
          externalPaymentRef: payload.externalPaymentRef
        }
      });

      return {
        duplicate: false,
        eventId: payload.eventId,
        invoice: paidInvoice,
        bookingStatus: confirmedBooking.status
      };
    });
  }

  /**
   * Demo helper used by the UI to construct a legitimately HMAC-signed webhook payload
   * and feed it straight through the real webhook handler (or replay an existing eventId).
   */
  async simulateSignedPaymentForInvoice(
    actor: AuthUser,
    invoiceId: string,
    explicitEventId?: string
  ): Promise<{ duplicate: boolean; eventId: string; invoice: Invoice; bookingStatus: string }> {
    const invoice = await withTenantTransaction(this.pool, actor.tenantId, (tx) =>
      this.repo.findInvoiceByIdForUpdate(tx, invoiceId)
    );
    if (!invoice) {
      throw new NotFoundError('Invoice not found');
    }

    const eventId = explicitEventId ?? `evt_pay_${invoice.id.slice(0, 8)}_${randomUUID().slice(0, 6)}`;
    const payload: PaymentWebhookPayload = {
      eventId,
      tenantId: actor.tenantId,
      invoiceId: invoice.id,
      bookingId: invoice.bookingId,
      amountCents: invoice.amountCents,
      externalPaymentRef: `psp_${invoice.id.slice(0, 12)}`,
      outcome: 'SUCCEEDED'
    };

    const rawBody = JSON.stringify(payload);
    const signature = signWebhookPayload(rawBody, this.webhookSecret);
    return this.handleSignedPaymentWebhook(rawBody, signature, payload);
  }
}
