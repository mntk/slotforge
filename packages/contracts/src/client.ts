import type {
  AuditLog,
  AuthResponse,
  AuthUser,
  Booking,
  CreateBookingRequest,
  CreateResourceRequest,
  DemoAccount,
  Invoice,
  LoginRequest,
  NotificationDelivery,
  OutboxEvent,
  RegisterRequest,
  Resource
} from './schemas.js';

export class SlotForgeApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly traceId?: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, traceId?: string, details?: unknown) {
    super(message);
    this.name = 'SlotForgeApiError';
    this.status = status;
    this.code = code;
    this.traceId = traceId;
    this.details = details;
  }
}

export interface ClientOptions {
  baseUrl: string;
  getToken?: () => string | null;
}

function generateTraceParent(): { traceparent: string; traceId: string } {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const traceId = hex.slice(0, 32);
  const spanId = hex.slice(32, 48);
  return {
    traceId,
    traceparent: `00-${traceId}-${spanId}-01`
  };
}

export function createSlotForgeClient(options: ClientOptions) {
  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ): Promise<{ data: T; traceId: string; status: number }> {
    const { traceparent, traceId } = generateTraceParent();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      traceparent,
      ...extraHeaders
    };
    const token = options.getToken?.();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(`${options.baseUrl.replace(/\/$/, '')}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });

    const responseTraceId = response.headers.get('x-trace-id') ?? traceId;
    const text = await response.text();
    const parsed = text ? JSON.parse(text) : null;

    if (!response.ok) {
      const errObj = parsed?.error;
      throw new SlotForgeApiError(
        response.status,
        errObj?.code ?? 'HTTP_ERROR',
        errObj?.message ?? `Request failed with status ${response.status}`,
        errObj?.traceId ?? responseTraceId,
        errObj?.details
      );
    }

    return { data: parsed as T, traceId: responseTraceId, status: response.status };
  }

  return {
    listDemoAccounts: () => request<{ accounts: DemoAccount[] }>('GET', '/api/auth/demo-accounts'),
    login: (payload: LoginRequest) => request<AuthResponse>('POST', '/api/auth/login', payload),
    register: (payload: RegisterRequest) => request<AuthResponse>('POST', '/api/auth/register', payload),
    demoLogin: (tenantSlug: string, email: string) =>
      request<AuthResponse>('POST', '/api/auth/demo-login', { tenantSlug, email }),
    me: () => request<{ user: AuthUser }>('GET', '/api/auth/me'),

    listResources: () => request<{ resources: Resource[] }>('GET', '/api/resources'),
    createResource: (payload: CreateResourceRequest) =>
      request<{ resource: Resource }>('POST', '/api/resources', payload),

    listBookings: () => request<{ bookings: Booking[] }>('GET', '/api/bookings'),
    createBooking: (payload: CreateBookingRequest, idempotencyKey: string) =>
      request<{ booking: Booking; invoice: Invoice; idempotentReplay: boolean }>(
        'POST',
        '/api/bookings',
        payload,
        { 'Idempotency-Key': idempotencyKey }
      ),
    cancelBooking: (bookingId: string) =>
      request<{ booking: Booking }>('POST', `/api/bookings/${bookingId}/cancel`, {}),

    listInvoices: () => request<{ invoices: Invoice[] }>('GET', '/api/invoices'),
    simulatePaymentWebhook: (invoiceId: string, eventId?: string) =>
      request<{
        duplicate: boolean;
        eventId: string;
        invoice: Invoice;
        bookingStatus: string;
      }>('POST', `/api/invoices/${invoiceId}/simulate-payment`, eventId ? { eventId } : {}),

    getOpsOverview: () =>
      request<{
        outbox: OutboxEvent[];
        deliveries: NotificationDelivery[];
        auditLogs: AuditLog[];
        simulateOutage: boolean;
      }>('GET', '/api/ops/overview'),
    setOutageSimulation: (enabled: boolean) =>
      request<{ simulateOutage: boolean }>('POST', '/api/ops/simulate-outage', { enabled }),
    replayOutboxEvent: (eventId: string) =>
      request<{ event: OutboxEvent }>('POST', `/api/ops/outbox/${eventId}/replay`, {})
  };
}
