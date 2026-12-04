/** Exponential backoff with full jitter, bounded by `maxMs`. */
export function backoffDelay(
  attempt: number,
  baseMs: number,
  maxMs: number,
  random: () => number = Math.random,
): number {
  const exponent = Math.min(attempt, 30);
  const ceiling = Math.min(maxMs, baseMs * 2 ** exponent);
  return Math.floor(random() * ceiling);
}

/** Deterministic per-symbol key used for every domain topic. */
export function symbolKey(symbol: string): string {
  return symbol;
}
