import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { AllProvidersFailedError } from '../../src/errors.js';
import type { AgentCompletion, AgentRequest } from '../../src/provider.js';
import {
  createAgentReporterRunner,
  createAgentRiskAssessorRunner,
  createAgentSpecialistRunner,
  createAgentSupervisorRunner,
  type SpecialistModelRunner,
} from '../../src/graph/specialists.js';
import type { AlertSignal, RouteDecision } from '../../src/graph/types.js';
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

function fakeRunner(
  answer: unknown,
  capture?: (flags: { hasTools: boolean }) => void,
): SpecialistModelRunner {
  return {
    async run<T>(_request: AgentRequest<T> & { schema: ZodType<T> }) {
      capture?.({ hasTools: _request.tools !== undefined });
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

  it('retries without tools when the tool loop ends without an answer', async () => {
    const toolAvailability: boolean[] = [];
    const runner: SpecialistModelRunner = {
      async run<T>(request: AgentRequest<T> & { schema: ZodType<T> }) {
        toolAvailability.push(request.tools !== undefined);
        if (request.tools !== undefined) {
          throw new AllProvidersFailedError([
            { provider: 'gemini', model: 'configured-model', error: 'No output generated.' },
            { provider: 'openrouter', model: 'configured-model', error: 'No credits available.' },
          ]);
        }
        const answer = {
          summary: 'The move is within the baseline range.',
          confidence: 0.6,
          signal: 'not_significant',
          evidence: [],
        };
        return {
          output: answer as T,
          text: JSON.stringify(answer),
          provider: 'gemini',
          model: 'configured-model',
          usage: { inputTokens: 10, outputTokens: 6, costUsd: 0.0001 },
          latencyMs: 5,
          toolCalls: [],
          toolResults: [],
          steps: [],
          attempts: 1,
        } satisfies AgentCompletion<T>;
      },
    };
    const specialist = createAgentSpecialistRunner({
      runner,
      toolContext: toolContextWithoutAlert,
      source: 'live',
    });

    const outcome = await specialist({
      agent: 'anomaly_investigator',
      alert,
      signals: { volumeRatio: 2, elevatedPeers: 0, newsConfigured: true },
      findings: [],
    });

    expect(toolAvailability).toEqual([true, false]);
    expect(outcome.signal).toBe('not_significant');
    expect(outcome.finding.summary).toBe('The move is within the baseline range.');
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

describe('model-backed supervisor, risk assessor and reporter', () => {
  const signals = { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true };
  const policyRoute: RouteDecision = {
    route: {
      mandatory: ['anomaly_investigator', 'risk_assessor', 'reporter'],
      selected: ['anomaly_investigator', 'historical_analogue', 'risk_assessor', 'reporter'],
      llmAdditions: [],
      shortCircuited: false,
      rechecks: 0,
    },
    specialists: ['anomaly_investigator', 'historical_analogue', 'risk_assessor', 'reporter'],
    rationale: 'alert tier Elevated; historical analogues are always available',
  };

  it('supervisor returns only addable specialists and keeps its steps', async () => {
    const supervisor = createAgentSupervisorRunner({
      runner: fakeRunner({
        rationale: 'The market view is missing.',
        addSpecialists: ['market_analyst', 'risk_assessor'],
      }),
      toolContext: toolContextWithoutAlert,
      source: 'replay',
    });

    const outcome = await supervisor({
      alert,
      signals,
      policyRoute: { ...policyRoute, route: { ...policyRoute.route } },
    });

    expect(outcome.additions).toEqual(['market_analyst']);
    expect(outcome.rationale).toBe('The market view is missing.');
    expect(outcome.steps?.[0]?.toolCalls[0]?.toolName).toBe('get_vol_stats');
    expect(outcome.usage).toEqual({ inputTokens: 20, outputTokens: 8, costUsd: 0.0002 });
  });

  it('supervisor retries without tools when the tool loop ends without an answer', async () => {
    const toolAvailability: boolean[] = [];
    const runner: SpecialistModelRunner = {
      async run<T>(request: AgentRequest<T> & { schema: ZodType<T> }) {
        toolAvailability.push(request.tools !== undefined);
        if (request.tools !== undefined) {
          throw new AllProvidersFailedError([
            { provider: 'gemini', model: 'configured-model', error: 'No output generated.' },
            { provider: 'openrouter', model: 'configured-model', error: 'No credits available.' },
          ]);
        }
        const answer = {
          rationale: 'The policy route already covers the evidence.',
          addSpecialists: [],
        };
        return {
          output: answer as T,
          text: JSON.stringify(answer),
          provider: 'openrouter',
          model: 'configured-model',
          usage: { inputTokens: 20, outputTokens: 8, costUsd: 0.0002 },
          latencyMs: 5,
          toolCalls: [],
          toolResults: [],
          steps: [],
          attempts: 1,
        } satisfies AgentCompletion<T>;
      },
    };
    const supervisor = createAgentSupervisorRunner({
      runner,
      toolContext: toolContextWithoutAlert,
      source: 'live',
    });

    const outcome = await supervisor({
      alert,
      signals,
      policyRoute: { ...policyRoute, route: { ...policyRoute.route } },
    });

    expect(toolAvailability).toEqual([true, false]);
    expect(outcome.status).toBe('completed');
    expect(outcome.additions).toEqual([]);
  });

  it('risk assessor returns a bounded adjustment with justification', async () => {
    const assessor = createAgentRiskAssessorRunner({
      runner: fakeRunner({
        summary: 'Severity is slightly above the deterministic floor.',
        confidence: 0.7,
        adjustment: 6,
        justification: 'Peer correlation raises the systemic component.',
        evidence: [{ tool: 'get_threshold_config', claim: 'active config' }],
      }),
      toolContext: toolContextWithoutAlert,
      source: 'replay',
    });

    const outcome = await assessor({
      alert,
      signals,
      findings: [],
      deterministic: {
        score: 60,
        level: 'Medium',
        components: { z: 30, volume: 10, peers: 10, analogue: 10 },
        contributions: { z: 27, volume: 5, peers: 2, analogue: 1 },
        weights: { z: 0.45, volume: 0.25, peers: 0.2, analogue: 0.1 },
        bands: { medium: 40, high: 65, critical: 85 },
      },
    });

    expect(outcome.adjustment).toBe(6);
    expect(outcome.justification).toBe('Peer correlation raises the systemic component.');
    expect(outcome.provider).toBe('gemini');
  });

  it('reporter runs with no tools bound', async () => {
    let hasTools = true;
    const reporter = createAgentReporterRunner({
      runner: fakeRunner(
        { headline: 'BTCUSDT volatility review', executiveSummary: 'Risk is Medium.' },
        (flags) => {
          hasTools = flags.hasTools;
        },
      ),
      toolContext: toolContextWithoutAlert,
      source: 'replay',
    });

    const outcome = await reporter({
      alert,
      signals,
      findings: [],
      risk: {
        level: 'Medium',
        score: 55,
        deterministic: 55,
        adjustment: 0,
        justification: 'Deterministic score.',
      },
      analogues: [],
      sources: [],
      deterministic: { headline: 'draft', executiveSummary: 'draft' },
    });

    expect(hasTools).toBe(false);
    expect(outcome.headline).toBe('BTCUSDT volatility review');
    expect(outcome.executions).toEqual([]);
  });
});
