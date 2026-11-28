const env = require('./config/env');
const app = require('./app');
const logger = require('./lib/logger');
const { prisma } = require('./lib/prisma');
const rabbit = require('./lib/rabbitmq');

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}`);
});

// Connect to RabbitMQ eagerly so topology exists; API still serves if it is down.
rabbit.connect().catch((err) => logger.warn({ err: err.message }, 'RabbitMQ not reachable yet; publishing will retry'));

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down API');
  server.close(async () => {
    await rabbit.close();
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
