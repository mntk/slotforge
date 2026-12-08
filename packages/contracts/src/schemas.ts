import { z } from 'zod';

export const RoleSchema = z.enum(['OWNER', 'STAFF', 'CUSTOMER']);
export type Role = z.infer<typeof RoleSchema>;

export const BookingStatusSchema = z.enum(['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED']);
export type BookingStatus = z.infer<typeof BookingStatusSchema>;

export const InvoiceStatusSchema = z.enum(['PENDING', 'PAID', 'VOID']);
export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

export const OutboxStatusSchema = z.enum(['PENDING', 'PROCESSED', 'FAILED', 'DEAD_LETTER']);
export type OutboxStatus = z.infer<typeof OutboxStatusSchema>;

export const TenantSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  timezone: z.string(),
  createdAt: z.string()
});
export type Tenant = z.infer<typeof TenantSchema>;

export const AuthUserSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  tenantSlug: z.string(),
  tenantName: z.string(),
  email: z.string().email(),
  fullName: z.string(),
  role: RoleSchema
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const LoginRequestSchema = z.object({
  tenantSlug: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6)
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const RegisterRequestSchema = z.object({
  tenantSlug: z.string().min(1),
  email: z.string().email(),
  fullName: z.string().min(2).max(100),
  password: z.string().min(6).max(100)
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const AuthResponseSchema = z.object({
  token: z.string(),
  user: AuthUserSchema
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const DemoAccountSchema = z.object({
  tenantSlug: z.string(),
  tenantName: z.string(),
  email: z.string().email(),
  fullName: z.string(),
  role: RoleSchema
});
export type DemoAccount = z.infer<typeof DemoAccountSchema>;

export const ResourceSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  name: z.string(),
  category: z.string(),
  hourlyRateCents: z.number().int().nonnegative(),
  currency: z.string(),
  openHour: z.number().int().min(0).max(23),
  closeHour: z.number().int().min(1).max(24),
  active: z.boolean(),
  createdAt: z.string()
});
export type Resource = z.infer<typeof ResourceSchema>;

export const CreateResourceRequestSchema = z.object({
  name: z.string().min(2).max(120),
  category: z.string().min(2).max(60),
  hourlyRateCents: z.number().int().min(0).max(1_000_000),
  currency: z.string().length(3).default('EUR'),
  openHour: z.number().int().min(0).max(23).default(8),
  closeHour: z.number().int().min(1).max(24).default(20)
});
export type CreateResourceRequest = z.infer<typeof CreateResourceRequestSchema>;

export const BookingSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  resourceId: z.string().uuid(),
  resourceName: z.string().optional(),
  customerId: z.string().uuid(),
  customerEmail: z.string().optional(),
  title: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  status: BookingStatusSchema,
  totalCents: z.number().int().nonnegative(),
  currency: z.string(),
  traceId: z.string().nullable().optional(),
  createdAt: z.string()
});
export type Booking = z.infer<typeof BookingSchema>;

export const CreateBookingRequestSchema = z.object({
  resourceId: z.string().uuid(),
  title: z.string().min(2).max(140),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true })
});
export type CreateBookingRequest = z.infer<typeof CreateBookingRequestSchema>;

export const InvoiceSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  bookingId: z.string().uuid(),
  amountCents: z.number().int().nonnegative(),
  currency: z.string(),
  status: InvoiceStatusSchema,
  externalPaymentRef: z.string().nullable(),
  paidAt: z.string().nullable(),
  createdAt: z.string()
});
export type Invoice = z.infer<typeof InvoiceSchema>;

export const PaymentWebhookPayloadSchema = z.object({
  eventId: z.string().min(4),
  tenantId: z.string().uuid(),
  invoiceId: z.string().uuid(),
  bookingId: z.string().uuid(),
  amountCents: z.number().int().nonnegative(),
  externalPaymentRef: z.string().min(3),
  outcome: z.enum(['SUCCEEDED', 'FAILED']).default('SUCCEEDED')
});
export type PaymentWebhookPayload = z.infer<typeof PaymentWebhookPayloadSchema>;

export const OutboxEventSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  eventType: z.string(),
  aggregateId: z.string().uuid(),
  payload: z.record(z.unknown()),
  status: OutboxStatusSchema,
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  traceId: z.string().nullable(),
  createdAt: z.string(),
  processedAt: z.string().nullable()
});
export type OutboxEvent = z.infer<typeof OutboxEventSchema>;

export const NotificationDeliverySchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  outboxEventId: z.string().uuid(),
  channel: z.string(),
  recipient: z.string(),
  subject: z.string(),
  status: z.enum(['DELIVERED', 'FAILED', 'DEAD_LETTER']),
  attempt: z.number().int(),
  errorMessage: z.string().nullable(),
  traceId: z.string().nullable(),
  createdAt: z.string()
});
export type NotificationDelivery = z.infer<typeof NotificationDeliverySchema>;

export const AuditLogSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  actorId: z.string().uuid().nullable(),
  actorRole: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  metadata: z.record(z.unknown()),
  traceId: z.string().nullable(),
  createdAt: z.string()
});
export type AuditLog = z.infer<typeof AuditLogSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    traceId: z.string().optional(),
    details: z.unknown().optional()
  })
});
export type ApiErrorBody = z.infer<typeof ApiErrorSchema>;
