import { describe, expect, it } from 'vitest';
import type { InvestigationReport, Source, ThresholdProposal } from '@volsentry/schemas';
import {
  PostgresInvestigationStore,
  claimInvestigationRequest,
  finishInvestigationRequest,
  readAlertSignal,
  type Queryable,
} from '../src/index.js';

interface Call {
  text: string;
  values?: readonly unknown[];
}

function scripted(rows: unknown[] = []): { db: Queryable; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    db: {
      async query<T>(text: string, values?: readonly unknown[]) {
        calls.push({ text, values });
        return { rows: rows as T[] };
      },
    },
  };
}

const report: InvestigationReport = {
  schemaVersion: '1.0',
  investigationId: 'inv-1',
  alertId: 'BTCUSDT-1',
  symbol: 'BTCUSDT',
  trigger: 'alert',
  createdAt: '2026-12-09T00:00:00.000Z',
  headline: 'BTCUSDT High volatility',
  risk: {
    level: 'High',
    score: 80,
    deterministic: 80,
    adjustment: 0,
    justification: 'Deterministic score.',
  },
  executiveSummary: 'Two specialists reviewed the move.',
  findings: [],
  analogues: [],
  sources: [],
  recommendedActions: [],
  thresholdProposal: null,
  route: {
    mandatory: ['anomaly_investigator'],
    selected: ['anomaly_investigator'],
    llmAdditions: [],
    shortCircuited: false,
    rechecks: 0,
  },
  trace: [],
  groundedness: { score: 1, checkedNumbers: 0, ungroundedNumbers: [] },
  degradedFlags: [],
  usage: { tokens: 0, costUsd: 0 },
  durationMs: 10,
};

const proposal: ThresholdProposal = {
  id: 'p1',
  investigationId: 'inv-1',
  createdAt: '2026-12-09T00:00:00.000Z',
  baseConfigVersion: 'abc',
  proposed: { elevatedZ: 2.5, highZ: 4, exitZ: 1.5, cooldownMinutes: 30 },
  rationale: 'Reduce false positives',
  evidence: ['https://example.com/evidence'],
  status: 'pending',
  decidedAt: null,
  decidedBy: null,
};

describe('Postgres investigation store', () => {
  it('writes the report read model and the proposal with parameterised SQL', async () => {
    const { db, calls } = scripted();
    const store = new PostgresInvestigationStore(db);

    await store.save(report, 'live');
    await store.saveProposal(proposal);

    expect(calls[0]!.text).toContain('INSERT INTO investigations');
    expect(calls[0]!.text).toContain('ON CONFLICT (investigation_id) DO NOTHING');
    expect(calls[0]!.values).toContain('inv-1');
    expect(calls[0]!.values).toContain('live');
    expect(calls[1]!.text).toContain('INSERT INTO threshold_proposals');
    expect(calls[1]!.values).toContain('p1');
  });
});

describe('manual investigation persistence', () => {
  it('reads a stored alert and normalises its timestamps', async () => {
    const { db, calls } = scripted([
      {
        alert_id: 'BTCUSDT-1',
        type: 'open',
        symbol: 'BTCUSDT',
        tier: 'High',
        episode_start: '2026-12-08T23:45:00.000Z',
        ts: new Date('2026-12-09T00:00:00.000Z'),
        z: '6.5',
        source: 'replay' satisfies Source,
      },
    ]);

    const loaded = await readAlertSignal(db, 'BTCUSDT-1', 'open');

    expect(calls[0]!.text).toContain('FROM alerts');
    expect(calls[0]!.values).toEqual(['BTCUSDT-1', 'open']);
    expect(loaded).toEqual({
      alert: {
        alertId: 'BTCUSDT-1',
        alertType: 'open',
        symbol: 'BTCUSDT',
        tier: 'High',
        episodeStart: '2026-12-08T23:45:00.000Z',
        ts: '2026-12-09T00:00:00.000Z',
        z: 6.5,
      },
      source: 'replay',
    });
  });

  it('returns null when the alert no longer exists and keeps a missing z null', async () => {
    expect(await readAlertSignal(scripted().db, 'missing')).toBeNull();

    const { db } = scripted([
      {
        alert_id: 'BTCUSDT-1',
        type: 'close',
        symbol: 'BTCUSDT',
        tier: 'High',
        episode_start: '2026-12-08T23:45:00.000Z',
        ts: '2026-12-09T00:00:00.000Z',
        z: null,
        source: 'live',
      },
    ]);
    const loaded = await readAlertSignal(db, 'BTCUSDT-1');
    expect(loaded?.alert.z).toBeNull();
  });

  it('claims one queued request with SKIP LOCKED and returns it', async () => {
    const { db, calls } = scripted([
      {
        request_id: 'req-1',
        alert_id: 'BTCUSDT-1',
        alert_type: 'open',
        requested_by: 'tester',
        requested_at: '2026-12-09T00:00:00.000Z',
      },
    ]);

    const request = await claimInvestigationRequest(db);

    expect(calls[0]!.text).toContain('FOR UPDATE SKIP LOCKED');
    expect(calls[0]!.text).toContain("SET status = 'running'");
    expect(request).toEqual({
      requestId: 'req-1',
      alertId: 'BTCUSDT-1',
      alertType: 'open',
      requestedBy: 'tester',
      requestedAt: '2026-12-09T00:00:00.000Z',
    });
  });

  it('returns null when no request is queued', async () => {
    expect(await claimInvestigationRequest(scripted().db)).toBeNull();
  });

  it('finishes a request with a nullable error', async () => {
    const { db, calls } = scripted();
    await finishInvestigationRequest(db, 'req-1', 'failed', 'provider down');
    await finishInvestigationRequest(db, 'req-2', 'completed');

    expect(calls[0]!.values).toEqual(['req-1', 'failed', 'provider down']);
    expect(calls[1]!.values).toEqual(['req-2', 'completed', null]);
  });
});
