import { createLogger, initTelemetry } from '@slotforge/observability';
import { buildServer } from './server.js';

const logger = createLogger('slotforge-api');

async function main() {
  const telemetry = initTelemetry('slotforge-api');
  const { app, config } = await buildServer();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Gracefully shutting down API');
    await app.close();
    await telemetry.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.port, host: config.host });
  logger.info({ port: config.port, docs: `http://localhost:${config.port}/docs` }, 'SlotForge API ready');
}

main().catch((err) => {
  logger.error({ err }, 'Fatal startup error');
  process.exit(1);
});
