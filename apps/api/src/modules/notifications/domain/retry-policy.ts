export interface BackoffOptions {
  attempt: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  randomValue?: number;
}

/**
 * Computes exponential backoff with bounded jitter for outbox retry scheduling.
 */
export function computeBackoffDelayMs({
  attempt,
  baseDelayMs = 1500,
  maxDelayMs = 60_000,
  jitterRatio = 0.2,
  randomValue = Math.random()
}: BackoffOptions): number {
  const safeAttempt = Math.max(1, attempt);
  const raw = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, safeAttempt - 1));
  const jitter = raw * jitterRatio * (randomValue * 2 - 1);
  return Math.max(250, Math.round(raw + jitter));
}

export function formatNotificationSubject(eventType: string, payload: Record<string, unknown>): string {
  const title = typeof payload.title === 'string' ? payload.title : '';
  const resourceName = typeof payload.resourceName === 'string' ? payload.resourceName : 'Resource';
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
