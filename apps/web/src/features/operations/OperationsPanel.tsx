import { useState } from 'react';
import type { AuditLog, AuthUser, NotificationDelivery, OutboxEvent } from '@slotforge/contracts';
import { apiClient, formatDateTime } from '../../shared/api';
import { Badge, Card, statusTone, TraceChip } from '../../shared/ui';

export function OperationsPanel({
  user,
  outbox,
  deliveries,
  auditLogs,
  simulateOutage,
  onChanged,
  onTrace
}: {
  user: AuthUser;
  outbox: OutboxEvent[];
  deliveries: NotificationDelivery[];
  auditLogs: AuditLog[];
  simulateOutage: boolean;
  onChanged: () => Promise<void>;
  onTrace: (traceId: string, label: string) => void;
}) {
  const canControlOps = user.role === 'OWNER' || user.role === 'STAFF';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggleOutage() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.setOutageSimulation(!simulateOutage);
      onTrace(
        res.traceId,
        res.data.simulateOutage ? 'Enabled downstream outage simulation' : 'Disabled outage simulation'
      );
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle outage simulation');
    } finally {
      setBusy(false);
    }
  }

  async function replayEvent(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.replayOutboxEvent(id);
      onTrace(res.traceId, `Requeued outbox event ${id.slice(0, 8)}`);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Replay failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sf-stack">
      {error ? <div className="sf-banner sf-banner--error">{error}</div> : null}

      <Card
        title="Chaos & Resilience Control"
        subtitle="Simulate a downstream SMTP/webhook 503 outage to watch the async worker apply exponential backoff and route events to the Dead-Letter Queue"
        action={
          <div className="sf-actions">
            <button className="sf-btn sf-btn--sm" onClick={() => void onChanged()}>
              Refresh Telemetry
            </button>
            {canControlOps ? (
              <button
                className={`sf-btn sf-btn--sm ${simulateOutage ? 'sf-btn--primary' : 'sf-btn--danger'}`}
                disabled={busy}
                onClick={() => void toggleOutage()}
              >
                {simulateOutage ? 'Disable Outage Simulation' : 'Simulate Downstream Outage'}
              </button>
            ) : null}
          </div>
        }
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Badge tone={simulateOutage ? 'danger' : 'success'}>
            {simulateOutage ? 'OUTAGE ACTIVE (503)' : 'DOWNSTREAM HEALTHY'}
          </Badge>
          <span className="sf-muted">
            Worker polls <code>outbox_events</code> via <code>FOR UPDATE SKIP LOCKED</code> with W3C{' '}
            <code>traceparent</code> propagation.
          </span>
        </div>
      </Card>

      <Card
        title={`Transactional Outbox (${outbox.length})`}
        subtitle="Written atomically in the same DB transaction as booking/billing mutations"
      >
        {outbox.length === 0 ? (
          <p className="sf-muted">No outbox events recorded yet for this tenant.</p>
        ) : (
          <div className="sf-table-wrap">
            <table className="sf-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>Last Error</th>
                  <th>Trace</th>
                  <th>Created</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {outbox.map((ev) => (
                  <tr key={ev.id}>
                    <td className="sf-mono">{ev.eventType}</td>
                    <td>
                      <Badge tone={statusTone(ev.status)}>{ev.status}</Badge>
                    </td>
                    <td className="sf-mono">{ev.attempts}</td>
                    <td className="sf-muted">{ev.lastError ?? '—'}</td>
                    <td>
                      <TraceChip traceId={ev.traceId} />
                    </td>
                    <td className="sf-mono">{formatDateTime(ev.createdAt)}</td>
                    <td>
                      {canControlOps && (ev.status === 'DEAD_LETTER' || ev.status === 'FAILED') ? (
                        <button
                          className="sf-btn sf-btn--sm"
                          disabled={busy}
                          onClick={() => void replayEvent(ev.id)}
                        >
                          Replay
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

      <div className="sf-grid-2">
        <Card
          title={`Notification Deliveries (${deliveries.length})`}
          subtitle="Executed by standalone @slotforge/worker (least-privilege DB role)"
        >
          {deliveries.length === 0 ? (
            <p className="sf-muted">No deliveries yet.</p>
          ) : (
            <div className="sf-table-wrap">
              <table className="sf-table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Status</th>
                    <th>Try</th>
                    <th>Trace</th>
                  </tr>
                </thead>
                <tbody>
                  {deliveries.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <div>{d.subject}</div>
                        <div className="sf-muted">{d.recipient}</div>
                      </td>
                      <td>
                        <Badge tone={statusTone(d.status)}>{d.status}</Badge>
                      </td>
                      <td className="sf-mono">#{d.attempt}</td>
                      <td>
                        <TraceChip traceId={d.traceId} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card
          title={`Append-Only Audit Log (${auditLogs.length})`}
          subtitle="Immutable tenant-scoped security & mutation ledger"
        >
          {auditLogs.length === 0 ? (
            <p className="sf-muted">No audit events recorded yet.</p>
          ) : (
            <div className="sf-table-wrap">
              <table className="sf-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Role</th>
                    <th>Trace</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((a) => (
                    <tr key={a.id}>
                      <td className="sf-mono">{a.action}</td>
                      <td>
                        <Badge tone="neutral">{a.actorRole ?? 'SYSTEM'}</Badge>
                      </td>
                      <td>
                        <TraceChip traceId={a.traceId} />
                      </td>
                      <td className="sf-mono">{formatDateTime(a.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
