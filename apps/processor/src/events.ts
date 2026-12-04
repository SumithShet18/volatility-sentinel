import { DETECTOR_VERSION, type DetectedAlert, type DetectedRow } from '@volsentry/detector';
import type { AlertEvent, Source, VolatilityRow } from '@volsentry/schemas';

export interface Enrichment {
  configVersion: string;
  source: Source;
}

/** Adds provenance fields required by the wire contract. */
export function buildVolatilityRow(
  row: DetectedRow,
  enrichment: Enrichment & { latencyMs: number | null },
): VolatilityRow {
  return {
    ...row,
    latencyMs: enrichment.latencyMs,
    configVersion: enrichment.configVersion,
    source: enrichment.source,
  };
}

/** Adds provenance fields required by the alert contract. */
export function buildAlertEvents(
  alerts: readonly DetectedAlert[],
  enrichment: Enrichment,
): AlertEvent[] {
  return alerts.map((alert) => ({
    ...alert,
    configVersion: enrichment.configVersion,
    detectorVersion: DETECTOR_VERSION,
    source: enrichment.source,
  }));
}

/** Clamps clock skew to zero while keeping the measured ingestion delay. */
export function measureLatency(now: number, candleCloseTime: number): number {
  return Math.max(0, now - candleCloseTime);
}
