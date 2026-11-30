import { PrismaClient, Prisma } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { __prisma?: PrismaClient };

const prisma =
  globalForPrisma.__prisma ||
  new PrismaClient({
    log: process.env.PRISMA_LOG_QUERIES === 'true' ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.__prisma = prisma;

/**
 * JSON replacer for Express: Prisma returns Decimal objects for DECIMAL columns,
 * which serialize to strings by default, and BigInt, which JSON can't encode.
 * The mobile app wants plain numbers.
 */
function jsonReplacer(this: Record<string, unknown>, key: string, value: unknown) {
  const raw = this[key];
  if (raw && Prisma.Decimal.isDecimal(raw)) return (raw as Prisma.Decimal).toNumber();
  // BIGINT columns (file sizes) - JSON.stringify throws on bigint.
  if (typeof value === 'bigint') return Number(value);
  return value;
}

/** Transaction client type, for helpers that run inside $transaction. */
export type Tx = Prisma.TransactionClient;
export { prisma, Prisma, jsonReplacer };
