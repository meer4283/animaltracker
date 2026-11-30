/** Money and quantity formatting for the farm cost tracker. */
export function fmtMoney(amount: number | null | undefined, currency = 'USD', opts: { compact?: boolean } = {}) {
  const n = Number(amount ?? 0);
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      // Whole amounts without decimals; anything with cents always shows two.
      maximumFractionDigits: opts.compact || Math.abs(n) >= 1000 ? 0 : 2,
      minimumFractionDigits: opts.compact || Math.abs(n) >= 1000 || Number.isInteger(n) ? 0 : 2,
      ...(opts.compact && Math.abs(n) >= 10000 ? { notation: 'compact' } : {}),
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(n % 1 ? 2 : 0)}`;
  }
}

export const fmtNum = (n: number, max = 2) => Number(n).toLocaleString(undefined, { maximumFractionDigits: max });

/** "750 ml" or "750 ml · 0.75 bottle" when the item has a pack size. */
export function fmtStock(quantity: number, unit: string, packSize?: number | null, packLabel?: string | null) {
  const base = `${fmtNum(quantity)} ${unit}`;
  if (!packSize || !packLabel) return base;
  const packs = quantity / packSize;
  return `${base} · ${fmtNum(packs, 2)} ${packLabel}${Math.abs(packs - 1) < 0.005 ? '' : 's'}`;
}

export const CURRENCIES = ['PKR', 'USD', 'INR', 'BDT', 'AED', 'SAR', 'EUR', 'GBP', 'KES', 'NGN'] as const;
