// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsPage } from '../src/pages/AgentsPage';

const report = {
  schemaVersion: '1.0' as const,
  investigationId: 'inv-1',
  alertId: 'BTCUSDT-1',
  symbol: 'BTCUSDT' as const,
  trigger: 'alert' as const,
  createdAt: '2026-10-01T00:00:00.000Z',
  headline: 'BTCUSDT High volatility',
  risk: {
    level: 'High' as const,
    score: 80,
    deterministic: 80,
    adjustment: 0,
    justification: 'Deterministic score from detector evidence.',
  },
  executiveSummary: 'Two specialists reviewed the move.',
  findings: [
    {
      agent: 'anomaly_investigator',
      summary: 'The break is consistent with the baseline.',
      confidence: 0.8,
      evidence: [],
      toolCalls: [],
    },
  ],
  analogues: [
    {
      episodeId: 'ep-1',
      start: '2020-03-12T12:00:00.000Z',
      distance: 0.2,
      forwardReturns: { h1: 0.01, h4: null, h24: -0.02 },
    },
  ],
  sources: [],
  recommendedActions: ['Continue monitoring BTCUSDT volatility.'],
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
  usage: { tokens: 120, costUsd: 0.002 },
  durationMs: 40,
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** jsdom has no EventSource; the page only needs the object to exist. */
class StubEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, listener: EventListener): void {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.listeners.clear();
  }
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AgentsPage', () => {
  it('renders the stored findings, analogues and recommended actions', async () => {
    vi.stubGlobal('EventSource', StubEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/investigations/inv-1')) {
          return jsonResponse({
            source: 'live',
            insertedAt: '2026-10-01T00:00:01.000Z',
            report,
            plan: null,
            plans: [],
            traces: [],
            handoffs: [],
            proposal: null,
          });
        }
        if (url.includes('/api/investigations')) {
          return jsonResponse({
            total: 1,
            limit: 50,
            offset: 0,
            rows: [
              {
                investigationId: 'inv-1',
                alertId: 'BTCUSDT-1',
                symbol: 'BTCUSDT',
                createdAt: '2026-10-01T00:00:00.000Z',
                riskLevel: 'High',
                riskScore: 80,
                headline: 'BTCUSDT High volatility',
              },
            ],
          });
        }
        if (url.includes('/api/thresholds')) {
          return jsonResponse({
            configVersion: 'abc',
            detector: {
              elevatedZ: 2,
              highZ: 3.5,
              exitZ: 1.5,
              cooldownMinutes: 30,
              baselineWindowMinutes: 1440,
              baselineGridMinutes: 15,
              baselinePoints: 96,
              minBaselinePoints: 48,
              ewmaLambda: 0.94,
            },
            proposals: [],
          });
        }
        return jsonResponse({});
      }),
    );

    render(<AgentsPage />);

    await waitFor(() => expect(screen.getByText('BTCUSDT High volatility')).toBeTruthy());

    const reportButton = screen.getByText('BTCUSDT High volatility').closest('button');
    expect(reportButton).not.toBeNull();
    reportButton?.click();

    await waitFor(() =>
      expect(screen.getByText('The break is consistent with the baseline.')).toBeTruthy(),
    );
    expect(screen.getByText('ep-1')).toBeTruthy();
    expect(screen.getByText('Continue monitoring BTCUSDT volatility.')).toBeTruthy();
  });
});
