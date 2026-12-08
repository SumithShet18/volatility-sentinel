import { END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import {
  handoffSchema,
  riskAssessmentSchema,
  type AgentId,
  type AgentPlan,
  type Finding,
  type Handoff,
  type RiskAssessment,
} from '@volsentry/schemas';
import { buildAgentTrace, type TokenTotals } from '../traces.js';
import { scoreRisk } from '../tools/risk.js';
import { AGENT_ORDER, buildPlan, selectRoute, shortCircuitRoute } from './routing.js';
import { InvestigationState, type InvestigationStateType, type ReportDraft } from './state.js';
import type {
  AlertSignal,
  HandoffRequest,
  InvestigationGraphDeps,
  RoutingSignals,
  SpecialistOutcome,
} from './types.js';

type State = InvestigationStateType;
type Update = Partial<State>;

export interface InvestigationInput {
  alert: AlertSignal;
  signals: RoutingSignals;
  trigger: 'alert' | 'manual';
}

const SPECIALISTS: AgentId[] = [
  'anomaly_investigator',
  'market_analyst',
  'historical_analogue',
  'news_intelligence',
];

function latestFinding(findings: readonly Finding[], agent: AgentId): Finding | undefined {
  return findings.filter((finding) => finding.agent === agent).at(-1);
}

function isSpecialist(agent: AgentId): boolean {
  return SPECIALISTS.includes(agent);
}

/**
 * Builds the LangGraph investigation graph. Every dependency is injected so
 * tests can supply deterministic specialists and in-memory stores, while the
 * agents service supplies model-backed specialists and Postgres stores.
 */
export function buildInvestigationGraph(
  deps: InvestigationGraphDeps,
  checkpointer?: BaseCheckpointSaver,
) {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const shortCircuitConfidence = deps.shortCircuitConfidence ?? 0.75;
  const conflictConfidence = deps.conflictConfidence ?? 0.6;

  async function runSpecialist(
    state: State,
    agent: AgentId,
    reason?: string,
  ): Promise<{ outcome: SpecialistOutcome; update: Update }> {
    const started = now().getTime();
    const outcome = await deps.specialist({
      agent,
      alert: state.alert,
      signals: state.signals,
      findings: state.findings,
      ...(reason === undefined ? {} : { reason }),
    });
    const durationMs = Math.max(0, now().getTime() - started);
    const status =
      outcome.status ?? (outcome.error ? 'failed' : outcome.degraded ? 'degraded' : 'completed');

    const usage: TokenTotals | undefined = outcome.usage;
    const trace = buildAgentTrace({
      traceId: newId(),
      investigationId: state.alert.alertId,
      agent,
      node: agent,
      startedAt: new Date(started).toISOString(),
      durationMs,
      status,
      steps: outcome.steps ?? [],
      executions: outcome.executions ?? [],
      ...(usage === undefined ? {} : { usage }),
      ...(outcome.provider === undefined ? {} : { provider: outcome.provider }),
      ...(outcome.model === undefined ? {} : { model: outcome.model }),
      degraded: outcome.degraded ?? false,
      ...(outcome.error === undefined ? {} : { error: outcome.error }),
    });
    await deps.traces.save(trace);

    const update: Update = {
      findings: [outcome.finding],
      executed: [agent],
      ...(outcome.signal === undefined ? {} : { specialistSignals: { [agent]: outcome.signal } }),
      ...(outcome.degraded ? { degradedFlags: [`${agent}_degraded`] } : {}),
    };

    const handoff = processHandoffs(state, agent, outcome.handoffs ?? []);
    if (handoff.rejected.length > 0) {
      for (const rejected of handoff.rejected) {
        await deps.handoffs.save(rejected.handoff);
      }
      update.handoffs = handoff.rejected.map((entry) => entry.handoff);
      update.degradedFlags = [
        ...(update.degradedFlags ?? []),
        ...handoff.rejected.map((entry) => entry.flag),
      ];
    }
    if (handoff.accepted) {
      update.pendingHandoff = handoff.accepted.request;
      if (state.route) {
        update.route = {
          ...state.route,
          llmAdditions: Array.from(
            new Set([...state.route.llmAdditions, handoff.accepted.request.toAgent]),
          ),
          selected: Array.from(
            new Set([...state.route.selected, handoff.accepted.request.toAgent]),
          ),
        };
      }
    }

    return { outcome, update };
  }

  function handoffRecord(
    state: State,
    fromAgent: AgentId,
    toAgent: AgentId,
    depth: number,
    reason: string,
    status: Handoff['status'],
  ): Handoff {
    return handoffSchema.parse({
      handoffId: newId(),
      investigationId: state.alert.alertId,
      fromAgent,
      toAgent,
      reason,
      depth,
      status,
      createdAt: now().toISOString(),
    });
  }

  /**
   * A model-requested handoff. Depth above two is refused but still recorded,
   * and a specialist that is already in the route is never run twice.
   */
  function processHandoffs(
    state: State,
    fromAgent: AgentId,
    requests: readonly HandoffRequest[],
  ): {
    accepted: { request: HandoffRequest } | undefined;
    rejected: Array<{ handoff: Handoff; flag: string }>;
  } {
    const rejected: Array<{ handoff: Handoff; flag: string }> = [];
    let accepted: { request: HandoffRequest } | undefined;

    for (const request of requests) {
      let refusal: string | undefined;
      if (!Number.isInteger(request.depth) || request.depth < 1) {
        refusal = 'depth must be a positive integer';
      } else if (request.depth > 2) {
        refusal = `requested depth ${request.depth} exceeds the maximum of 2`;
      } else if (request.toAgent === fromAgent) {
        refusal = 'an agent cannot hand off to itself';
      } else if (state.route?.selected.includes(request.toAgent)) {
        refusal = `${request.toAgent} is already part of the selected route`;
      } else if (accepted !== undefined || state.pendingHandoff !== null) {
        refusal = 'only one handoff can be pending at a time';
      }

      if (refusal !== undefined) {
        const handoff = handoffRecord(
          state,
          fromAgent,
          request.toAgent,
          request.depth,
          `${request.reason} (refused: ${refusal})`,
          'rejected',
        );
        rejected.push({ handoff, flag: `handoff_rejected:${request.toAgent}` });
      } else {
        accepted = { request };
      }
    }

    return { accepted, rejected };
  }

  const supervisor = async (state: State): Promise<Update> => {
    const decision = selectRoute(state.alert.tier, state.signals, deps.routing);
    const plan = buildPlan({
      alert: state.alert,
      route: decision.route,
      specialists: decision.specialists,
      rationale: decision.rationale,
      policyVersion: deps.policyVersion,
      now: now(),
      planId: newId(),
    });
    const degradedFlags = state.signals.newsConfigured ? [] : ['news_unconfigured'];
    // The plan is persisted before any specialist can run.
    await deps.plans.save(plan);

    return { plan, route: decision.route, degradedFlags };
  };

  const shortCircuit = async (state: State): Promise<Update> => {
    if (!state.route || !state.plan) throw new Error('short circuit requires a plan');
    const route = shortCircuitRoute(state.route);
    const plan: AgentPlan = buildPlan({
      alert: state.alert,
      route,
      specialists: route.selected,
      rationale: 'anomaly investigator found the move not significant with high confidence',
      policyVersion: deps.policyVersion,
      revision: 1,
      selectedBy: 'revision',
      now: now(),
      planId: newId(),
    });
    await deps.plans.save(plan);
    return { route, plan };
  };

  const specialistNode =
    (agent: AgentId) =>
    async (state: State): Promise<Update> => {
      const { update } = await runSpecialist(state, agent);
      return update;
    };

  const collect = async (state: State): Promise<Update> => ({
    joinedFindings: state.findings.length,
  });

  const review = async (state: State): Promise<Update> => {
    if (state.pendingHandoff !== null) return {};

    const anomaly = latestFinding(state.findings, 'anomaly_investigator');
    const market = latestFinding(state.findings, 'market_analyst');
    const anomalySignal = state.specialistSignals.anomaly_investigator;
    const marketSignal = state.specialistSignals.market_analyst;
    const confident =
      (anomaly?.confidence ?? 0) >= conflictConfidence &&
      (market?.confidence ?? 0) >= conflictConfidence;
    const disagrees =
      (anomalySignal === 'significant' && marketSignal === 'not_significant') ||
      (anomalySignal === 'not_significant' && marketSignal === 'significant');

    if (!disagrees || !confident || state.rechecks >= 1) {
      return { recheckTarget: null };
    }

    return { rechecks: state.rechecks + 1, recheckTarget: 'market_analyst' };
  };

  const recheck = async (state: State): Promise<Update> => {
    const target = state.recheckTarget ?? 'market_analyst';
    const { update } = await runSpecialist(
      state,
      target,
      'Re-check: the anomaly investigator and market analyst disagree. Reconcile the conflict.',
    );
    const handoff = handoffRecord(
      state,
      'supervisor',
      target,
      1,
      'Re-check after an anomaly/market disagreement',
      'completed',
    );
    await deps.handoffs.save(handoff);
    return {
      ...update,
      recheckTarget: null,
      handoffs: [...(update.handoffs ?? []), handoff],
    };
  };

  const handoff = async (state: State): Promise<Update> => {
    const request = state.pendingHandoff;
    if (!request) return { pendingHandoff: null };
    const { update } = await runSpecialist(state, request.toAgent, request.reason);
    const record = handoffRecord(
      state,
      'supervisor',
      request.toAgent,
      request.depth,
      request.reason,
      'completed',
    );
    await deps.handoffs.save(record);
    return {
      ...update,
      pendingHandoff: null,
      handoffs: [...(update.handoffs ?? []), record],
    };
  };

  const risk = async (state: State): Promise<Update> => {
    const scored = scoreRisk(
      {
        z: state.alert.z ?? 0,
        volumeRatio: state.signals.volumeRatio,
        peerCount: state.signals.elevatedPeers,
      },
      deps.risk,
    );
    const assessment: RiskAssessment = riskAssessmentSchema.parse({
      level: scored.level,
      score: scored.score,
      deterministic: scored.score,
      adjustment: 0,
      justification:
        `Deterministic score ${scored.score}/100 from z=${state.alert.z ?? 'missing'}, ` +
        `volume ratio ${state.signals.volumeRatio} and ${state.signals.elevatedPeers} elevated peers.`,
    });
    return { risk: assessment };
  };

  const reporter = async (state: State): Promise<Update> => {
    const agents = new Set(state.findings.map((finding) => finding.agent));
    const draft: ReportDraft = {
      headline: `${state.alert.symbol} ${state.alert.tier} volatility at ${state.alert.ts}`,
      executiveSummary:
        `${agents.size} specialist${agents.size === 1 ? '' : 's'} reviewed the move; ` +
        `deterministic risk ${state.risk?.level ?? 'unknown'} (${state.risk?.score ?? 0}/100).`,
      agentCount: agents.size,
    };
    return { draft, status: state.degradedFlags.length > 0 ? 'degraded' : 'completed' };
  };

  const afterAnomaly = (state: State): string | string[] => {
    const finding = latestFinding(state.findings, 'anomaly_investigator');
    const signal = state.specialistSignals.anomaly_investigator;
    if (signal === 'not_significant' && (finding?.confidence ?? 0) >= shortCircuitConfidence) {
      return 'short_circuit';
    }
    const next = (state.route?.selected ?? []).filter(
      (agent) => isSpecialist(agent) && agent !== 'anomaly_investigator',
    );
    return next.length > 0 ? next : 'collect_findings';
  };

  const afterReview = (state: State): string => {
    if (state.pendingHandoff !== null) return 'handoff';
    if (state.recheckTarget !== null) return 'recheck';
    return 'risk_assessor';
  };

  const graph = new StateGraph(InvestigationState)
    .addNode('supervisor', supervisor)
    .addNode('anomaly_investigator', specialistNode('anomaly_investigator'))
    .addNode('market_analyst', specialistNode('market_analyst'))
    .addNode('historical_analogue', specialistNode('historical_analogue'))
    .addNode('news_intelligence', specialistNode('news_intelligence'))
    .addNode('short_circuit', shortCircuit)
    .addNode('collect_findings', collect)
    .addNode('supervisor_review', review)
    .addNode('recheck', recheck)
    .addNode('handoff', handoff)
    .addNode('risk_assessor', risk)
    .addNode('reporter', reporter)
    .addEdge(START, 'supervisor')
    .addEdge('supervisor', 'anomaly_investigator')
    .addConditionalEdges('anomaly_investigator', afterAnomaly, [
      'short_circuit',
      'collect_findings',
      'market_analyst',
      'historical_analogue',
      'news_intelligence',
    ])
    .addEdge('market_analyst', 'collect_findings')
    .addEdge('historical_analogue', 'collect_findings')
    .addEdge('news_intelligence', 'collect_findings')
    .addEdge('short_circuit', 'risk_assessor')
    .addEdge('collect_findings', 'supervisor_review')
    .addConditionalEdges('supervisor_review', afterReview, ['handoff', 'recheck', 'risk_assessor'])
    .addEdge('recheck', 'supervisor_review')
    .addEdge('handoff', 'supervisor_review')
    .addEdge('risk_assessor', 'reporter')
    .addEdge('reporter', END);

  return graph.compile(checkpointer ? { checkpointer } : {});
}

/** Convenience wrapper that pins a thread id for resumable runs. */
export async function runInvestigation(
  graph: ReturnType<typeof buildInvestigationGraph>,
  input: InvestigationInput,
  threadId: string,
): Promise<State> {
  return (await graph.invoke(input, { configurable: { thread_id: threadId } })) as State;
}

/** Resume an interrupted run on the same thread; pass no new input. */
export async function resumeInvestigation(
  graph: ReturnType<typeof buildInvestigationGraph>,
  threadId: string,
): Promise<State> {
  return (await graph.invoke(null, { configurable: { thread_id: threadId } })) as State;
}

export { AGENT_ORDER };
