import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:4000'),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  // Sign-ins last at least a year; each refresh starts a new year (sliding).
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().default(365).transform((d) => Math.max(365, d)),
  RABBITMQ_URL: z.string().default('amqp://localhost:5672'),
  AI_PROVIDER: z.enum(['anthropic', 'openai']).default('anthropic'),
  AI_FALLBACK: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  ANTHROPIC_API_KEY: z.string().optional().default(''),
  AI_MODEL: z.string().default('claude-opus-5-5'),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_MODEL: z.string().default('gpt-5.5'),
  APP_NAME: z.string().default('Animal Tracker'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  MAIL_FROM: z.string().default('Animal Tracker <no-reply@animaltracker.app>'),
  OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  INVITE_TTL_DAYS: z.coerce.number().int().min(1).max(60).default(7),
  WEATHER_API_URL: z.string().url().default('https://api.open-meteo.com'),
  GEOCODING_API_URL: z.string().url().default('https://geocoding-api.open-meteo.com'),
  UPLOAD_DIR: z.string().default('uploads'),
  MAX_UPLOAD_MB: z.coerce.number().default(10),
  MAX_VIDEO_MB: z.coerce.number().default(100),
  OPENAI_TRANSCRIBE_MODEL: z.string().default('gpt-transcribe'),
  OPENAI_TTS_MODEL: z.string().default('gpt-4o-mini-tts'),
  OPENAI_TTS_VOICE: z.string().default('alloy'),
  /** Embedding model for the AI knowledge base (uploaded care guides). */
  OPENAI_EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  /** Largest document upload for the knowledge base, in MB. */
  MAX_DOCUMENT_MB: z.coerce.number().default(25),
  // Push notifications (Firebase Cloud Messaging): service-account JSON (raw or base64) or a file path.
  FIREBASE_SERVICE_ACCOUNT: z.string().optional().default(''),
  FIREBASE_SERVICE_ACCOUNT_FILE: z.string().optional().default(''),
  DOSE_REMINDER_LEAD_MINUTES: z.coerce.number().default(30),
  DOSE_MISSED_AFTER_HOURS: z.coerce.number().default(6),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;
if (env.NODE_ENV === 'production' && env.JWT_ACCESS_SECRET.startsWith('change-me')) {
  // eslint-disable-next-line no-console
  console.error('Refusing to start in production with default JWT secrets.');
  process.exit(1);
}

export default env;
