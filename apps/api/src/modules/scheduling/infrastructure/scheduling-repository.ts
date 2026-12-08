import type { Booking, BookingStatus, Resource } from '@slotforge/contracts';
import type { DbClient } from '../../../shared/db.js';
import { ConflictError } from '../../../shared/errors.js';

interface ResourceRow {
  id: string;
  tenant_id: string;
  name: string;
  category: string;
  hourly_rate_cents: number;
  currency: string;
  open_hour: number;
  close_hour: number;
  active: boolean;
  created_at: Date;
}

interface BookingRow {
  id: string;
  tenant_id: string;
  resource_id: string;
  resource_name?: string;
  customer_id: string;
  customer_email?: string;
  title: string;
  starts_at: Date;
  ends_at: Date;
  status: BookingStatus;
  total_cents: number;
  currency: string;
  trace_id: string | null;
  created_at: Date;
}

function mapResource(r: ResourceRow): Resource {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    name: r.name,
    category: r.category,
    hourlyRateCents: r.hourly_rate_cents,
    currency: r.currency.trim(),
    openHour: r.open_hour,
    closeHour: r.close_hour,
    active: r.active,
    createdAt: r.created_at.toISOString()
  };
}

function mapBooking(b: BookingRow): Booking {
  return {
    id: b.id,
    tenantId: b.tenant_id,
    resourceId: b.resource_id,
    resourceName: b.resource_name,
    customerId: b.customer_id,
    customerEmail: b.customer_email,
    title: b.title,
    startsAt: b.starts_at.toISOString(),
    endsAt: b.ends_at.toISOString(),
    status: b.status,
    totalCents: b.total_cents,
    currency: b.currency.trim(),
    traceId: b.trace_id,
    createdAt: b.created_at.toISOString()
  };
}

export class SchedulingRepository {
  async listResources(client: DbClient): Promise<Resource[]> {
    const res = await client.query<ResourceRow>(
      `SELECT id, tenant_id, name, category, hourly_rate_cents, currency, open_hour, close_hour, active, created_at
       FROM resources
       WHERE active = true
       ORDER BY name ASC`
    );
    return res.rows.map(mapResource);
  }

  async findResourceById(client: DbClient, resourceId: string): Promise<Resource | null> {
    const res = await client.query<ResourceRow>(
      `SELECT id, tenant_id, name, category, hourly_rate_cents, currency, open_hour, close_hour, active, created_at
       FROM resources
       WHERE id = $1`,
      [resourceId]
    );
    return res.rows[0] ? mapResource(res.rows[0]) : null;
  }

  async createResource(
    client: DbClient,
    input: {
      tenantId: string;
      name: string;
      category: string;
      hourlyRateCents: number;
      currency: string;
      openHour: number;
      closeHour: number;
    }
  ): Promise<Resource> {
    const res = await client.query<ResourceRow>(
      `INSERT INTO resources (tenant_id, name, category, hourly_rate_cents, currency, open_hour, close_hour)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, tenant_id, name, category, hourly_rate_cents, currency, open_hour, close_hour, active, created_at`,
      [
        input.tenantId,
        input.name,
        input.category,
        input.hourlyRateCents,
        input.currency,
        input.openHour,
        input.closeHour
      ]
    );
    return mapResource(res.rows[0]!);
  }

  async listBookings(client: DbClient): Promise<Booking[]> {
    const res = await client.query<BookingRow>(
      `SELECT
         b.id, b.tenant_id, b.resource_id, r.name AS resource_name,
         b.customer_id, u.email AS customer_email,
         b.title, b.starts_at, b.ends_at, b.status,
         b.total_cents, b.currency, b.trace_id, b.created_at
       FROM bookings b
       JOIN resources r ON r.id = b.resource_id
       JOIN users u ON u.id = b.customer_id
       ORDER BY b.starts_at DESC`
    );
    return res.rows.map(mapBooking);
  }

  async findBookingByIdForUpdate(client: DbClient, bookingId: string): Promise<Booking | null> {
    const res = await client.query<BookingRow>(
      `SELECT
         b.id, b.tenant_id, b.resource_id, r.name AS resource_name,
         b.customer_id, u.email AS customer_email,
         b.title, b.starts_at, b.ends_at, b.status,
         b.total_cents, b.currency, b.trace_id, b.created_at
       FROM bookings b
       JOIN resources r ON r.id = b.resource_id
       JOIN users u ON u.id = b.customer_id
       WHERE b.id = $1
       FOR UPDATE OF b`,
      [bookingId]
    );
    return res.rows[0] ? mapBooking(res.rows[0]) : null;
  }

  async findIdempotencyRecord(
    client: DbClient,
    scope: string,
    key: string
  ): Promise<{ status: number; body: unknown } | null> {
    const res = await client.query<{ response_status: number; response_body: unknown }>(
      `SELECT response_status, response_body
       FROM idempotency_keys
       WHERE scope = $1 AND key = $2`,
      [scope, key]
    );
    const row = res.rows[0];
    return row ? { status: row.response_status, body: row.response_body } : null;
  }

  async saveIdempotencyRecord(
    client: DbClient,
    tenantId: string,
    scope: string,
    key: string,
    status: number,
    body: unknown
  ): Promise<void> {
    await client.query(
      `INSERT INTO idempotency_keys (tenant_id, scope, key, response_status, response_body)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (tenant_id, scope, key) DO NOTHING`,
      [tenantId, scope, key, status, JSON.stringify(body)]
    );
  }

  async insertBooking(
    client: DbClient,
    input: {
      tenantId: string;
      resourceId: string;
      customerId: string;
      title: string;
      startsAt: string;
      endsAt: string;
      status: BookingStatus;
      totalCents: number;
      currency: string;
      traceId: string | null;
    }
  ): Promise<Booking> {
    try {
      const res = await client.query<BookingRow>(
        `INSERT INTO bookings (
           tenant_id, resource_id, customer_id, title,
           starts_at, ends_at, status, total_cents, currency, trace_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, tenant_id, resource_id, customer_id, title, starts_at, ends_at, status, total_cents, currency, trace_id, created_at`,
        [
          input.tenantId,
          input.resourceId,
          input.customerId,
          input.title,
          input.startsAt,
          input.endsAt,
          input.status,
          input.totalCents,
          input.currency,
          input.traceId
        ]
      );
      return mapBooking(res.rows[0]!);
    } catch (err) {
      // PostgreSQL 23P01 = exclusion_violation (bookings_no_overlap GiST constraint)
      if ((err as { code?: string }).code === '23P01') {
        throw new ConflictError(
          'This resource is already booked during the requested time slot',
          'SLOT_ALREADY_BOOKED'
        );
      }
      throw err;
    }
  }

  async updateBookingStatus(client: DbClient, bookingId: string, status: BookingStatus): Promise<Booking> {
    const res = await client.query<BookingRow>(
      `UPDATE bookings
       SET status = $2
       WHERE id = $1
       RETURNING id, tenant_id, resource_id, customer_id, title, starts_at, ends_at, status, total_cents, currency, trace_id, created_at`,
      [bookingId, status]
    );
    return mapBooking(res.rows[0]!);
  }
}
