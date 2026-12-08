import type {
  AuthUser,
  Booking,
  CreateBookingRequest,
  CreateResourceRequest,
  Invoice,
  Resource
} from '@slotforge/contracts';
import { getActiveTraceId } from '@slotforge/observability';
import {
  appendAuditLog,
  appendOutboxEvent,
  withTenantTransaction,
  type DbClient,
  type DbPool
} from '../../../shared/db.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError
} from '../../../shared/errors.js';
import {
  calculateBookingPriceCents,
  canCancelBooking,
  canTransitionBookingStatus,
  validateBookingSlot
} from '../domain/booking-rules.js';
import { SchedulingRepository } from '../infrastructure/scheduling-repository.js';

/**
 * Port inverted at the composition root so `scheduling` stays decoupled from `billing`
 * and the module dependency graph remains strictly acyclic.
 */
export interface BillingPort {
  createInvoiceInTx(
    tx: DbClient,
    input: { tenantId: string; bookingId: string; amountCents: number; currency: string }
  ): Promise<Invoice>;
  voidInvoiceInTx(tx: DbClient, bookingId: string): Promise<void>;
}

export class SchedulingService {
  private readonly repo = new SchedulingRepository();

  constructor(
    private readonly pool: DbPool,
    private readonly billingPort: BillingPort
  ) {}

  async listResources(actor: AuthUser): Promise<Resource[]> {
    return withTenantTransaction(this.pool, actor.tenantId, (tx) => this.repo.listResources(tx));
  }

  async createResource(actor: AuthUser, input: CreateResourceRequest): Promise<Resource> {
    if (input.closeHour <= input.openHour) {
      throw new ValidationError('closeHour must be greater than openHour');
    }

    return withTenantTransaction(this.pool, actor.tenantId, async (tx) => {
      const resource = await this.repo.createResource(tx, {
        tenantId: actor.tenantId,
        name: input.name,
        category: input.category,
        hourlyRateCents: input.hourlyRateCents,
        currency: input.currency.toUpperCase(),
        openHour: input.openHour,
        closeHour: input.closeHour
      });

      await appendAuditLog(tx, {
        tenantId: actor.tenantId,
        actorId: actor.id,
        actorRole: actor.role,
        action: 'RESOURCE_CREATED',
        entityType: 'resource',
        entityId: resource.id,
        metadata: { name: resource.name, hourlyRateCents: resource.hourlyRateCents }
      });

      return resource;
    });
  }

  async listBookings(actor: AuthUser): Promise<Booking[]> {
    return withTenantTransaction(this.pool, actor.tenantId, (tx) => this.repo.listBookings(tx));
  }

  async createBooking(
    actor: AuthUser,
    input: CreateBookingRequest,
    idempotencyKey?: string
  ): Promise<{ booking: Booking; invoice: Invoice; idempotentReplay: boolean }> {
    const slot = validateBookingSlot(input.startsAt, input.endsAt);
    if (!slot.valid || !slot.durationMinutes) {
      throw new ValidationError(slot.reason ?? 'Invalid booking time range');
    }
    const durationMinutes = slot.durationMinutes;

    return withTenantTransaction(this.pool, actor.tenantId, async (tx) => {
      if (idempotencyKey) {
        // Advisory lock on (tenantId, key) prevents concurrent duplicate requests with the exact same key
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `${actor.tenantId}:create-booking:${idempotencyKey}`
        ]);
        const existing = await this.repo.findIdempotencyRecord(tx, 'create-booking', idempotencyKey);
        if (existing) {
          const cached = existing.body as { booking: Booking; invoice: Invoice };
          return { ...cached, idempotentReplay: true };
        }
      }

      const resource = await this.repo.findResourceById(tx, input.resourceId);
      if (!resource) {
        throw new NotFoundError('Resource not found in your tenant');
      }

      const totalCents = calculateBookingPriceCents(resource.hourlyRateCents, durationMinutes);
      const booking = await this.repo.insertBooking(tx, {
        tenantId: actor.tenantId,
        resourceId: resource.id,
        customerId: actor.id,
        title: input.title,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        status: 'PENDING_PAYMENT',
        totalCents,
        currency: resource.currency,
        traceId: getActiveTraceId()
      });

      booking.resourceName = resource.name;
      booking.customerEmail = actor.email;

      const invoice = await this.billingPort.createInvoiceInTx(tx, {
        tenantId: actor.tenantId,
        bookingId: booking.id,
        amountCents: totalCents,
        currency: resource.currency
      });

      await appendOutboxEvent(tx, {
        tenantId: actor.tenantId,
        eventType: 'BookingCreated',
        aggregateId: booking.id,
        payload: {
          bookingId: booking.id,
          invoiceId: invoice.id,
          resourceName: resource.name,
          customerEmail: actor.email,
          title: booking.title,
          startsAt: booking.startsAt,
          endsAt: booking.endsAt,
          totalCents: booking.totalCents,
          currency: booking.currency
        }
      });

      await appendAuditLog(tx, {
        tenantId: actor.tenantId,
        actorId: actor.id,
        actorRole: actor.role,
        action: 'BOOKING_CREATED',
        entityType: 'booking',
        entityId: booking.id,
        metadata: { resourceId: resource.id, invoiceId: invoice.id, totalCents }
      });

      const responsePayload = { booking, invoice };
      if (idempotencyKey) {
        await this.repo.saveIdempotencyRecord(
          tx,
          actor.tenantId,
          'create-booking',
          idempotencyKey,
          201,
          responsePayload
        );
      }

      return { ...responsePayload, idempotentReplay: false };
    });
  }

  async cancelBooking(actor: AuthUser, bookingId: string): Promise<Booking> {
    return withTenantTransaction(this.pool, actor.tenantId, async (tx) => {
      const existing = await this.repo.findBookingByIdForUpdate(tx, bookingId);
      if (!existing) {
        throw new NotFoundError('Booking not found');
      }
      if (!canCancelBooking({ id: actor.id, role: actor.role }, existing.customerId)) {
        throw new ForbiddenError('Customers may only cancel their own bookings');
      }
      if (!canTransitionBookingStatus(existing.status, 'CANCELLED')) {
        throw new ConflictError(`Booking is already ${existing.status}`, 'INVALID_STATE_TRANSITION');
      }

      const updated = await this.repo.updateBookingStatus(tx, bookingId, 'CANCELLED');
      updated.resourceName = existing.resourceName;
      updated.customerEmail = existing.customerEmail;

      await this.billingPort.voidInvoiceInTx(tx, bookingId);

      await appendOutboxEvent(tx, {
        tenantId: actor.tenantId,
        eventType: 'BookingCancelled',
        aggregateId: updated.id,
        payload: {
          bookingId: updated.id,
          resourceName: existing.resourceName ?? 'Resource',
          customerEmail: existing.customerEmail ?? actor.email,
          title: updated.title
        }
      });

      await appendAuditLog(tx, {
        tenantId: actor.tenantId,
        actorId: actor.id,
        actorRole: actor.role,
        action: 'BOOKING_CANCELLED',
        entityType: 'booking',
        entityId: updated.id,
        metadata: { previousStatus: existing.status }
      });

      return updated;
    });
  }

  /**
   * Exposed via Scheduling facade for Billing confirmation inside the same DB transaction.
   */
  async confirmBookingInTx(tx: DbClient, bookingId: string): Promise<Booking> {
    const existing = await this.repo.findBookingByIdForUpdate(tx, bookingId);
    if (!existing) {
      throw new NotFoundError('Booking not found for invoice');
    }
    if (existing.status === 'CONFIRMED') {
      return existing;
    }
    if (!canTransitionBookingStatus(existing.status, 'CONFIRMED')) {
      throw new ConflictError(
        `Cannot confirm booking from status ${existing.status}`,
        'INVALID_STATE_TRANSITION'
      );
    }
    const updated = await this.repo.updateBookingStatus(tx, bookingId, 'CONFIRMED');
    updated.resourceName = existing.resourceName;
    updated.customerEmail = existing.customerEmail;
    return updated;
  }
}
