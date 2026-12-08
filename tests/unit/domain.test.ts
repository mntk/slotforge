import { describe, expect, it } from 'vitest';
import {
  calculateBookingPriceCents,
  canCancelBooking,
  canTransitionBookingStatus,
  validateBookingSlot
} from '../../apps/api/src/modules/scheduling/domain/booking-rules.js';
import {
  signWebhookPayload,
  verifyWebhookSignature
} from '../../apps/api/src/modules/billing/domain/webhook-signature.js';
import {
  hashPassword,
  signJwt,
  verifyJwt,
  verifyPassword
} from '../../apps/api/src/modules/identity/domain/auth.js';
import {
  computeBackoffDelayMs,
  formatNotificationSubject
} from '../../apps/api/src/modules/notifications/domain/retry-policy.js';
import { computeRetryBackoffMs } from '../../apps/worker/src/processor.js';

describe('Scheduling Domain Rules', () => {
  it('validates booking time ranges cleanly', () => {
    const ok = validateBookingSlot('2026-12-10T09:00:00Z', '2026-12-10T10:30:00Z');
    expect(ok).toEqual({ valid: true, durationMinutes: 90 });

    expect(validateBookingSlot('2026-12-10T10:00:00Z', '2026-12-10T10:00:00Z').valid).toBe(false);
    expect(validateBookingSlot('2026-12-10T10:00:00Z', '2026-12-10T10:10:00Z').valid).toBe(false);
    expect(validateBookingSlot('2026-12-10T08:00:00Z', '2026-12-10T22:00:00Z').valid).toBe(false);
  });

  it('calculates pro-rated booking prices accurately', () => {
    expect(calculateBookingPriceCents(12000, 90)).toBe(18000);
    expect(calculateBookingPriceCents(9500, 30)).toBe(4750);
  });

  it('enforces the booking state machine', () => {
    expect(canTransitionBookingStatus('PENDING_PAYMENT', 'CONFIRMED')).toBe(true);
    expect(canTransitionBookingStatus('PENDING_PAYMENT', 'CANCELLED')).toBe(true);
    expect(canTransitionBookingStatus('CONFIRMED', 'CANCELLED')).toBe(true);
    expect(canTransitionBookingStatus('CANCELLED', 'CONFIRMED')).toBe(false);
    expect(canTransitionBookingStatus('CANCELLED', 'CANCELLED')).toBe(false);
  });

  it('enforces cancellation RBAC ownership rules', () => {
    expect(canCancelBooking({ id: 'u1', role: 'CUSTOMER' }, 'u1')).toBe(true);
    expect(canCancelBooking({ id: 'u1', role: 'CUSTOMER' }, 'u2')).toBe(false);
    expect(canCancelBooking({ id: 'u1', role: 'STAFF' }, 'u2')).toBe(true);
    expect(canCancelBooking({ id: 'u1', role: 'OWNER' }, 'u2')).toBe(true);
  });
});

describe('Billing HMAC Webhook Verification', () => {
  it('accepts valid signatures and rejects tampered payloads or secrets', () => {
    const raw = JSON.stringify({ eventId: 'evt_123', amountCents: 18000 });
    const sig = signWebhookPayload(raw, 'secret-key');
    expect(verifyWebhookSignature(raw, sig, 'secret-key')).toBe(true);
    expect(verifyWebhookSignature(raw + ' ', sig, 'secret-key')).toBe(false);
    expect(verifyWebhookSignature(raw, sig, 'wrong-key')).toBe(false);
    expect(verifyWebhookSignature(raw, 'sha256=deadbeef', 'secret-key')).toBe(false);
  });
});

describe('Identity Crypto & JWT', () => {
  it('hashes passwords with scrypt and verifies JWTs', () => {
    const hash = hashPassword('MyStrongPass!');
    expect(verifyPassword('MyStrongPass!', hash)).toBe(true);
    expect(verifyPassword('WrongPass', hash)).toBe(false);

    const token = signJwt(
      {
        sub: 'u1',
        tenantId: 't1',
        tenantSlug: 'nordic-clinic',
        tenantName: 'Nordic Clinic',
        email: 'a@b.com',
        fullName: 'Test User',
        role: 'OWNER'
      },
      'jwt-secret-test'
    );
    const decoded = verifyJwt(token, 'jwt-secret-test');
    expect(decoded?.sub).toBe('u1');
    expect(verifyJwt(token, 'wrong-secret')).toBeNull();
  });
});

describe('Notification Backoff & Formatting', () => {
  it('grows backoff exponentially and stays bounded', () => {
    const d1 = computeBackoffDelayMs({ attempt: 1, baseDelayMs: 1000, jitterRatio: 0 });
    const d2 = computeBackoffDelayMs({ attempt: 2, baseDelayMs: 1000, jitterRatio: 0 });
    const d3 = computeBackoffDelayMs({ attempt: 3, baseDelayMs: 1000, jitterRatio: 0 });
    expect(d1).toBe(1000);
    expect(d2).toBe(2000);
    expect(d3).toBe(4000);
    expect(computeRetryBackoffMs(1, 1000, 0)).toBe(1000);
    expect(computeRetryBackoffMs(2, 1000, 0)).toBe(2000);
    expect(computeRetryBackoffMs(10, 1500, 0)).toBe(60_000);
    expect(formatNotificationSubject('PaymentSucceeded', { resourceName: 'MRI Suite 01' })).toContain(
      'MRI Suite 01'
    );
  });
});
