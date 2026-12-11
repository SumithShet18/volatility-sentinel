/**
 * A timestamp in plain words, for text a person reads.
 *
 * The reports and the event feed are read by operators, not by programs, so
 * a raw ISO string like `2026-12-10T13:49:59.999Z` is replaced with
 * "13:49 UTC on 10 December 2026".
 */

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

/** "13:49 UTC on 10 December 2026". The seconds are dropped on purpose. */
export function plainUtcTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  const day = date.getUTCDate();
  const month = MONTHS[date.getUTCMonth()] ?? 'unknown';
  return `${hours}:${minutes} UTC on ${day} ${month} ${date.getUTCFullYear()}`;
}
