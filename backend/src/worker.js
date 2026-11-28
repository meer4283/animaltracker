/**
 * Background worker: RabbitMQ consumers + alert scheduler.
 * Run with `npm run worker` alongside the API.
 */
require('./config/env');
const logger = require('./lib/logger');
const { prisma } = require('./lib/prisma');
const rabbit = require('./lib/rabbitmq');
const { startScheduler } = require('./jobs/scheduler');
const { handleAiReport } = require('./queues/consumers/aiReports');
const { handleNotification } = require('./queues/consumers/notifications');
const { handleWeightRecorded, handleHealthRecorded } = require('./queues/consumers/events');

async function main() {
  const { QUEUES } = rabbit;
  await rabbit.connect();
  await rabbit.consume(QUEUES.NOTIFICATIONS, handleNotification, { prefetch: 20 });
  await rabbit.consume(QUEUES.WEIGHT_ANALYSIS, handleWeightRecorded, { prefetch: 10 });
  await rabbit.consume(QUEUES.HEALTH_ANALYSIS, handleHealthRecorded, { prefetch: 10 });
  // AI calls are slow and rate limited - keep concurrency low.
  await rabbit.consume(QUEUES.AI_REPORTS, handleAiReport, { prefetch: 2 });
  const stopScheduler = startScheduler();

  const shutdown = async (signal) => {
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
