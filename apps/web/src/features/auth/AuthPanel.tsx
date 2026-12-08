import { useEffect, useState, type FormEvent } from 'react';
import type { AuthResponse, DemoAccount } from '@slotforge/contracts';
import { apiClient } from '../../shared/api';
import { Badge, Card } from '../../shared/ui';

export function AuthPanel({
  onAuthenticated,
  onTrace
}: {
  onAuthenticated: (auth: AuthResponse) => void;
  onTrace: (traceId: string, label: string) => void;
}) {
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const [tenantSlug, setTenantSlug] = useState('nordic-clinic');
  const [email, setEmail] = useState('owner@nordic.demo');
  const [password, setPassword] = useState('Password123!');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiClient
      .listDemoAccounts()
      .then((res) => setAccounts(res.data.accounts))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to reach API'));
  }, []);

  async function handleDemoLogin(account: DemoAccount) {
    setError(null);
    setLoading(true);
    try {
      const res = await apiClient.demoLogin(account.tenantSlug, account.email);
      onTrace(res.traceId, `Signed in as ${account.fullName} (${account.tenantName})`);
      onAuthenticated(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiClient.login({ tenantSlug, email, password });
      onTrace(res.traceId, `Authenticated ${res.data.user.email}`);
      onAuthenticated(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="sf-stack">
      <div className="sf-banner sf-banner--info">
        <div>
          <strong>Multi-Tenant Architecture Demo:</strong> Switch between <code>Nordic Clinic</code> and{' '}
          <code>Studio Zadar</code> to verify PostgreSQL Row-Level Security (RLS) isolation and RBAC policies live.
        </div>
      </div>

      {error ? <div className="sf-banner sf-banner--error">{error}</div> : null}

      <Card
        title="One-Click Demo Personas"
        subtitle="Seeded tenants and roles backed by real JWT claims and PostgreSQL RLS"
      >
        <div className="sf-persona-grid">
          {accounts.map((acc) => (
            <button
              key={`${acc.tenantSlug}-${acc.email}`}
              type="button"
              className="sf-persona-card"
              disabled={loading}
              onClick={() => void handleDemoLogin(acc)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>{acc.fullName}</strong>
                <Badge tone={acc.role === 'OWNER' ? 'info' : acc.role === 'STAFF' ? 'warning' : 'neutral'}>
                  {acc.role}
                </Badge>
              </div>
              <span className="sf-muted">{acc.tenantName}</span>
              <span className="sf-mono" style={{ color: 'var(--ink-muted)' }}>
                {acc.email}
              </span>
            </button>
          ))}
        </div>
      </Card>

      <Card
        title="Standard Credentials Sign-In"
        subtitle="Uses scrypt password verification + HMAC-SHA256 JWT (demo password: Password123!)"
      >
        <form className="sf-form" onSubmit={handleSubmit}>
          <div className="sf-form-row">
            <div className="sf-field">
              <label htmlFor="tenantSlug">Tenant Slug</label>
              <select
                id="tenantSlug"
                className="sf-select"
                value={tenantSlug}
                onChange={(e) => setTenantSlug(e.target.value)}
              >
                <option value="nordic-clinic">nordic-clinic (Nordic Clinic)</option>
                <option value="studio-zadar">studio-zadar (Studio Zadar)</option>
              </select>
            </div>
            <div className="sf-field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                className="sf-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="sf-field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              className="sf-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <div>
            <button className="sf-btn sf-btn--primary" type="submit" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign In'}
            </button>
          </div>
        </form>
      </Card>
    </div>
  );
}
