const EM_DASH = '—';

export function formatPrice(value: number | null | undefined, symbol: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH;
  const digits = symbol === 'BTCUSDT' ? 2 : symbol === 'ETHUSDT' ? 2 : 3;
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatBp(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH;
  return `${(value * 10_000).toFixed(digits)} bp`;
}

export function formatPercent(
  value: number | null | undefined,
  digits = 1,
  alreadyPercent = false,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH;
  const percent = alreadyPercent ? value : value * 100;
  return `${percent >= 0 ? '+' : ''}${percent.toFixed(digits)}%`;
}

export function formatZ(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH;
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}σ`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH;
  return value.toLocaleString('en-US');
}

export function formatCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH;
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(
    value,
  );
}

export function formatTimestamp(iso: string | null | undefined, includeDate = true): string {
  if (!iso) return EM_DASH;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return EM_DASH;
  return date.toLocaleString('en-GB', {
    ...(includeDate ? { day: '2-digit', month: 'short', year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return EM_DASH;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return EM_DASH;
  return date.toISOString().slice(0, 10);
}

export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return EM_DASH;
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return EM_DASH;
  const seconds = Math.round((now - time) / 1000);
  if (Math.abs(seconds) < 60)
    return `${seconds >= 0 ? '' : 'in '}${Math.abs(seconds)}s${seconds >= 0 ? ' ago' : ''}`;
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return `${Math.abs(minutes)}m${minutes >= 0 ? ' ago' : ''}`;
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 48) return `${Math.abs(hours)}h${hours >= 0 ? ' ago' : ''}`;
  return `${Math.round(hours / 24)}d${hours >= 0 ? ' ago' : ''}`;
}

export function toIsoOrUndefined(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * Reports written before the plain-time rule carry an ISO timestamp in their
 * headline. The stored text stays as it is (it is evidence), but the page
 * shows it the way a person reads it.
 */
export function humanizeTimestamps(text: string): string {
  return text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(?:\.\d+)?)?Z/g, (match) => {
    const date = new Date(match);
    if (Number.isNaN(date.getTime())) return match;
    const hours = String(date.getUTCHours()).padStart(2, '0');
    const minutes = String(date.getUTCMinutes()).padStart(2, '0');
    return `${hours}:${minutes} UTC on ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
  });
}

export { EM_DASH };
