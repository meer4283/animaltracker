/**
 * RabbitMQ connection manager with auto-reconnect, topology declaration,
 * retry-with-backoff and dead-lettering.
 *
 * Topology
 *   exchange  animal.events (topic)   domain events, e.g. weight.recorded
 *   exchange  animal.dlx    (direct)  dead letters
 *   queue     notifications.dispatch  push/in-app delivery
 *   queue     email.dispatch          outgoing email (OTP, invites, alerts)
 *   queue     ai.reports              AI analysis jobs
 *   queue     events.weight-analysis  bound to weight.recorded
 *   queue     events.health-analysis  bound to health.recorded
 *   queue     <queue>.retry           TTL'd delay queues that dead-letter back
 *   queue     <queue>.dlq             final resting place after max attempts
 */
import amqp, { type ChannelModel, type ConfirmChannel, type ConsumeMessage } from 'amqplib';
import env from '../config/env';
import logger from './logger';
import { errMsg, errProp } from './errors';

const EXCHANGES = { EVENTS: 'animal.events', DLX: 'animal.dlx', RETRY: 'animal.retry' };
const QUEUES = {
  NOTIFICATIONS: 'notifications.dispatch',
  EMAILS: 'email.dispatch',
  AI_REPORTS: 'ai.reports',
  WEIGHT_ANALYSIS: 'events.weight-analysis',
  HEALTH_ANALYSIS: 'events.health-analysis',
  KNOWLEDGE_INGEST: 'knowledge.ingest',
};
const BINDINGS = [
  { queue: QUEUES.WEIGHT_ANALYSIS, pattern: 'weight.recorded' },
  { queue: QUEUES.HEALTH_ANALYSIS, pattern: 'health.recorded' },
];
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 15_000;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];
export type JobMeta = { attempts: number; maxAttempts: number };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type JobHandler = (payload: any, meta: JobMeta) => Promise<void>;
type Consumer = { queue: string; handler: JobHandler; prefetch: number };

let connection: ChannelModel | null = null;
let channel: ConfirmChannel | null = null;
let connecting: Promise<ConfirmChannel> | null = null;
const consumers: Consumer[] = []; // re-registered after reconnect

async function assertTopology(ch: ConfirmChannel) {
  await ch.assertExchange(EXCHANGES.EVENTS, 'topic', { durable: true });
  await ch.assertExchange(EXCHANGES.DLX, 'direct', { durable: true });
  await ch.assertExchange(EXCHANGES.RETRY, 'direct', { durable: true });

  for (const q of Object.values(QUEUES)) {
    await ch.assertQueue(q, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': EXCHANGES.DLX, 'x-dead-letter-routing-key': q },
    });
    // Delay queue: messages sit for RETRY_DELAY_MS then dead-letter back into the main queue.
    await ch.assertQueue(`${q}.retry`, {
      durable: true,
      arguments: {
        'x-message-ttl': RETRY_DELAY_MS,
        'x-dead-letter-exchange': '',
        'x-dead-letter-routing-key': q,
      },
    });
    await ch.bindQueue(`${q}.retry`, EXCHANGES.RETRY, q);
    await ch.assertQueue(`${q}.dlq`, { durable: true });
    await ch.bindQueue(`${q}.dlq`, EXCHANGES.DLX, q);
  }
  for (const b of BINDINGS) await ch.bindQueue(b.queue, EXCHANGES.EVENTS, b.pattern);
}

async function connect(): Promise<ConfirmChannel> {
  if (channel) return channel;
  if (connecting) return connecting;
  connecting = (async () => {
    connection = await amqp.connect(env.RABBITMQ_URL, { heartbeat: 30 });
    connection.on('error', (err) => logger.error({ err }, 'RabbitMQ connection error'));
    connection.on('close', () => {
      logger.warn('RabbitMQ connection closed, reconnecting in 5s');
      channel = null;
      connection = null;
      setTimeout(() => reconnect(), 5000);
    });
    const ch = await connection.createConfirmChannel();
    await assertTopology(ch);
    channel = ch;
    logger.info('RabbitMQ connected');
    return ch;
  })();
  try {
    return await connecting;
  } finally {
    connecting = null;
  }
}

async function reconnect() {
  try {
    await connect();
    for (const c of consumers) await startConsumer(c);
  } catch (err) {
    logger.error({ err: errMsg(err) }, 'RabbitMQ reconnect failed, retrying in 5s');
    setTimeout(() => reconnect(), 5000);
  }
}

function encode(payload: unknown) {
  return Buffer.from(JSON.stringify(payload));
}

/**
 * Publish to a work queue. Never throws: if the broker is down the caller keeps
 * working (the scheduler re-enqueues stale jobs), we just log.
 */
async function sendToQueue(queue: string, payload: unknown, headers: Record<string, unknown> = {}) {
  try {
    const ch = await connect();
    ch.sendToQueue(queue, encode(payload), {
      persistent: true,
      contentType: 'application/json',
      headers,
    });
    await ch.waitForConfirms();
    return true;
  } catch (err) {
    logger.warn({ err: errMsg(err), queue }, 'Failed to enqueue message');
    return false;
  }
}

/** Publish a domain event on the topic exchange. Never throws. */
async function publishEvent(routingKey: string, payload: Record<string, unknown>) {
  try {
    const ch = await connect();
    ch.publish(EXCHANGES.EVENTS, routingKey, encode({ ...payload, event: routingKey, at: new Date() }), {
      persistent: true,
      contentType: 'application/json',
    });
    await ch.waitForConfirms();
    return true;
  } catch (err) {
    logger.warn({ err: errMsg(err), routingKey }, 'Failed to publish event');
    return false;
  }
}

async function startConsumer({ queue, handler, prefetch }: Consumer) {
  const ch = await connect();
  await ch.prefetch(prefetch);
  await ch.consume(queue, async (msg: ConsumeMessage | null) => {
    if (!msg) return;
    const attempts = Number(msg.properties.headers?.['x-attempts'] || 0) + 1;
    let payload: unknown;
    try {
      payload = JSON.parse(msg.content.toString());
    } catch {
      logger.error({ queue }, 'Malformed message, dead-lettering');
      ch.nack(msg, false, false);
      return;
    }
    try {
      await handler(payload, { attempts, maxAttempts: MAX_ATTEMPTS });
      ch.ack(msg);
    } catch (err) {
      if (attempts < MAX_ATTEMPTS && errProp(err, 'retryable') !== false) {
        logger.warn({ queue, attempts, err: errMsg(err) }, 'Handler failed, scheduling retry');
        ch.publish(EXCHANGES.RETRY, queue, msg.content, {
          persistent: true,
          contentType: 'application/json',
          headers: { ...msg.properties.headers, 'x-attempts': attempts },
        });
        ch.ack(msg);
      } else {
        logger.error({ queue, attempts, err: errMsg(err) }, 'Handler failed permanently, dead-lettering');
        ch.nack(msg, false, false);
      }
    }
  });
  logger.info({ queue, prefetch }, 'Consumer started');
}

/** Register a consumer (re-attached automatically after reconnects). */
async function consume(queue: string, handler: JobHandler, { prefetch = 5 } = {}) {
  const c = { queue, handler, prefetch };
  consumers.push(c);
  await startConsumer(c);
}

async function close() {
  try {
    if (channel) await channel.close();
    if (connection) {
      connection.removeAllListeners('close');
      await connection.close();
    }
  } catch {
    /* ignore */
  }
}

export { connect, sendToQueue, publishEvent, consume, close, QUEUES, EXCHANGES };
