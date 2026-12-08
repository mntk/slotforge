import type { BookingStatus, Role } from '@slotforge/contracts';

export interface SlotValidationResult {
  valid: boolean;
  reason?: string;
  durationMinutes?: number;
}

const MIN_DURATION_MINUTES = 15;
const MAX_DURATION_MINUTES = 12 * 60;

export function validateBookingSlot(startsAtIso: string, endsAtIso: string): SlotValidationResult {
  const start = new Date(startsAtIso);
  const end = new Date(endsAtIso);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { valid: false, reason: 'Invalid ISO-8601 timestamp' };
  }
  const diffMs = end.getTime() - start.getTime();
  if (diffMs <= 0) {
    return { valid: false, reason: 'endsAt must be after startsAt' };
  }
  const durationMinutes = Math.round(diffMs / 60_000);
  if (durationMinutes < MIN_DURATION_MINUTES) {
    return { valid: false, reason: `Minimum booking duration is ${MIN_DURATION_MINUTES} minutes` };
  }
  if (durationMinutes > MAX_DURATION_MINUTES) {
    return { valid: false, reason: `Maximum booking duration is ${MAX_DURATION_MINUTES / 60} hours` };
  }
  return { valid: true, durationMinutes };
}

export function calculateBookingPriceCents(hourlyRateCents: number, durationMinutes: number): number {
  if (hourlyRateCents < 0 || durationMinutes <= 0) {
    return 0;
  }
  return Math.round((hourlyRateCents * durationMinutes) / 60);
}

const ALLOWED_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  PENDING_PAYMENT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['CANCELLED'],
  CANCELLED: []
};

export function canTransitionBookingStatus(from: BookingStatus, to: BookingStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function canCancelBooking(
  actor: { id: string; role: Role },
  bookingCustomerId: string
): boolean {
  return actor.role === 'OWNER' || actor.role === 'STAFF' || actor.id === bookingCustomerId;
}
