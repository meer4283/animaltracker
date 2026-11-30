/**
 * Outgoing email.
 *
 * queueEmail() puts the message on RabbitMQ (email.dispatch) and the worker
 * sends it, with retries and a DLQ. If the broker is unreachable it sends
 * straight away instead, so a password-reset code is never silently lost.
 *
 * Transport: SMTP when SMTP_HOST is set (Mailpit locally, any provider in
 * production: SES, Postmark, Mailgun, Gmail...). Without SMTP_HOST, emails are
 * logged in development and dropped with a warning in production.
 */
import nodemailer from 'nodemailer';
import env from '../../config/env';
import logger from '../../lib/logger';
import { errMsg } from '../../lib/errors';
import { sendToQueue, QUEUES } from '../../lib/rabbitmq';

export type EmailAttachment = { filename: string; content: string; encoding?: 'base64'; contentType?: string };
export type EmailMessage = { to: string; subject: string; html: string; text: string; attachments?: EmailAttachment[] };

let transporter: nodemailer.Transporter | null = null;
function getTransport() {
  if (transporter) return transporter;
  if (env.SMTP_HOST) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      pool: true,
      maxConnections: 3,
    });
  } else {
    transporter = nodemailer.createTransport({ jsonTransport: true });
  }
  return transporter;
}

const isConfigured = () => Boolean(env.SMTP_HOST);

/** Send now. Throws on SMTP failure (the queue consumer retries). */
async function sendEmail({ to, subject, html, text, attachments }: EmailMessage) {
  if (!isConfigured()) {
    if (env.NODE_ENV === 'production') {
      logger.warn({ to, subject }, '[email] SMTP_HOST not set - email not sent');
      return { skipped: true };
    }
    logger.info({ to, subject, text }, '[email] SMTP not configured, logging instead');
    return { skipped: true };
  }
  const info = await getTransport().sendMail({ from: env.MAIL_FROM, to, subject, html, text, attachments });
  logger.info({ to, subject, messageId: info.messageId }, '[email] sent');
  return { messageId: info.messageId };
}

/** Queue for the worker; falls back to sending inline when RabbitMQ is down. */
async function queueEmail(message: EmailMessage) {
  const queued = await sendToQueue(QUEUES.EMAILS, message);
  if (queued) return { queued: true };
  try {
    await sendEmail(message);
    return { queued: false, sent: true };
  } catch (err) {
    logger.error({ err: errMsg(err), to: message.to }, '[email] inline send failed');
    return { queued: false, sent: false };
  }
}

/** Queue consumer: email.dispatch payload = { to, subject, html, text } */
async function handleEmail(message: EmailMessage) {
  if (!message?.to || !message?.subject) return; // malformed, nothing to retry
  await sendEmail(message);
}

export { sendEmail, queueEmail, handleEmail, isConfigured };
