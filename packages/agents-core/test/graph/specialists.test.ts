import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import type { AgentCompletion, AgentRequest } from '../../src/provider.js';
import {
  createAgentSpecialistRunner,
  type SpecialistModelRunner,
} from '../../src/graph/specialists.js';
import type { AlertSignal } from '../../src/graph/types.js';
import { scriptedDb, toolContext } from '../helpers/tool-context.js';

const alert: AlertSignal = {
  alertId: 'BTCUSDT-open-1',
  alertType: 'open',
  symbol: 'BTCUSDT',
  tier: 'High',
  ts: '2022-11-09T12:00:00.000Z',
  episodeStart: '2022-11-09T11:45:00.000Z',
  z: 6,
};

const context = toolContext(scriptedDb([]));
const toolContextWithoutAlert = {
  db: context.db,
  config: context.config,
  ...(context.fetch === undefined ? {} : { fetch: context.fetch }),
};

function fakeRunner(answer: unknown): SpecialistModelRunner {
  return {
    async run<T>(_request: AgentRequest<T> & { schema: ZodType<T> }) {
      return {
        output: answer as T,
        text: JSON.stringify(answer),
        provider: 'gemini',
        model: 'configured-model',
        usage: { inputTokens: 20, outputTokens: 8, costUsd: 0.0002 },
        latencyMs: 5,
        toolCalls: [],
        toolResults: [],
        steps: [
          {
            toolCalls: [
              {
                toolCallId: 'call-1',
                toolName: 'get_vol_stats',
                input: { symbol: 'BTCUSDT' },
                output: { z: 6 },
              },
            ],
            usage: { inputTokens: 20, outputTokens: 8 },
          },
        ],
        attempts: 1,
      } satisfies AgentCompletion<T>;
    },
  };
}

describe('model-backed specialist', () => {
  it('turns a structured answer into a finding and keeps the model steps', async () => {
    const specialist = createAgentSpecialistRunner({
      runner: fakeRunner({
        summary: 'Volatility is twice the baseline and peers are quiet.',
        confidence: 0.82,
        signal: 'significant',
        evidence: [{ tool: 'get_vol_stats', claim: 'z is 6' }],
      }),
      toolContext: toolContextWithoutAlert,
      source: 'replay',
    });

    const outcome = await specialist({
      agent: 'anomaly_investigator',
      alert,
      signals: { volumeRatio: 2, elevatedPeers: 0, newsConfigured: true },
      findings: [],
    });

    expect(outcome.finding).toMatchObject({
      agent: 'anomaly_investigator',
      confidence: 0.82,
      summary: 'Volatility is twice the baseline and peers are quiet.',
    });
    expect(outcome.signal).toBe('significant');
    expect(outcome.steps?.[0]?.toolCalls[0]).toMatchObject({
      toolCallId: 'call-1',
      toolName: 'get_vol_stats',
      output: { z: 6 },
    });
    expect(outcome.usage).toEqual({ inputTokens: 20, outputTokens: 8, costUsd: 0.0002 });
    expect(outcome.provider).toBe('gemini');
  });

  it('maps a model handoff request to a depth-1 peer delegation', async () => {
    const specialist = createAgentSpecialistRunner({
      runner: fakeRunner({
        summary: 'The move needs a price view.',
        confidence: 0.7,
        signal: 'neutral',
        evidence: [],
        handoffs: [{ toAgent: 'market_analyst', reason: 'check volume' }],
      }),
      toolContext: toolContextWithoutAlert,
      source: 'replay',
    });

    const outcome = await specialist({
      agent: 'anomaly_investigator',
      alert,
      signals: { volumeRatio: 1, elevatedPeers: 0, newsConfigured: false },
      findings: [],
    });

    expect(outcome.handoffs).toEqual([
      { toAgent: 'market_analyst', reason: 'check volume', depth: 1 },
    ]);
  });
});
