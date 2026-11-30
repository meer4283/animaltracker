import env from './config/env';
import app from './app';
import logger from './lib/logger';
import { errMsg } from './lib/errors';
import { prisma } from './lib/prisma';
import * as rabbit from './lib/rabbitmq';

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}`);
});

// Connect to RabbitMQ eagerly so topology exists; API still serves if it is down.
rabbit.connect().catch((err: unknown) => logger.warn({ err: errMsg(err) }, 'RabbitMQ not reachable yet; publishing will retry'));

async function shutdown(signal: string) {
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
