export interface AppConfig {
  port: number;
  host: string;
  databaseUrl: string;
  databaseAdminUrl: string;
  jwtSecret: string;
  webhookSecret: string;
  corsOrigin: string;
  otlpEndpoint?: string;
}

export function loadConfig(): AppConfig {
  return {
    port: Number(process.env.PORT ?? 3001),
    host: process.env.HOST ?? '0.0.0.0',
    databaseUrl:
      process.env.DATABASE_URL ??
      'postgres://slotforge_app:slotforge_app_dev@127.0.0.1:5433/slotforge',
    databaseAdminUrl:
      process.env.DATABASE_ADMIN_URL ??
      'postgres://slotforge_admin:slotforge_admin_dev@127.0.0.1:5433/slotforge',
    jwtSecret: process.env.JWT_SECRET ?? 'slotforge-dev-jwt-secret-change-in-prod-32chars',
    webhookSecret: process.env.WEBHOOK_SECRET ?? 'slotforge-dev-webhook-hmac-secret',
    corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT
  };
}
