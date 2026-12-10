import { describe, expect, it } from 'vitest';
import {
  alertEventSchema,
  dlqEnvelopeSchema,
  investigationReportSchema,
  klineSchema,
  riskAssessmentSchema,
  thresholdProposalSchema,
  tradeSchema,
  volatilityRowSchema,
} from '../src/index.js';

const ts = '2022-05-09T12:00:00.000Z';
const openTime = Date.parse(ts);

const validTrade = {
  symbol: 'BTCUSDT',
  tradeId: '12345',
  price: 30000,
  quantity: 0.01,
  quoteQuantity: 300,
  buyerIsMaker: false,
  eventTime: openTime,
  ingestTime: openTime + 100,
};

const validKline = {
  symbol: 'BTCUSDT',
  openTime,
  closeTime: openTime + 59_999,
  open: 30000,
  high: 30500,
  low: 29900,
  close: 30400,
  volume: 12.5,
  quoteVolume: 375000,
  trades: 420,
  isClosed: true,
  ingestTime: openTime + 60_000,
};

const validVolRow = {
  symbol: 'BTCUSDT',
  ts,
  openTime,
  close: 30400,
  vol5m: 0.0012,
  vol15m: 0.0014,
  vol1h: 0.0011,
  vol24h: null,
  ewma: 0.0013,
  parkinson: 0.0015,
  volumeRatio: 1.8,
  baselineMean: 0.0009,
  baselineStd: 0.0002,
  z: 2.5,
  percentile: 97.2,
  tier: 'Elevated',
  inEpisode: true,
  warmingUp: false,
  gapMinutes: 0,
  latencyMs: 120,
  configVersion: 'cfg-1',
  source: 'live',
};

const validAlert = {
  alertId: 'BTCUSDT_2022-05-09T12:00:00.000Z',
  symbol: 'BTCUSDT',
  type: 'open',
  tier: 'Elevated',
  episodeStart: ts,
  ts,
  vol15m: 0.0014,
  baselineMean: 0.0009,
  baselineStd: 0.0002,
  z: 2.5,
  reason: '15m volatility is 2.5 sigma above baseline',
  configVersion: 'cfg-1',
  detectorVersion: '1.0.0',
  source: 'live',
};

const validProposal = {
  id: 'prop-1',
  investigationId: 'inv-1',
  createdAt: ts,
  baseConfigVersion: 'cfg-1',
  proposed: { elevatedZ: 3.2, highZ: 5.2, exitZ: 1.4, cooldownMinutes: 30 },
  rationale: 'Reduce false alerts during quiet regimes.',
  evidence: ['3 false alerts in the last 7 days'],
  status: 'pending',
  decidedAt: null,
  decidedBy: null,
};

const validReport = {
  schemaVersion: '1.0',
  investigationId: 'inv-1',
  alertId: 'alert-1',
  symbol: 'BTCUSDT',
  trigger: 'alert',
  createdAt: ts,
  headline: 'BTC volatility is elevated but broad-based',
  risk: {
    level: 'Medium',
    score: 65,
    deterministic: 60,
    adjustment: 5,
    justification: 'Cross-asset correlation raises contagion risk.',
  },
  executiveSummary: 'Realized volatility is elevated with confirming volume.',
  findings: [],
  analogues: [],
  sources: [],
  recommendedActions: ['Continue monitoring the next 60 minutes.'],
  thresholdProposal: null,
  route: {
    mandatory: ['anomaly_investigator', 'risk_assessor', 'reporter'],
    selected: ['anomaly_investigator', 'market_analyst', 'risk_assessor', 'reporter'],
    llmAdditions: ['market_analyst'],
    shortCircuited: false,
    rechecks: 0,
  },
  trace: [],
  groundedness: { score: 1, checkedNumbers: 0, ungroundedNumbers: [] },
  degradedFlags: [],
  usage: { tokens: 0, costUsd: 0 },
  durationMs: 1000,
};

describe('market schemas', () => {
  it('accepts a valid trade', () => {
    expect(tradeSchema.safeParse(validTrade).success).toBe(true);
  });

  it('rejects invalid trades', () => {
    expect(tradeSchema.safeParse({ ...validTrade, price: -1 }).success).toBe(false);
    expect(tradeSchema.safeParse({ ...validTrade, symbol: 'DOGEUSDT' }).success).toBe(false);
    expect(tradeSchema.safeParse({ ...validTrade, extra: true }).success).toBe(false);
  });

  it('accepts a valid kline and rejects inconsistent OHLC', () => {
    expect(klineSchema.safeParse(validKline).success).toBe(true);
    expect(klineSchema.safeParse({ ...validKline, high: 29000 }).success).toBe(false);
    expect(klineSchema.safeParse({ ...validKline, closeTime: openTime }).success).toBe(false);
  });
});

describe('volatility schema', () => {
  it('accepts populated and null volatility fields', () => {
    expect(volatilityRowSchema.safeParse(validVolRow).success).toBe(true);
    expect(volatilityRowSchema.safeParse({ ...validVolRow, vol24h: null }).success).toBe(true);
    expect(volatilityRowSchema.safeParse({ ...validVolRow, volumeRatio: null }).success).toBe(true);
  });

  it('rejects invalid percentile and tier', () => {
    expect(volatilityRowSchema.safeParse({ ...validVolRow, percentile: 101 }).success).toBe(false);
    expect(volatilityRowSchema.safeParse({ ...validVolRow, tier: 'Extreme' }).success).toBe(false);
  });

  it('accepts archive rows and rejects an unknown source', () => {
    expect(volatilityRowSchema.safeParse({ ...validVolRow, source: 'archive' }).success).toBe(true);
    expect(alertEventSchema.safeParse({ ...validAlert, source: 'archive' }).success).toBe(true);
    expect(volatilityRowSchema.safeParse({ ...validVolRow, source: 'unknown' }).success).toBe(
      false,
    );
  });
});

describe('alert schema', () => {
  it('accepts an open alert', () => {
    expect(alertEventSchema.safeParse(validAlert).success).toBe(true);
  });

  it('rejects a Normal open alert', () => {
    expect(alertEventSchema.safeParse({ ...validAlert, tier: 'Normal' }).success).toBe(false);
  });

  it('requires escalations to be High', () => {
    expect(alertEventSchema.safeParse({ ...validAlert, type: 'escalate' }).success).toBe(false);
    expect(
      alertEventSchema.safeParse({ ...validAlert, type: 'escalate', tier: 'High' }).success,
    ).toBe(true);
  });

  it('rejects an alert before its episode start', () => {
    expect(
      alertEventSchema.safeParse({ ...validAlert, ts: '2022-05-09T11:00:00.000Z' }).success,
    ).toBe(false);
  });
});

describe('threshold proposal schema', () => {
  it('accepts a pending proposal', () => {
    expect(thresholdProposalSchema.safeParse(validProposal).success).toBe(true);
  });

  it('requires resolution metadata when decided', () => {
    expect(
      thresholdProposalSchema.safeParse({ ...validProposal, status: 'approved' }).success,
    ).toBe(false);
  });

  it('rejects inconsistent thresholds', () => {
    expect(
      thresholdProposalSchema.safeParse({
        ...validProposal,
        proposed: { ...validProposal.proposed, highZ: 3 },
      }).success,
    ).toBe(false);
  });
});

describe('investigation report schema', () => {
  it('accepts a valid report', () => {
    expect(investigationReportSchema.safeParse(validReport).success).toBe(true);
  });

  it('rejects a report missing mandatory route steps', () => {
    const route = {
      ...validReport.route,
      mandatory: ['anomaly_investigator'],
    };
    expect(investigationReportSchema.safeParse({ ...validReport, route }).success).toBe(false);
  });

  it('rejects more than one re-check', () => {
    const route = { ...validReport.route, rechecks: 2 };
    expect(investigationReportSchema.safeParse({ ...validReport, route }).success).toBe(false);
  });

  it('rejects unknown fields', () => {
    expect(investigationReportSchema.safeParse({ ...validReport, unexpected: true }).success).toBe(
      false,
    );
  });
});

describe('risk assessment schema', () => {
  it('accepts a clamped score', () => {
    expect(riskAssessmentSchema.safeParse(validReport.risk).success).toBe(true);
  });

  it('rejects a score inconsistent with the deterministic value and adjustment', () => {
    expect(riskAssessmentSchema.safeParse({ ...validReport.risk, score: 90 }).success).toBe(false);
  });

  it('rejects adjustments beyond the allowed range', () => {
    expect(
      riskAssessmentSchema.safeParse({
        ...validReport.risk,
        adjustment: 16,
        score: 76,
      }).success,
    ).toBe(false);
  });
});

describe('dlq schema', () => {
  it('accepts a valid dead letter', () => {
    expect(
      dlqEnvelopeSchema.safeParse({
        topic: 'crypto-klines-1m',
        partition: 0,
        offset: '42',
        error: 'schema validation failed',
        schemaVersion: '1.0',
        failedAt: ts,
        payload: '{"bad":true}',
      }).success,
    ).toBe(true);
  });

  it('rejects a negative partition', () => {
    expect(
      dlqEnvelopeSchema.safeParse({
        topic: 'crypto-klines-1m',
        partition: -1,
        offset: '42',
        error: 'bad',
        schemaVersion: '1.0',
        failedAt: ts,
        payload: '{}',
      }).success,
    ).toBe(false);
  });
});
