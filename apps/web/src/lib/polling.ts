/**
 * Every polling interval in the web app lives here, so the refresh behaviour
 * of the whole product can be read in one place.
 */
export const POLL_INTERVALS = {
  /** Liveness of the API, database and broker. */
  health: 15_000,
  /** Public configuration and feature flags. */
  config: 60_000,
  /** Latest detector row per asset. */
  live: 30_000,
  /** Investigation list and the case file. */
  investigations: 30_000,
  investigation: 30_000,
  /** Threshold proposals. */
  thresholds: 60_000,
  /** Pipeline health, consumer lag and freshness. */
  pipeline: 30_000,
  /** Alert history. */
  alerts: 60_000,
  /** Detector series for the charts. */
  volatility: 60_000,
  /** Stored candles for the price chart. */
  candles: 60_000,
  /** Live agent progress events. */
  events: 15_000,
} as const;

export type PollInterval = keyof typeof POLL_INTERVALS;
