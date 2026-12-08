import {
  context,
  propagation,
  SpanStatusCode,
  trace,
  type Context,
  type Span,
  type Tracer
} from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { Resource } from '@opentelemetry/resources';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import pino from 'pino';

let provider: NodeTracerProvider | null = null;

export function initTelemetry(serviceName: string, otlpEndpoint?: string): { shutdown: () => Promise<void> } {
  if (provider) {
    return { shutdown: () => provider?.shutdown() ?? Promise.resolve() };
  }

  propagation.setGlobalPropagator(new W3CTraceContextPropagator());

  const resource = new Resource({
    [ATTR_SERVICE_NAME]: serviceName,
    [ATTR_SERVICE_VERSION]: '1.0.0'
  });

  const nextProvider = new NodeTracerProvider({ resource });
  const endpoint = otlpEndpoint ?? process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

  if (endpoint && process.env.NODE_ENV !== 'test') {
    const exporter = new OTLPTraceExporter({ url: endpoint });
    nextProvider.addSpanProcessor(new BatchSpanProcessor(exporter));
  }

  nextProvider.register();
  provider = nextProvider;

  return {
    shutdown: async () => {
      await nextProvider.shutdown();
      provider = null;
    }
  };
}

export function getTracer(name: string): Tracer {
  return trace.getTracer(name, '1.0.0');
}

export function getActiveTraceId(): string | null {
  const span = trace.getSpan(context.active());
  return span ? span.spanContext().traceId : null;
}

export function serializeActiveTraceParent(): string | null {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent ?? null;
}

export function extractTraceContext(traceparent: string | null | undefined): Context {
  if (!traceparent) {
    return context.active();
  }
  return propagation.extract(context.active(), { traceparent });
}

export async function withSpan<T>(
  tracerName: string,
  spanName: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<T>,
  parentCtx?: Context
): Promise<T> {
  const tracer = getTracer(tracerName);
  const baseCtx = parentCtx ?? context.active();
  return context.with(baseCtx, async () =>
    tracer.startActiveSpan(spanName, { attributes }, async (span) => {
      try {
        const result = await fn(span);
        span.setStatus({ code: SpanStatusCode.OK });
        return result;
      } catch (err) {
        span.recordException(err as Error);
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: err instanceof Error ? err.message : String(err)
        });
        throw err;
      } finally {
        span.end();
      }
    })
  );
}

export function createLogger(service: string) {
  return pino({
    level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
    base: { service },
    mixin() {
      const traceId = getActiveTraceId();
      return traceId ? { traceId } : {};
    }
  });
}

export { context, propagation, trace, SpanStatusCode };
