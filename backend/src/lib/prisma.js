const { PrismaClient, Prisma } = require('@prisma/client');

const prisma = global.__prisma || new PrismaClient({
  log: process.env.PRISMA_LOG_QUERIES === 'true' ? ['query', 'warn', 'error'] : ['warn', 'error'],
});

if (process.env.NODE_ENV !== 'production') global.__prisma = prisma;

/**
 * JSON replacer for Express: Prisma returns Decimal objects for DECIMAL columns,
 * which serialize to strings by default. The mobile app wants plain numbers.
 */
function jsonReplacer(key, value) {
  const raw = this[key];
  if (raw && Prisma.Decimal.isDecimal(raw)) return raw.toNumber();
  return value;
}

module.exports = { prisma, Prisma, jsonReplacer };
