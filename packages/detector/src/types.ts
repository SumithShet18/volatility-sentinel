import type { AlertType, Symbol, Tier } from '@volsentry/schemas';

export const DETECTOR_VERSION = '1.0.0';

export interface DetectorSettings {
  baselineWindowMinutes: number;
  baselineGridMinutes: number;
  baselinePoints: number;
  minBaselinePoints: number;
  minValidFraction: number;
  minStdRatio: number;
  ewmaLambda: number;
  elevatedZ: number;
  highZ: number;
  exitZ: number;
  exitConfirmMinutes: number;
  cooldownMinutes: number;
  floors: Record<string, number>;
}

export interface DetectedRow {
  symbol: Symbol;
  ts: string;
  openTime: number;
  close: number;
  vol5m: number | null;
  vol15m: number | null;
  vol1h: number | null;
  vol24h: number | null;
  ewma: number | null;
  parkinson: number | null;
  volumeRatio: number | null;
  baselineMean: number | null;
  baselineStd: number | null;
  z: number | null;
  percentile: number | null;
  tier: Tier;
  inEpisode: boolean;
  warmingUp: boolean;
  gapMinutes: number;
}

export interface DetectedAlert {
  alertId: string;
  symbol: Symbol;
  type: AlertType;
  tier: Tier;
  episodeStart: string;
  ts: string;
  vol15m: number;
  baselineMean: number | null;
  baselineStd: number | null;
  z: number | null;
  reason: string;
}

export interface DetectorOutput {
  row: DetectedRow;
  alerts: DetectedAlert[];
}
