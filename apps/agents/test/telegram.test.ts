import { describe, expect, it, vi } from 'vitest';
import type { InvestigationReport } from '@volsentry/schemas';
import { createTelegramNotifier } from '../src/telegram.js';

const baseConfig = {
  enabled: true,
  endpoint: 'https://tg.example/',
  timeoutMs: 2500,
  botToken: 'bot-token',
  chatId: 'chat-id',
};

function report(level: InvestigationReport['risk']['level'] = 'High'): InvestigationReport {
  return {
    schemaVersion: '1.0',
    investigationId: 'inv-1',
    alertId: 'BTCUSDT-1',
    symbol: 'BTCUSDT',
    trigger: 'alert',
    createdAt: '2026-12-09T00:00:00.000Z',
    headline: 'BTCUSDT High volatility',
    risk: {
      level,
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
}

describe('telegram notifier', () => {
  it('posts High-risk reports to the configured endpoint', async () => {
    const fetchImpl = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response('ok', { status: 200 }),
    );
    const notifier = createTelegramNotifier({ config: baseConfig, fetch: fetchImpl });

    expect(notifier.enabled).toBe(true);
    await notifier.notify(report('High'));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://tg.example/botbot-token/sendMessage');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body.chat_id).toBe('chat-id');
    expect(String(body.text)).toContain('Investigation inv-1');
  });

  it('stays silent for lower-risk reports', async () => {
    const fetchImpl = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response('ok', { status: 200 }),
    );
    const notifier = createTelegramNotifier({ config: baseConfig, fetch: fetchImpl });
    await notifier.notify(report('Medium'));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('is disabled without secrets and never calls the network', async () => {
    const fetchImpl = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response('ok', { status: 200 }),
    );
    const notifier = createTelegramNotifier({
      config: { ...baseConfig, botToken: undefined },
      fetch: fetchImpl,
    });
    expect(notifier.enabled).toBe(false);
    await notifier.notify(report('High'));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('surfaces a delivery failure to the caller', async () => {
    const fetchImpl = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response('bad token', { status: 401 }),
    );
    const notifier = createTelegramNotifier({ config: baseConfig, fetch: fetchImpl });
    await expect(notifier.notify(report('Critical'))).rejects.toThrow(/401: bad token/);
  });
});
