import { useState, type FormEvent } from 'react';
import type { AuthUser, Booking, Resource } from '@slotforge/contracts';
import { apiClient, formatDateTime, formatMoney } from '../../shared/api';
import { Badge, Card, statusTone, TraceChip } from '../../shared/ui';

function defaultSlotTimes(): { startsAt: string; endsAt: string } {
  const start = new Date();
  start.setHours(start.getHours() + 2, 0, 0, 0);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const toLocalInput = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  return { startsAt: toLocalInput(start), endsAt: toLocalInput(end) };
}

export function SchedulingPanel({
  user,
  resources,
  bookings,
  onChanged,
  onTrace
}: {
  user: AuthUser;
  resources: Resource[];
  bookings: Booking[];
  onChanged: () => Promise<void>;
  onTrace: (traceId: string, label: string) => void;
}) {
  const canManageResources = user.role === 'OWNER' || user.role === 'STAFF';
  const initialTimes = defaultSlotTimes();

  const [resourceId, setResourceId] = useState(resources[0]?.id ?? '');
  const [title, setTitle] = useState('Architecture Review Session');
  const [startsAt, setStartsAt] = useState(initialTimes.startsAt);
  const [endsAt, setEndsAt] = useState(initialTimes.endsAt);
  const [idempotencyKey, setIdempotencyKey] = useState(() => `bk_${crypto.randomUUID().slice(0, 8)}`);

  const [resName, setResName] = useState('');
  const [resCategory, setResCategory] = useState('Consultation');
  const [resRateEur, setResRateEur] = useState('110');

  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedResourceId = resourceId || resources[0]?.id || '';

  async function handleCreateBooking(e: FormEvent, reuseSameKey = false) {
    e.preventDefault();
    if (!selectedResourceId) return;
    setFeedback(null);
    setBusy(true);
    const keyToUse = reuseSameKey ? idempotencyKey : idempotencyKey;
    try {
      const res = await apiClient.createBooking(
        {
          resourceId: selectedResourceId,
          title,
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString()
        },
        keyToUse
      );
      onTrace(
        res.traceId,
        res.data.idempotentReplay
          ? `Idempotent replay (${keyToUse}) — zero duplicate booking created`
          : `Created booking ${res.data.booking.id.slice(0, 8)} + invoice`
      );
      setFeedback({
        tone: 'info',
        text: res.data.idempotentReplay
          ? `Idempotent Replay (HTTP 200): Key "${keyToUse}" returned cached booking ${res.data.booking.id.slice(0, 8)}.`
          : `Booked "${res.data.booking.title}" (${formatMoney(res.data.booking.totalCents, res.data.booking.currency)}). Invoice created & BookingCreated event queued in outbox.`
      });
      await onChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Booking failed'
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateResource(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      const res = await apiClient.createResource({
        name: resName,
        category: resCategory,
        hourlyRateCents: Math.round(Number(resRateEur) * 100),
        currency: 'EUR',
        openHour: 8,
        closeHour: 20
      });
      onTrace(res.traceId, `Created resource ${res.data.resource.name}`);
      setResName('');
      setFeedback({ tone: 'info', text: `Added resource "${res.data.resource.name}".` });
      await onChanged();
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to add resource' });
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel(bookingId: string) {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await apiClient.cancelBooking(bookingId);
      onTrace(res.traceId, `Cancelled booking ${bookingId.slice(0, 8)}`);
      setFeedback({ tone: 'info', text: `Booking ${bookingId.slice(0, 8)} cancelled and pending invoice voided.` });
      await onChanged();
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Cancel failed' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sf-stack">
      {feedback ? (
        <div className={`sf-banner sf-banner--${feedback.tone}`}>{feedback.text}</div>
      ) : null}

      <div className="sf-grid-2">
        <Card
          title="Reserve a Time Slot"
          subtitle="Protected by PostgreSQL EXCLUDE USING gist (no double-booking) & Idempotency-Key"
        >
          <form className="sf-form" onSubmit={(e) => void handleCreateBooking(e, false)}>
            <div className="sf-field">
              <label htmlFor="bk-resource">Resource</label>
              <select
                id="bk-resource"
                className="sf-select"
                value={selectedResourceId}
                onChange={(e) => setResourceId(e.target.value)}
                required
              >
                {resources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} — {formatMoney(r.hourlyRateCents, r.currency)}/hr
                  </option>
                ))}
              </select>
            </div>

            <div className="sf-field">
              <label htmlFor="bk-title">Session Title</label>
              <input
                id="bk-title"
                className="sf-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            <div className="sf-form-row">
              <div className="sf-field">
                <label htmlFor="bk-start">Starts At</label>
                <input
                  id="bk-start"
                  className="sf-input"
                  type="datetime-local"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  required
                />
              </div>
              <div className="sf-field">
                <label htmlFor="bk-end">Ends At</label>
                <input
                  id="bk-end"
                  className="sf-input"
                  type="datetime-local"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="sf-field">
              <label htmlFor="bk-idem">Idempotency-Key Header</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="bk-idem"
                  className="sf-input sf-mono"
                  value={idempotencyKey}
                  onChange={(e) => setIdempotencyKey(e.target.value)}
                />
                <button
                  type="button"
                  className="sf-btn"
                  onClick={() => setIdempotencyKey(`bk_${crypto.randomUUID().slice(0, 8)}`)}
                >
                  New Key
                </button>
              </div>
            </div>

            <div className="sf-actions">
              <button className="sf-btn sf-btn--primary" type="submit" disabled={busy || !selectedResourceId}>
                Create Booking
              </button>
              <span className="sf-muted" style={{ alignSelf: 'center' }}>
                Tip: Click twice with same key to test idempotency, or click &ldquo;New Key&rdquo; &amp; submit same slot to trigger DB 409 Conflict.
              </span>
            </div>
          </form>
        </Card>

        <Card
          title="Tenant Resources"
          subtitle={
            canManageResources
              ? 'Visible only to your tenant via Postgres RLS. OWNER/STAFF can add new resources.'
              : 'Read-only for CUSTOMER role (RBAC blocks POST /api/resources with 403).'
          }
        >
          <div className="sf-table-wrap" style={{ marginBottom: canManageResources ? 16 : 0 }}>
            <table className="sf-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Rate</th>
                  <th>Hours</th>
                </tr>
              </thead>
              <tbody>
                {resources.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.name}</strong>
                    </td>
                    <td>{r.category}</td>
                    <td className="sf-mono">{formatMoney(r.hourlyRateCents, r.currency)}/hr</td>
                    <td className="sf-mono">
                      {String(r.openHour).padStart(2, '0')}:00–{String(r.closeHour).padStart(2, '0')}:00
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {canManageResources ? (
            <form className="sf-form" onSubmit={(e) => void handleCreateResource(e)}>
              <div className="sf-form-row">
                <div className="sf-field">
                  <label htmlFor="res-name">New Resource Name</label>
                  <input
                    id="res-name"
                    className="sf-input"
                    placeholder="e.g. Ultrasound Bay 02"
                    value={resName}
                    onChange={(e) => setResName(e.target.value)}
                    required
                  />
                </div>
                <div className="sf-field">
                  <label htmlFor="res-rate">Hourly Rate (EUR)</label>
                  <input
                    id="res-rate"
                    className="sf-input"
                    type="number"
                    min="0"
                    value={resRateEur}
                    onChange={(e) => setResRateEur(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="sf-form-row">
                <div className="sf-field">
                  <label htmlFor="res-cat">Category</label>
                  <input
                    id="res-cat"
                    className="sf-input"
                    value={resCategory}
                    onChange={(e) => setResCategory(e.target.value)}
                    required
                  />
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                  <button className="sf-btn" type="submit" disabled={busy}>
                    Add Resource
                  </button>
                </div>
              </div>
            </form>
          ) : null}
        </Card>
      </div>

      <Card
        title={`Bookings (${bookings.length})`}
        subtitle="State machine: PENDING_PAYMENT → CONFIRMED (via payment webhook) or CANCELLED"
      >
        {bookings.length === 0 ? (
          <p className="sf-muted">No bookings yet for {user.tenantName}. Reserve a slot above to begin.</p>
        ) : (
          <div className="sf-table-wrap">
            <table className="sf-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Resource</th>
                  <th>Window</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th>Trace</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.title}</strong>
                      <div className="sf-muted">{b.customerEmail}</div>
                    </td>
                    <td>{b.resourceName ?? b.resourceId.slice(0, 8)}</td>
                    <td className="sf-mono">
                      {formatDateTime(b.startsAt)} → {formatDateTime(b.endsAt)}
                    </td>
                    <td className="sf-mono">{formatMoney(b.totalCents, b.currency)}</td>
                    <td>
                      <Badge tone={statusTone(b.status)}>{b.status}</Badge>
                    </td>
                    <td>
                      <TraceChip traceId={b.traceId} />
                    </td>
                    <td>
                      {b.status !== 'CANCELLED' ? (
                        <button
                          className="sf-btn sf-btn--sm sf-btn--danger"
                          disabled={busy}
                          onClick={() => void handleCancel(b.id)}
                        >
                          Cancel
                        </button>
                      ) : (
                        <span className="sf-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
