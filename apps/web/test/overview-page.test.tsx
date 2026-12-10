// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OverviewPage from '../src/pages/OverviewPage';
import { OperatorProvider } from '../src/lib/operator';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const config = {
  app: {
    name: 'volatility-sentinel',
    env: 'development',
    version: '0.1.0',
    commit: 'abc123',
    repositoryUrl: 'https://github.com/example/repo',
  },
  symbols: ['BTCUSDT'],
  replay: false,
  configVersion: 'cfg-1',
  detector: { baselinePoints: 96 },
  llm: { mode: 'live', model: 'gemini-test' },
  news: { provider: 'tavily' },
  features: { replay: false, evaluation: false },
  risk: {
    weights: { z: 0.5, volume: 0.2, peers: 0.2, analogue: 0.1 },
    bands: { medium: 40, high: 70, critical: 85 },
  },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('OverviewPage', () => {
  it('explains the system in three steps and points at the latest investigation', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/config')) return jsonResponse(config);
        if (url.includes('/healthz')) {
          return jsonResponse({
            status: 'ok',
            replay: false,
            database: 'ok',
            kafka: 'ok',
            sseClients: 0,
          });
        }
        if (url.includes('/api/pipeline')) {
          return jsonResponse({
            generatedAt: '2026-10-01T00:00:00.000Z',
            database: { status: 'ok', latencyMs: 1 },
            broker: { status: 'ok', brokers: ['localhost:9092'], error: null },
            groups: [],
            topics: [],
            services: [],
            freshness: [],
          });
        }
        if (url.includes('/api/live')) {
          return jsonResponse({
            serverTime: '2026-10-01T00:00:00.000Z',
            symbols: ['BTCUSDT'],
            latest: [
              {
                symbol: 'BTCUSDT',
                ts: '2026-10-01T00:00:00.000Z',
                close: 100,
                vol5m: 0.001,
                vol15m: 0.002,
                vol1h: 0.003,
                vol24h: 0.004,
                ewma: 0.002,
                parkinson: 0.002,
                volumeRatio: 1,
                baselineMean: 0.002,
                baselineStd: 0.001,
                z: 1,
                percentile: 60,
                tier: 'Normal',
                inEpisode: false,
                warmingUp: false,
                gapMinutes: 0,
                source: 'live',
              },
            ],
            alerts: [],
          });
        }
        if (url.includes('/api/investigations/inv-1')) {
          return jsonResponse({
            source: 'live',
            insertedAt: '2026-10-01T00:00:01.000Z',
            report: {
              schemaVersion: '1.0',
              investigationId: 'inv-1',
              alertId: 'BTCUSDT-1',
              symbol: 'BTCUSDT',
              trigger: 'alert',
              createdAt: '2026-10-01T00:00:00.000Z',
              headline: 'BTCUSDT High volatility',
              risk: {
                level: 'High',
                score: 80,
                deterministic: 80,
                adjustment: 0,
                justification: 'Rules only.',
              },
              executiveSummary: 'The move was unusual and two specialists looked at it.',
              findings: [],
              analogues: [],
              sources: [],
              recommendedActions: [],
              thresholdProposal: null,
              route: {
                mandatory: ['anomaly_investigator', 'risk_assessor', 'reporter'],
                selected: ['anomaly_investigator', 'risk_assessor', 'reporter'],
                llmAdditions: [],
                shortCircuited: false,
                rechecks: 0,
              },
              trace: [],
              groundedness: { score: 1, checkedNumbers: 2, ungroundedNumbers: [] },
              degradedFlags: [],
              usage: { tokens: 10, costUsd: 0.001 },
              durationMs: 100,
            },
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
            limit: 100,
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
                source: 'live',
                agentCount: 2,
                degraded: false,
              },
            ],
          });
        }
        return jsonResponse({});
      }),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <OperatorProvider>
          <MemoryRouter>
            <OverviewPage />
          </MemoryRouter>
        </OperatorProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('Latest investigation')).toBeTruthy();
    expect(screen.getByText('Detect')).toBeTruthy();
    expect(screen.getByText('Investigate')).toBeTruthy();
    expect(screen.getByText('Verify')).toBeTruthy();

    await waitFor(() => expect(screen.getByText('BTCUSDT High volatility')).toBeTruthy());
    await waitFor(() =>
      expect(screen.getAllByText('AI: live (gemini-test)').length).toBeGreaterThan(0),
    );
  });
});
