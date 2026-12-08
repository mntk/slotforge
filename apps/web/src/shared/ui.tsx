import type { ReactNode } from 'react';
import { jaegerTraceUrl } from './api';

type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`sf-badge sf-badge--${tone}`}>{children}</span>;
}

export function statusTone(status: string): BadgeTone {
  switch (status) {
    case 'CONFIRMED':
    case 'PAID':
    case 'PROCESSED':
    case 'DELIVERED':
      return 'success';
    case 'PENDING_PAYMENT':
    case 'PENDING':
      return 'warning';
    case 'CANCELLED':
    case 'VOID':
      return 'neutral';
    case 'FAILED':
    case 'DEAD_LETTER':
      return 'danger';
    default:
      return 'info';
  }
}

export function Card({
  title,
  subtitle,
  action,
  children
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="sf-card">
      <header className="sf-card__header">
        <div>
          <h2 className="sf-card__title">{title}</h2>
          {subtitle ? <p className="sf-card__subtitle">{subtitle}</p> : null}
        </div>
        {action ? <div>{action}</div> : null}
      </header>
      <div className="sf-card__body">{children}</div>
    </section>
  );
}

export function TraceChip({ traceId }: { traceId?: string | null }) {
  if (!traceId) return <span className="sf-muted">—</span>;
  return (
    <a
      className="sf-trace-chip"
      href={jaegerTraceUrl(traceId)}
      target="_blank"
      rel="noreferrer"
      title={`Open trace ${traceId} in Jaeger`}
    >
      {traceId.slice(0, 10)}…
    </a>
  );
}
