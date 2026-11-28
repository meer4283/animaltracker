export const fmtDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const fmtDateTime = (d?: string | null) =>
  d
    ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—';

export const fmtTime = (d: string) => new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export const fmtKg = (kg?: number | null) => (kg == null ? '—' : `${Math.round(kg * 10) / 10} kg`);

export const fmtMoney = (n?: number | null, cur?: string | null) =>
  n == null ? '—' : `${cur ? `${cur} ` : ''}${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

export const fmtAge = (months?: number | null) => {
  if (months == null) return '—';
  if (months < 1) return '< 1 month';
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y && `${y}y`, m && `${m}m`].filter(Boolean).join(' ');
};

export const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short' });
};

export const relative = (d: string) => {
  const diff = new Date(d).getTime() - Date.now();
  const abs = Math.abs(diff);
  const mins = Math.round(abs / 60000);
  const hrs = Math.round(abs / 3600000);
  const days = Math.round(abs / 86400000);
  const txt = mins < 60 ? `${mins} min` : hrs < 48 ? `${hrs} h` : `${days} days`;
  return diff >= 0 ? `in ${txt}` : `${txt} ago`;
};

export const titleCase = (s: string) =>
  s.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export const SPECIES_EMOJI: Record<string, string> = {
  COW: '🐄', BUFFALO: '🐃', GOAT: '🐐', SHEEP: '🐑', CAMEL: '🐪', HORSE: '🐎',
  DONKEY: '🫏', DOG: '🐕', CAT: '🐈', POULTRY: '🐓', RABBIT: '🐇', OTHER: '🐾',
};
