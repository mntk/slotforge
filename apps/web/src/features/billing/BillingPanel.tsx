import { useState } from 'react';
import type { Invoice } from '@slotforge/contracts';
import { apiClient, formatDateTime, formatMoney } from '../../shared/api';
import { Badge, Card, statusTone } from '../../shared/ui';

export function BillingPanel({
  invoices,
  onChanged,
  onTrace
}: {
  invoices: Invoice[];
  onChanged: () => Promise<void>;
  onTrace: (traceId: string, label: string) => void;
}) {
  const [lastEvents, setLastEvents] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function triggerWebhook(invoiceId: string, replayEventId?: string) {
    setBanner(null);
    setBusyId(invoiceId);
    try {
      const res = await apiClient.simulatePaymentWebhook(invoiceId, replayEventId);
      setLastEvents((prev) => ({ ...prev, [invoiceId]: res.data.eventId }));
      onTrace(
        res.traceId,
        res.data.duplicate
          ? `Webhook ${res.data.eventId} safely deduplicated`
          : `HMAC webhook ${res.data.eventId} settled invoice & confirmed booking`
      );
      setBanner({
        tone: 'info',
        text: res.data.duplicate
          ? `Idempotent Deduplication: Webhook event "${res.data.eventId}" was already processed. Invoice & booking unchanged.`
          : `Signed HMAC Webhook Accepted (${res.data.eventId}): Invoice marked PAID, booking transitioned to ${res.data.bookingStatus}, PaymentSucceeded queued in outbox.`
      });
      await onChanged();
    } catch (err) {
      setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Webhook simulation failed' });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="sf-stack">
      {banner ? <div className={`sf-banner sf-banner--${banner.tone}`}>{banner.text}</div> : null}

      <Card
        title={`Invoices & Payment Webhooks (${invoices.length})`}
        subtitle="Simulates an external PSP sending an HMAC-SHA256 signed webhook to settle an invoice and confirm its booking atomically"
      >
        {invoices.length === 0 ? (
          <p className="sf-muted">No invoices yet. Create a booking in the Scheduling tab first.</p>
        ) : (
          <div className="sf-table-wrap">
            <table className="sf-table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>External Ref</th>
                  <th>Created</th>
                  <th>Webhook Actions</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => {
                  const lastEventId = lastEvents[inv.id];
                  return (
                    <tr key={inv.id}>
                      <td className="sf-mono">{inv.id.slice(0, 8)}</td>
                      <td className="sf-mono">{formatMoney(inv.amountCents, inv.currency)}</td>
                      <td>
                        <Badge tone={statusTone(inv.status)}>{inv.status}</Badge>
                      </td>
                      <td className="sf-mono">{inv.externalPaymentRef ?? '—'}</td>
                      <td className="sf-mono">{formatDateTime(inv.createdAt)}</td>
                      <td>
                        <div className="sf-actions">
                          {inv.status === 'PENDING' ? (
                            <button
                              className="sf-btn sf-btn--sm sf-btn--primary"
                              disabled={busyId === inv.id}
                              onClick={() => void triggerWebhook(inv.id)}
                            >
                              Simulate Signed Webhook
                            </button>
                          ) : null}
                          {lastEventId ? (
                            <button
                              className="sf-btn sf-btn--sm"
                              disabled={busyId === inv.id}
                              onClick={() => void triggerWebhook(inv.id, lastEventId)}
                            >
                              Replay Webhook ({lastEventId.slice(-6)})
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
