import { createLogger, initTelemetry } from '@slotforge/observability';
import { createWorkerPool, OutboxProcessor } from './processor.js';

const logger = createLogger('slotforge-worker');

async function main() {
  const telemetry = initTelemetry('slotforge-worker');
  const pool = createWorkerPool();
  const processor = new OutboxProcessor(pool);
  const pollMs = Number(process.env.WORKER_POLL_MS ?? 1000);

  let running = true;
  let inFlight = false;

  const tick = async () => {
    if (!running || inFlight) return;
    inFlight = true;
    try {
      const summary = await processor.processBatch(10);
      if (summary.claimed > 0) {
        logger.info(summary, 'Processed outbox batch');
      }
    } catch (err) {
      logger.error({ err }, 'Outbox poll tick failed');
    } finally {
      inFlight = false;
    }
  };

  const interval = setInterval(() => void tick(), pollMs);
  void tick();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Gracefully shutting down worker');
    running = false;
    clearInterval(interval);
    await pool.end();
    await telemetry.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  logger.info({ pollMs }, 'SlotForge Outbox Worker listening');
}

main().catch((err) => {
  logger.error({ err }, 'Worker fatal error');
  process.exit(1);
});
