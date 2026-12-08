import pg from 'pg';
import {
  createLogger,
  extractTraceContext,
  withSpan
} from '@slotforge/observability';

const { Pool } = pg;

export interface OutboxBatchSummary {
  claimed: number;
  processed: number;
  retried: number;
  deadLettered: number;
}

interface OutboxDbRow {
  id: string;
  tenant_id: string;
  event_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  attempts: number;
  traceparent: string | null;
  trace_id: string | null;
}

export function computeRetryBackoffMs(
  attempt: number,
  baseDelayMs = 1500,
  jitterRatio = 0.2,
  randomValue = Math.random()
): number {
  const safeAttempt = Math.max(1, attempt);
  const exp = Math.min(60_000, baseDelayMs * Math.pow(2, safeAttempt - 1));
  const jitter = exp * jitterRatio * (randomValue * 2 - 1);
  const minDelayMs = Math.min(250, baseDelayMs);
  return Math.max(minDelayMs, Math.round(exp + jitter));
}

function buildSubject(eventType: string, payload: Record<string, unknown>): string {
  const resourceName = typeof payload.resourceName === 'string' ? payload.resourceName : 'Resource';
  const title = typeof payload.title === 'string' ? payload.title : '';
  switch (eventType) {
    case 'BookingCreated':
      return `Booking reserved (payment pending): ${resourceName}${title ? ` — ${title}` : ''}`;
    case 'PaymentSucceeded':
      return `Booking confirmed & paid: ${resourceName}`;
    case 'BookingCancelled':
      return `Booking cancelled: ${resourceName}${title ? ` — ${title}` : ''}`;
    default:
      return `SlotForge event: ${eventType}`;
  }
}

export class OutboxProcessor {
  private readonly logger = createLogger('slotforge-worker');

  constructor(
    private readonly pool: pg.Pool,
    private readonly maxAttempts = Number(process.env.WORKER_MAX_ATTEMPTS ?? 3),
    private readonly baseBackoffMs = 1500
  ) {}

  /**
   * Claims a batch of ready outbox events using `FOR UPDATE SKIP LOCKED`,
   * allowing multiple worker replicas to run concurrently without duplicate processing.
   */
  async processBatch(batchSize = 10): Promise<OutboxBatchSummary> {
    const summary: OutboxBatchSummary = {
      claimed: 0,
      processed: 0,
      retried: 0,
      deadLettered: 0
    };

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const claimedRes = await client.query<OutboxDbRow>(
        `SELECT id, tenant_id, event_type, aggregate_id, payload, attempts, traceparent, trace_id
         FROM outbox_events
         WHERE status IN ('PENDING', 'FAILED')
           AND next_attempt_at <= now()
         ORDER BY created_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [batchSize]
      );

      summary.claimed = claimedRes.rows.length;

      for (const row of claimedRes.rows) {
        const parentCtx = extractTraceContext(row.traceparent);
        await withSpan(
          'slotforge-worker',
          `outbox.dispatch.${row.event_type}`,
          {
            'slotforge.outbox_id': row.id,
            'slotforge.tenant_id': row.tenant_id,
            'slotforge.event_type': row.event_type,
            'slotforge.attempt': row.attempts + 1
          },
          async () => {
            const nextAttempt = row.attempts + 1;
            const recipient =
              typeof row.payload.customerEmail === 'string'
                ? row.payload.customerEmail
                : 'ops@tenant.local';
            const subject = buildSubject(row.event_type, row.payload);

            const settingsRes = await client.query<{ simulate_notification_outage: boolean }>(
              'SELECT simulate_notification_outage FROM tenant_settings WHERE tenant_id = $1',
              [row.tenant_id]
            );
            const simulateOutage = settingsRes.rows[0]?.simulate_notification_outage ?? false;

            if (simulateOutage) {
              const errorMessage = 'Simulated SMTP/Webhook downstream outage (503 Service Unavailable)';
              const isDeadLetter = nextAttempt >= this.maxAttempts;
              const nextStatus = isDeadLetter ? 'DEAD_LETTER' : 'FAILED';
              const backoffMs = computeRetryBackoffMs(nextAttempt, this.baseBackoffMs);

              await client.query(
                `INSERT INTO notification_deliveries
                   (tenant_id, outbox_event_id, channel, recipient, subject, status, attempt, error_message, trace_id)
                 VALUES ($1, $2, 'EMAIL', $3, $4, $5, $6, $7, $8)`,
                [
                  row.tenant_id,
                  row.id,
                  recipient,
                  subject,
                  isDeadLetter ? 'DEAD_LETTER' : 'FAILED',
                  nextAttempt,
                  errorMessage,
                  row.trace_id
                ]
              );

              await client.query(
                `UPDATE outbox_events
                 SET status = $2,
                     attempts = $3,
                     last_error = $4,
                     next_attempt_at = now() + ($5::int * interval '1 millisecond')
                 WHERE id = $1`,
                [row.id, nextStatus, nextAttempt, errorMessage, backoffMs]
              );

              if (isDeadLetter) {
                summary.deadLettered += 1;
                this.logger.warn(
                  { outboxId: row.id, eventType: row.event_type, attempts: nextAttempt },
                  'Outbox event moved to DEAD_LETTER'
                );
              } else {
                summary.retried += 1;
                this.logger.info(
                  { outboxId: row.id, eventType: row.event_type, nextAttempt, backoffMs },
                  'Outbox delivery failed; scheduled exponential backoff retry'
                );
              }
              return;
            }

            // Successful notification delivery
            await client.query(
              `INSERT INTO notification_deliveries
                 (tenant_id, outbox_event_id, channel, recipient, subject, status, attempt, error_message, trace_id)
               VALUES ($1, $2, 'EMAIL', $3, $4, 'DELIVERED', $5, NULL, $6)`,
              [row.tenant_id, row.id, recipient, subject, nextAttempt, row.trace_id]
            );

            await client.query(
              `UPDATE outbox_events
               SET status = 'PROCESSED',
                   attempts = $2,
                   last_error = NULL,
                   processed_at = now()
               WHERE id = $1`,
              [row.id, nextAttempt]
            );

            summary.processed += 1;
            this.logger.info(
              { outboxId: row.id, eventType: row.event_type, recipient },
              'Dispatched outbox notification'
            );
          },
          parentCtx
        );
      }

      await client.query('COMMIT');
      return summary;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}

export function createWorkerPool(connectionString?: string): pg.Pool {
  return new Pool({
    connectionString:
      connectionString ??
      process.env.WORKER_DATABASE_URL ??
      'postgres://slotforge_worker:slotforge_worker_dev@127.0.0.1:5433/slotforge',
    max: 5
  });
}
