// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CaseFilePage from '../src/pages/CaseFilePage';
import { OperatorProvider } from '../src/lib/operator';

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
      agent: 'anomaly_investigator' as const,
      summary: 'The break is consistent with the baseline.',
      confidence: 0.8,
      evidence: [],
      toolCalls: [],
    },
  ],
  analogues: [
    {
      episodeId: 'ep-1',
      symbol: 'BTCUSDT' as const,
      start: '2020-03-12T12:00:00.000Z',
      distance: 0.2,
      forwardReturns: { h1: 0.01, h4: null, h24: -0.02 },
    },
  ],
  sources: [],
  recommendedActions: ['Continue monitoring BTCUSDT volatility.'],
  thresholdProposal: null,
  route: {
    mandatory: ['anomaly_investigator' as const, 'risk_assessor' as const, 'reporter' as const],
    selected: ['anomaly_investigator' as const, 'risk_assessor' as const, 'reporter' as const],
    llmAdditions: [],
    shortCircuited: false,
    rechecks: 0,
  },
  trace: [
    {
      node: 'anomaly_investigator' as const,
      startedAt: '2026-10-01T00:00:00.000Z',
      durationMs: 40,
      status: 'completed' as const,
      toolCalls: 2,
      tokens: 120,
      costUsd: 0.002,
    },
  ],
  groundedness: { score: 1, checkedNumbers: 3, ungroundedNumbers: [] },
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CaseFilePage', () => {
  it('renders the verdict, the findings and the forward outcomes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/investigations/inv-1/events')) {
          return jsonResponse({ investigationId: 'inv-1', events: [] });
        }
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
        return jsonResponse({});
      }),
    );

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <OperatorProvider>
          <MemoryRouter initialEntries={['/investigations/inv-1']}>
            <Routes>
              <Route path="/investigations/:id" element={<CaseFilePage />} />
            </Routes>
          </MemoryRouter>
        </OperatorProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText('BTCUSDT High volatility')).toBeTruthy());

    expect(screen.getByText('Two specialists reviewed the move.')).toBeTruthy();
    expect(screen.getByText('The break is consistent with the baseline.')).toBeTruthy();
    expect(screen.getByText('Continue monitoring BTCUSDT volatility.')).toBeTruthy();
    // A forward outcome that was not known at alert time must not show a number.
    expect(screen.getByText('not yet known at alert time')).toBeTruthy();
  });

  it('shows the live timeline while the investigation is still running', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/investigations/inv-2/events')) {
          return jsonResponse({
            investigationId: 'inv-2',
            events: [
              {
                investigationId: 'inv-2',
                alertId: 'BTCUSDT-2',
                symbol: 'BTCUSDT',
                seq: 0,
                eventId: 11,
                type: 'plan_created',
                stage: 'planned',
                node: 'supervisor',
                summary: 'The plan was written: Anomaly investigator, Risk assessor, Reporter.',
                payload: {},
                degraded: false,
                ts: '2026-10-01T00:00:00.000Z',
              },
              {
                investigationId: 'inv-2',
                alertId: 'BTCUSDT-2',
                symbol: 'BTCUSDT',
                seq: 1,
                eventId: 12,
                type: 'node_finished',
                stage: 'specialist_completed',
                node: 'anomaly_investigator',
                summary: 'Anomaly investigator finished (degraded).',
                payload: {},
                degraded: true,
                ts: '2026-10-01T00:00:05.000Z',
              },
            ],
          });
        }
        if (url.includes('/api/investigations/inv-2')) {
          return new Response(JSON.stringify({ error: 'not_found' }), {
            status: 404,
            headers: { 'content-type': 'application/json' },
          });
        }
        return jsonResponse({});
      }),
    );

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <OperatorProvider>
          <MemoryRouter initialEntries={['/investigations/inv-2']}>
            <Routes>
              <Route path="/investigations/:id" element={<CaseFilePage />} />
            </Routes>
          </MemoryRouter>
        </OperatorProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText('This investigation is running')).toBeTruthy());

    expect(
      screen.getByText('The plan was written: Anomaly investigator, Risk assessor, Reporter.'),
    ).toBeTruthy();
    expect(screen.getByText('Anomaly investigator finished (degraded).')).toBeTruthy();
    // A degraded step must say so in words, not only in colour.
    expect(screen.getByText('degraded')).toBeTruthy();
  });
});
