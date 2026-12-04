/**
 * Background worker: RabbitMQ consumers + alert scheduler.
 * Run with `npm run worker` alongside the API.
 */
import { ingestDocument } from './services/knowledge';
import './config/env';
import logger from './lib/logger';
import { prisma } from './lib/prisma';
import * as rabbit from './lib/rabbitmq';
import { startScheduler } from './jobs/scheduler';
import { handleAiReport } from './queues/consumers/aiReports';
import { handleNotification } from './queues/consumers/notifications';
import { handleEmail } from './services/email';
import { handleWeightRecorded, handleHealthRecorded } from './queues/consumers/events';

async function main() {
  const { QUEUES } = rabbit;
  await rabbit.connect();
  await rabbit.consume(QUEUES.NOTIFICATIONS, handleNotification, { prefetch: 20 });
  await rabbit.consume(QUEUES.EMAILS, handleEmail, { prefetch: 5 });
  await rabbit.consume(QUEUES.WEIGHT_ANALYSIS, handleWeightRecorded, { prefetch: 10 });
  await rabbit.consume(QUEUES.HEALTH_ANALYSIS, handleHealthRecorded, { prefetch: 10 });
  // AI calls are slow and rate limited - keep concurrency low.
  await rabbit.consume(QUEUES.AI_REPORTS, handleAiReport, { prefetch: 2 });
  // Reading + embedding uploaded guides: one at a time keeps memory and API use low.
  await rabbit.consume(QUEUES.KNOWLEDGE_INGEST, ingestDocument, { prefetch: 1 });
  const stopScheduler = startScheduler();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down worker');
    stopScheduler();
    await rabbit.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  logger.info('Worker ready');
}

main().catch((err) => {
  logger.error({ err }, 'Worker failed to start');
  process.exit(1);
});
