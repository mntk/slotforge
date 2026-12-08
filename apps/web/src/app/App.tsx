import { useCallback, useEffect, useState } from 'react';
import type {
  AuditLog,
  AuthResponse,
  AuthUser,
  Booking,
  Invoice,
  NotificationDelivery,
  OutboxEvent,
  Resource
} from '@slotforge/contracts';
import { AuthPanel } from '../features/auth/AuthPanel';
import { BillingPanel } from '../features/billing/BillingPanel';
import { OperationsPanel } from '../features/operations/OperationsPanel';
import { SchedulingPanel } from '../features/scheduling/SchedulingPanel';
import {
  API_BASE_URL,
  apiClient,
  getStoredToken,
  JAEGER_BASE_URL,
  setStoredToken
} from '../shared/api';
import { Badge, TraceChip } from '../shared/ui';

type Tab = 'scheduling' | 'billing' | 'operations';

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [tab, setTab] = useState<Tab>('scheduling');
  const [resources, setResources] = useState<Resource[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [outbox, setOutbox] = useState<OutboxEvent[]>([]);
  const [deliveries, setDeliveries] = useState<NotificationDelivery[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [simulateOutage, setSimulateOutage] = useState(false);
  const [lastTrace, setLastTrace] = useState<{ traceId: string; label: string } | null>(null);
  const [booting, setBooting] = useState(true);

  const recordTrace = useCallback((traceId: string, label: string) => {
    setLastTrace({ traceId, label });
  }, []);

  const refreshWorkspace = useCallback(async () => {
    const [resR, bookR, invR, opsR] = await Promise.all([
      apiClient.listResources(),
      apiClient.listBookings(),
      apiClient.listInvoices(),
      apiClient.getOpsOverview()
    ]);
    setResources(resR.data.resources);
    setBookings(bookR.data.bookings);
    setInvoices(invR.data.invoices);
    setOutbox(opsR.data.outbox);
    setDeliveries(opsR.data.deliveries);
    setAuditLogs(opsR.data.auditLogs);
    setSimulateOutage(opsR.data.simulateOutage);
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    apiClient
      .me()
      .then(async (res) => {
        setUser(res.data.user);
        await refreshWorkspace();
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setBooting(false));
  }, [refreshWorkspace]);

  // Poll ops telemetry gently when viewing Operations tab so worker transitions appear live
  useEffect(() => {
    if (!user || tab !== 'operations') return;
    const id = setInterval(() => {
      void refreshWorkspace();
    }, 2500);
    return () => clearInterval(id);
  }, [user, tab, refreshWorkspace]);

  async function handleAuthenticated(auth: AuthResponse) {
    setStoredToken(auth.token);
    setUser(auth.user);
    await refreshWorkspace();
  }

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
    setResources([]);
    setBookings([]);
    setInvoices([]);
    setOutbox([]);
    setDeliveries([]);
    setAuditLogs([]);
    setTab('scheduling');
  }

  return (
    <div className="sf-shell">
      <header className="sf-topbar">
        <div className="sf-brand">
          <span className="sf-brand__mark">SF</span>
          <span>SlotForge</span>
          <Badge tone="neutral">Modular Monolith</Badge>
        </div>

        <div className="sf-topbar__meta">
          <a className="sf-btn sf-btn--sm" href={`${API_BASE_URL}/docs`} target="_blank" rel="noreferrer">
            OpenAPI Docs
          </a>
          <a className="sf-btn sf-btn--sm" href={JAEGER_BASE_URL} target="_blank" rel="noreferrer">
            Jaeger Traces
          </a>
          {user ? (
            <>
              <Badge tone="info">{user.tenantName}</Badge>
              <Badge tone="neutral">
                {user.fullName} · {user.role}
              </Badge>
              <button className="sf-btn sf-btn--sm" onClick={handleLogout}>
                Switch Persona
              </button>
            </>
          ) : null}
        </div>
      </header>

      <main className="sf-main">
        {lastTrace ? (
          <div className="sf-banner sf-banner--info" style={{ marginBottom: 16 }}>
            <span>{lastTrace.label}</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="sf-muted">Trace:</span>
              <TraceChip traceId={lastTrace.traceId} />
            </span>
          </div>
        ) : null}

        {booting ? (
          <p className="sf-muted">Restoring session…</p>
        ) : !user ? (
          <AuthPanel onAuthenticated={(auth) => void handleAuthenticated(auth)} onTrace={recordTrace} />
        ) : (
          <>
            <nav className="sf-tabs" aria-label="Workspace sections">
              <button
                type="button"
                className={`sf-tab ${tab === 'scheduling' ? 'sf-tab--active' : ''}`}
                onClick={() => setTab('scheduling')}
              >
                Scheduling &amp; Resources ({bookings.length})
              </button>
              <button
                type="button"
                className={`sf-tab ${tab === 'billing' ? 'sf-tab--active' : ''}`}
                onClick={() => setTab('billing')}
              >
                Billing &amp; Webhooks ({invoices.length})
              </button>
              <button
                type="button"
                className={`sf-tab ${tab === 'operations' ? 'sf-tab--active' : ''}`}
                onClick={() => {
                  setTab('operations');
                  void refreshWorkspace();
                }}
              >
                Architecture &amp; Ops ({outbox.length})
              </button>
            </nav>

            {tab === 'scheduling' ? (
              <SchedulingPanel
                user={user}
                resources={resources}
                bookings={bookings}
                onChanged={refreshWorkspace}
                onTrace={recordTrace}
              />
            ) : null}

            {tab === 'billing' ? (
              <BillingPanel
                invoices={invoices}
                onChanged={refreshWorkspace}
                onTrace={recordTrace}
              />
            ) : null}

            {tab === 'operations' ? (
              <OperationsPanel
                user={user}
                outbox={outbox}
                deliveries={deliveries}
                auditLogs={auditLogs}
                simulateOutage={simulateOutage}
                onChanged={refreshWorkspace}
                onTrace={recordTrace}
              />
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
