import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  context,
  createLogger,
  extractTraceContext,
  getTracer,
  SpanStatusCode,
  trace
} from '@slotforge/observability';
import { BillingService, registerBillingRoutes } from './modules/billing/index.js';
import {
  createAuthGuard,
  IdentityService,
  registerIdentityRoutes
} from './modules/identity/index.js';
import {
  NotificationsService,
  registerNotificationsRoutes
} from './modules/notifications/index.js';
import { registerSchedulingRoutes, SchedulingService } from './modules/scheduling/index.js';
import { loadConfig, type AppConfig } from './shared/config.js';
import { createDbPool, type DbPool } from './shared/db.js';
import { AppError } from './shared/errors.js';

export interface BuiltServer {
  app: FastifyInstance;
  pool: DbPool;
  config: AppConfig;
}

export async function buildServer(overrides?: Partial<AppConfig>): Promise<BuiltServer> {
  const config: AppConfig = { ...loadConfig(), ...overrides };
  const logger = createLogger('slotforge-api');
  const pool = createDbPool(config.databaseUrl);

  const app = Fastify({
    logger: false
  });

  await app.register(cors, {
    origin: config.corsOrigin === '*' ? true : [config.corsOrigin, 'http://127.0.0.1:5173', 'http://localhost:5173'],
    exposedHeaders: ['x-trace-id']
  });

  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    allowList: ['127.0.0.1', '::1']
  });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'SlotForge API — Modular Monolith Showcase',
        description:
          'Multi-tenant resource & appointment booking API with PostgreSQL RLS, GiST overlap exclusion, HMAC webhooks, transactional outbox, and OpenTelemetry tracing.',
        version: '1.0.0'
      },
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
        }
      }
    }
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs'
  });

  // Extract incoming W3C traceparent and wrap each HTTP request in an active OpenTelemetry span
  const tracer = getTracer('slotforge-api');
  app.addHook('onRequest', (request, reply, done) => {
    const incomingTraceParent =
      typeof request.headers.traceparent === 'string' ? request.headers.traceparent : undefined;
    const parentCtx = extractTraceContext(incomingTraceParent);
    const span = tracer.startSpan(
      `HTTP ${request.method} ${request.url.split('?')[0]}`,
      {
        attributes: {
          'http.method': request.method,
          'http.target': request.url
        }
      },
      parentCtx
    );
    const spanCtx = trace.setSpan(parentCtx, span);
    const traceId = span.spanContext().traceId;
    reply.header('x-trace-id', traceId);

    (request as unknown as { _otelSpan?: typeof span })._otelSpan = span;

    context.with(spanCtx, () => {
      done();
    });
  });

  app.addHook('onResponse', (request, reply, done) => {
    const span = (request as unknown as { _otelSpan?: { setAttribute: (k: string, v: number) => void; setStatus: (s: { code: number }) => void; end: () => void } })._otelSpan;
    if (span) {
      span.setAttribute('http.status_code', reply.statusCode);
      if (reply.statusCode >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      span.end();
    }
    done();
  });

  // Health endpoints (liveness vs readiness)
  app.get('/health/live', { schema: { tags: ['Health'] } }, async () => ({
    status: 'ok',
    service: 'slotforge-api'
  }));

  app.get('/health/ready', { schema: { tags: ['Health'] } }, async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { status: 'ready', database: 'connected' };
    } catch (err) {
      logger.error({ err }, 'Readiness check failed');
      return reply.code(503).send({ status: 'not_ready', database: 'unreachable' });
    }
  });

  // =========================================================================
  // Composition Root: Wire bounded contexts via inverted ports (acyclic DAG)
  // =========================================================================
  const authenticate = createAuthGuard(config.jwtSecret);
  const identityService = new IdentityService(pool, config.jwtSecret);
  const notificationsService = new NotificationsService(pool);

  // Lazy late-bound adapters keep `scheduling` and `billing` completely decoupled
  let billingServiceRef: BillingService | null = null;
  let schedulingServiceRef: SchedulingService | null = null;

  const schedulingService = new SchedulingService(pool, {
    createInvoiceInTx: (tx, input) => billingServiceRef!.createInvoiceInTx(tx, input),
    voidInvoiceInTx: (tx, bookingId) => billingServiceRef!.voidInvoiceInTx(tx, bookingId)
  });
  schedulingServiceRef = schedulingService;

  const billingService = new BillingService(pool, config.webhookSecret, {
    confirmBookingInTx: (tx, bookingId) => schedulingServiceRef!.confirmBookingInTx(tx, bookingId)
  });
  billingServiceRef = billingService;

  registerIdentityRoutes(app, identityService, authenticate);
  registerSchedulingRoutes(app, schedulingService, authenticate);
  registerBillingRoutes(app, billingService, authenticate);
  registerNotificationsRoutes(app, notificationsService, authenticate);

  // Global error handler translating domain/app errors cleanly
  app.setErrorHandler((err, request, reply) => {
    const traceId = reply.getHeader('x-trace-id')?.toString();
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          traceId,
          details: err.details
        }
      });
    }

    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      logger.error({ err, url: request.url, method: request.method, traceId }, 'Unhandled API error');
    }
    return reply.code(statusCode).send({
      error: {
        code: statusCode === 429 ? 'RATE_LIMITED' : 'INTERNAL_ERROR',
        message:
          statusCode >= 500
            ? 'Internal server error'
            : err instanceof Error
              ? err.message
              : 'Request failed',
        traceId
      }
    });
  });

  app.addHook('onClose', async () => {
    await pool.end();
  });

  return { app, pool, config };
}
