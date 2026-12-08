import type { Invoice, InvoiceStatus } from '@slotforge/contracts';
import type { DbClient } from '../../../shared/db.js';

interface InvoiceRow {
  id: string;
  tenant_id: string;
  booking_id: string;
  amount_cents: number;
  currency: string;
  status: InvoiceStatus;
  external_payment_ref: string | null;
  paid_at: Date | null;
  created_at: Date;
}

function mapInvoice(r: InvoiceRow): Invoice {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    bookingId: r.booking_id,
    amountCents: r.amount_cents,
    currency: r.currency.trim(),
    status: r.status,
    externalPaymentRef: r.external_payment_ref,
    paidAt: r.paid_at ? r.paid_at.toISOString() : null,
    createdAt: r.created_at.toISOString()
  };
}

export class BillingRepository {
  async createInvoice(
    client: DbClient,
    input: { tenantId: string; bookingId: string; amountCents: number; currency: string }
  ): Promise<Invoice> {
    const res = await client.query<InvoiceRow>(
      `INSERT INTO invoices (tenant_id, booking_id, amount_cents, currency, status)
       VALUES ($1, $2, $3, $4, 'PENDING')
       RETURNING id, tenant_id, booking_id, amount_cents, currency, status, external_payment_ref, paid_at, created_at`,
      [input.tenantId, input.bookingId, input.amountCents, input.currency]
    );
    return mapInvoice(res.rows[0]!);
  }

  async listInvoices(client: DbClient): Promise<Invoice[]> {
    const res = await client.query<InvoiceRow>(
      `SELECT id, tenant_id, booking_id, amount_cents, currency, status, external_payment_ref, paid_at, created_at
       FROM invoices
       ORDER BY created_at DESC`
    );
    return res.rows.map(mapInvoice);
  }

  async findInvoiceByIdForUpdate(client: DbClient, invoiceId: string): Promise<Invoice | null> {
    const res = await client.query<InvoiceRow>(
      `SELECT id, tenant_id, booking_id, amount_cents, currency, status, external_payment_ref, paid_at, created_at
       FROM invoices
       WHERE id = $1
       FOR UPDATE`,
      [invoiceId]
    );
    return res.rows[0] ? mapInvoice(res.rows[0]) : null;
  }

  async markInvoicePaid(
    client: DbClient,
    invoiceId: string,
    externalPaymentRef: string
  ): Promise<Invoice> {
    const res = await client.query<InvoiceRow>(
      `UPDATE invoices
       SET status = 'PAID', external_payment_ref = $2, paid_at = now()
       WHERE id = $1
       RETURNING id, tenant_id, booking_id, amount_cents, currency, status, external_payment_ref, paid_at, created_at`,
      [invoiceId, externalPaymentRef]
    );
    return mapInvoice(res.rows[0]!);
  }

  async voidInvoiceByBookingId(client: DbClient, bookingId: string): Promise<void> {
    await client.query(
      `UPDATE invoices
       SET status = 'VOID'
       WHERE booking_id = $1 AND status = 'PENDING'`,
      [bookingId]
    );
  }

  async recordWebhookEventIfNew(
    client: DbClient,
    tenantId: string,
    eventId: string,
    invoiceId: string
  ): Promise<boolean> {
    const res = await client.query(
      `INSERT INTO processed_webhooks (tenant_id, event_id, invoice_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, event_id) DO NOTHING
       RETURNING event_id`,
      [tenantId, eventId, invoiceId]
    );
    return (res.rowCount ?? 0) > 0;
  }
}
