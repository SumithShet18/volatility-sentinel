import { END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import {
  analogueSchema,
  handoffSchema,
  symbolSchema,
  type AgentId,
  type AgentPlan,
  type AgentTraceStatus,
  type Analogue,
  type Finding,
  type Handoff,
  type InvestigationEventType,
  type InvestigationStage,
  type RiskAssessment,
  type TraceEntry,
} from '@volsentry/schemas';
import type { InvocationStep } from '../provider.js';
import { plainUtcTime } from '../time.js';
import { buildAgentTrace, type TokenTotals } from '../traces.js';
import type { ToolExecution } from '../tools/types.js';
import {
  buildRiskAssessment,
  checkCitations,
  checkGroundedness,
  extractNumbers,
  hasTradingAdvice,
  newsSourcesFromInvocations,
  parseRiskAdjustment,
  toolNumbers,
  validateRiskAdjustment,
} from '../guardrails.js';
import { scoreRisk } from '../tools/risk.js';
import { AGENT_LABEL, AGENT_ORDER, buildPlan, selectRoute, shortCircuitRoute } from './routing.js';
import { InvestigationState, type InvestigationStateType, type ReportDraft } from './state.js';
import type {
  AlertSignal,
  HandoffRequest,
  InvestigationGraphDeps,
  RiskAssessorOutcome,
  RoutingSignals,
  SpecialistOutcome,
} from './types.js';

type State = InvestigationStateType;
type Update = Partial<State>;

export interface InvestigationInput {
  alert: AlertSignal;
  signals: RoutingSignals;
  trigger: 'alert' | 'manual';
  /** Defaults to the alert id when omitted. */
  investigationId?: string;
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
 * The id every persisted row of one investigation shares. A run that does not
 * set one (an alert-driven run) falls back to the alert id.
 */
function investigationIdOf(state: { alert: AlertSignal; investigationId: string }): string {
  return state.investigationId === '' ? state.alert.alertId : state.investigationId;
}

function traceEntry(input: {
  node: AgentId;
  startedAt: string;
  durationMs: number;
  status: AgentTraceStatus;
  toolCalls: number;
  tokens: number;
  costUsd: number;
}): TraceEntry {
  return {
    node: input.node,
    startedAt: input.startedAt,
    durationMs: Math.max(0, input.durationMs),
    status: input.status,
    toolCalls: Math.max(0, input.toolCalls),
    tokens: Math.max(0, input.tokens),
    costUsd: Math.max(0, input.costUsd),
  };
}

/**
 * Reads the analogue list from a local `find_similar_episodes` execution. Only
 * rows that satisfy the report schema are kept; a provider-executed call that
 * never reached the local executor contributes no analogues rather than an
 * invented one. The asset the tool answered for is carried on every row so a
 * report that mixes the alert's symbol with a cross-asset analogue stays
 * readable.
 */
function analoguesFromExecutions(
  executions: NonNullable<SpecialistOutcome['executions']> | undefined,
): Analogue[] {
  if (executions === undefined) return [];
  const analogues = new Map<string, Analogue>();
  for (const execution of executions) {
    if (execution.name !== 'find_similar_episodes' || !execution.ok) continue;
    const output = execution.output;
    if (output === null || typeof output !== 'object') continue;
    const record = output as { symbol?: unknown; analogues?: unknown };
    const list = record.analogues;
    if (!Array.isArray(list)) continue;
    const symbol = symbolSchema.safeParse(record.symbol);
    for (const candidate of list) {
      if (candidate === null || typeof candidate !== 'object') continue;
      const row = candidate as Record<string, unknown>;
      const parsed = analogueSchema.safeParse({
        episodeId: row.episodeId,
        ...(symbol.success ? { symbol: symbol.data } : {}),
        start: row.start,
        distance: row.distance,
        forwardReturns: row.forwardReturns,
      });
      // A schema retry can execute the same tool twice; keep one row per episode.
      if (parsed.success && !analogues.has(parsed.data.episodeId)) {
        analogues.set(parsed.data.episodeId, parsed.data);
      }
    }
  }
  return [...analogues.values()];
}

/**
 * Numbers the Reporter may restate. They are copied from state the specialists
 * and the deterministic tools produced, never from the reporter's own prompt.
 * Numbers inside a finding summary were already checked against that agent's
 * tool output, so restating them is grounded transitively. The risk scale of
 * `0..100` is part of the risk schema, so `100` is allowed for `50/100`.
 */
function reporterNumbers(state: State): number[] {
  const values: Array<number | null | undefined> = [
    state.alert.z,
    state.signals.volumeRatio,
    state.signals.elevatedPeers,
    state.risk?.score,
    state.risk?.deterministic,
    state.risk?.adjustment,
    state.findings.length,
    state.analogues.length,
    state.sources.length,
    state.route?.selected.length,
    state.degradedFlags.length,
    100,
    ...state.findings.map((finding) => finding.confidence),
    // A specialist's evidence value is copied from its own tool output, so a
    // number the reporter restates from that evidence is grounded transitively.
    ...state.findings.flatMap((finding) =>
      finding.evidence
        .map((item) => item.value)
        .filter((value): value is number => typeof value === 'number' && Number.isFinite(value)),
    ),
    ...state.analogues.flatMap((analogue) => [
      analogue.distance,
      analogue.forwardReturns.h1,
      analogue.forwardReturns.h4,
      analogue.forwardReturns.h24,
    ]),
  ];
  const summaryNumbers = state.findings.flatMap((finding) =>
    extractNumbers(finding.summary).map((token) =>
      Number(token.replaceAll(',', '').replace('%', '')),
    ),
  );
  return [...values, ...summaryNumbers].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value),
  );
}

const DEGRADED_SUMMARIES: Record<AgentId, string> = {
  supervisor: 'The supervisor step is degraded; the deterministic route is in use.',
  anomaly_investigator:
    'The anomaly review is degraded; no numeric claim is reported from this node.',
  market_analyst: 'The market review is degraded; no numeric claim is reported from this node.',
  historical_analogue:
    'The historical review is degraded; no analogue claim is reported from this node.',
  news_intelligence: 'The news review is degraded; no catalyst claim is reported from this node.',
  risk_assessor: 'The risk assessor is degraded; the deterministic score is used.',
  verifier: 'The verifier is degraded; the draft was not independently checked.',
  reporter: 'The report is degraded; only deterministic text is included.',
};

/** A deterministic finding used when a model output fails a guardrail. */
function fallbackOutcome(agent: AgentId, reason: string): SpecialistOutcome {
  return {
    finding: {
      agent,
      summary: DEGRADED_SUMMARIES[agent],
      confidence: 0.5,
      evidence: [],
      toolCalls: [],
    },
    signal: 'neutral',
    status: 'degraded',
    degraded: true,
    error: reason,
  };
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

  /**
   * Emits one live progress event. The event is an addition to the run: if
   * the sink fails, the investigation still completes and still stores its
   * report, because the progress feed is not part of the evidence.
   */
  async function emit(
    state: State,
    event: {
      type: InvestigationEventType;
      stage: InvestigationStage;
      node: string | null;
      summary: string;
      degraded?: boolean;
      payload?: Record<string, unknown>;
    },
  ): Promise<void> {
    if (deps.events === undefined) return;
    try {
      await deps.events.emit({
        investigationId: investigationIdOf(state),
        alertId: state.alert.alertId,
        symbol: state.alert.symbol,
        type: event.type,
        stage: event.stage,
        node: event.node,
        summary: event.summary,
        degraded: event.degraded ?? false,
        ...(event.payload === undefined ? {} : { payload: event.payload }),
        ts: now().toISOString(),
      });
    } catch {
      // A progress event that cannot be stored must not fail the run.
    }
  }

  async function runSpecialist(
    state: State,
    agent: AgentId,
    reason?: string,
  ): Promise<{ outcome: SpecialistOutcome; update: Update }> {
    const started = now().getTime();
    let outcome: SpecialistOutcome;
    let failure: string | undefined;
    await emit(state, {
      type: 'node_started',
      stage: 'specialist_started',
      node: agent,
      summary: `${AGENT_LABEL[agent]} started.`,
      payload: { agent },
    });
    try {
      outcome = await deps.specialist({
        agent,
        alert: state.alert,
        signals: state.signals,
        findings: state.findings,
        ...(reason === undefined ? {} : { reason }),
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      outcome = fallbackOutcome(agent, `specialist failed: ${failure}`);
    }

    const original = outcome;
    const steps = original.steps ?? [];
    const executions = original.executions ?? [];
    const flags: string[] = [];
    let finding = outcome.finding;
    let signal = outcome.signal;
    let degraded = outcome.degraded ?? false;
    let error = outcome.error;
    let status: AgentTraceStatus =
      outcome.status ?? (outcome.error ? 'failed' : outcome.degraded ? 'degraded' : 'completed');
    let checked = 0;
    let ungrounded: string[] = [];
    let handoffRequests = outcome.handoffs ?? [];

    if (failure === undefined) {
      const grounding = checkGroundedness(finding.summary, toolNumbers(steps, executions), {
        tolerance: deps.guardrails.groundednessTolerance,
      });
      checked = grounding.checkedNumbers;
      ungrounded = grounding.ungroundedNumbers;
      const advice = hasTradingAdvice(finding.summary);

      if (ungrounded.length > 0 || advice) {
        const reason = advice
          ? `${agent} summary contained trading advice`
          : `${agent} summary contained ungrounded numbers: ${ungrounded.join(', ')}`;
        outcome = fallbackOutcome(agent, reason);
        finding = outcome.finding;
        signal = 'neutral';
        degraded = true;
        status = 'degraded';
        error = reason;
        handoffRequests = [];
        flags.push(advice ? `${agent}_trading_advice` : `ungrounded_numbers:${agent}`);
      }
    }

    const citations = checkCitations(
      outcome.sources ?? [],
      newsSourcesFromInvocations(steps, executions),
    );
    if (citations.rejected.length > 0) flags.push('citation_rejected');
    if (degraded) flags.push(`${agent}_degraded`);

    const durationMs = Math.max(0, now().getTime() - started);
    const usage: TokenTotals | undefined = original.usage;
    const trace = buildAgentTrace({
      traceId: newId(),
      investigationId: investigationIdOf(state),
      agent,
      node: agent,
      startedAt: new Date(started).toISOString(),
      durationMs,
      status,
      steps,
      executions,
      ...(usage === undefined ? {} : { usage }),
      ...(original.provider === undefined ? {} : { provider: original.provider }),
      ...(original.model === undefined ? {} : { model: original.model }),
      degraded,
      ...(error === undefined ? {} : { error }),
    });
    await deps.traces.save(trace);

    const tracesForNode = traceEntry({
      node: agent,
      startedAt: new Date(started).toISOString(),
      durationMs,
      status,
      toolCalls: trace.toolCalls.length,
      tokens: trace.inputTokens + trace.outputTokens,
      costUsd: trace.costUsd,
    });
    const analogues = analoguesFromExecutions(executions);

    await emit(state, {
      type: 'node_finished',
      stage: 'specialist_completed',
      node: agent,
      summary: `${AGENT_LABEL[agent]} finished (${status}).`,
      degraded: status === 'degraded' || status === 'failed',
      payload: { agent, status, durationMs, toolCalls: trace.toolCalls.length },
    });

    const update: Update = {
      findings: [finding],
      executed: [agent],
      ...(signal === undefined ? {} : { specialistSignals: { [agent]: signal } }),
      ...(flags.length > 0 ? { degradedFlags: flags } : {}),
      groundednessChecked: checked,
      ...(ungrounded.length > 0 ? { ungroundedNumbers: ungrounded } : {}),
      ...(citations.accepted.length > 0 ? { sources: citations.accepted } : {}),
      trace: [tracesForNode],
      ...(analogues.length > 0 ? { analogues } : {}),
    };

    const handoff = processHandoffs(state, agent, handoffRequests);
    if (handoff.rejected.length > 0) {
      const records = handoff.rejected
        .map((entry) => entry.handoff)
        .filter((record): record is Handoff => record !== null);
      for (const record of records) {
        await deps.handoffs.save(record);
      }
      if (records.length > 0) update.handoffs = records;
      update.degradedFlags = [
        ...(update.degradedFlags ?? []),
        ...handoff.rejected.map((entry) => entry.flag),
      ];
      for (const entry of handoff.rejected) {
        await emit(state, {
          type: 'handoff',
          stage: 'specialist_completed',
          node: agent,
          degraded: true,
          summary: `${AGENT_LABEL[agent]} asked for help that the rules do not allow: ${entry.flag}.`,
          payload: { agent, status: 'rejected', flag: entry.flag },
        });
      }
    }
    if (handoff.accepted) {
      update.pendingHandoff = handoff.accepted.request;
      await emit(state, {
        type: 'handoff',
        stage: 'specialist_started',
        node: agent,
        summary: `${AGENT_LABEL[agent]} asked ${AGENT_LABEL[handoff.accepted.request.toAgent]} for help.`,
        payload: {
          agent,
          toAgent: handoff.accepted.request.toAgent,
          status: 'accepted',
          reason: handoff.accepted.request.reason,
        },
      });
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

  /** Stores an agent_traces row for the supervisor, risk assessor and reporter. */
  async function recordNodeTrace(
    state: State,
    agent: AgentId,
    startedAt: number,
    outcome: {
      steps?: readonly InvocationStep[];
      executions?: readonly ToolExecution[];
      usage?: TokenTotals;
      provider?: string;
      model?: string;
      degraded?: boolean;
      error?: string;
    },
    status: AgentTraceStatus,
  ): Promise<TraceEntry> {
    const durationMs = Math.max(0, now().getTime() - startedAt);
    const trace = buildAgentTrace({
      traceId: newId(),
      investigationId: investigationIdOf(state),
      agent,
      node: agent,
      startedAt: new Date(startedAt).toISOString(),
      durationMs,
      status,
      steps: outcome.steps ?? [],
      executions: outcome.executions ?? [],
      ...(outcome.usage === undefined ? {} : { usage: outcome.usage }),
      ...(outcome.provider === undefined ? {} : { provider: outcome.provider }),
      ...(outcome.model === undefined ? {} : { model: outcome.model }),
      degraded: outcome.degraded ?? status === 'degraded',
      ...(outcome.error === undefined ? {} : { error: outcome.error }),
    });
    await deps.traces.save(trace);
    return traceEntry({
      node: agent,
      startedAt: new Date(startedAt).toISOString(),
      durationMs,
      status,
      toolCalls: trace.toolCalls.length,
      tokens: trace.inputTokens + trace.outputTokens,
      costUsd: trace.costUsd,
    });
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
      investigationId: investigationIdOf(state),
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
    rejected: Array<{ handoff: Handoff | null; flag: string }>;
  } {
    const rejected: Array<{ handoff: Handoff | null; flag: string }> = [];
    let accepted: { request: HandoffRequest } | undefined;

    for (const request of requests) {
      let refusal: string | undefined;
      if (!Number.isInteger(request.depth) || request.depth < 1) {
        refusal = 'depth must be a positive integer';
      } else if (request.depth > 2) {
        refusal = `requested depth ${request.depth} exceeds the maximum of 2`;
      } else if (request.toAgent === fromAgent) {
        refusal = 'an agent cannot hand off to itself';
      } else if (!isSpecialist(request.toAgent)) {
        refusal = `${request.toAgent} is not a specialist that can be handed off to`;
      } else if (state.route?.selected.includes(request.toAgent)) {
        refusal = `${request.toAgent} is already part of the selected route`;
      } else if (accepted !== undefined || state.pendingHandoff !== null) {
        refusal = 'only one handoff can be pending at a time';
      }

      if (refusal !== undefined) {
        // A self-handoff cannot be stored: the handoff schema requires two
        // different agents. The refusal still surfaces as a degraded flag.
        if (request.toAgent !== fromAgent) {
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
          rejected.push({
            handoff: null,
            flag: `handoff_rejected:${request.toAgent}`,
          });
        }
      } else {
        accepted = { request };
      }
    }

    return { accepted, rejected };
  }

  const supervisor = async (state: State): Promise<Update> => {
    const started = now().getTime();
    const decision = selectRoute(state.alert.tier, state.signals, deps.routing);
    let route = decision.route;
    let specialists = decision.specialists;
    let rationale = decision.rationale;
    let selectedBy: 'policy' | 'supervisor' = 'policy';
    const degradedFlags = state.signals.newsConfigured ? [] : ['news_unconfigured'];
    let supervisorTrace: TraceEntry;

    if (deps.supervisor === undefined) {
      supervisorTrace = traceEntry({
        node: 'supervisor',
        startedAt: new Date(started).toISOString(),
        durationMs: now().getTime() - started,
        status: 'completed',
        toolCalls: 0,
        tokens: 0,
        costUsd: 0,
      });
    } else {
      try {
        const outcome = await deps.supervisor({
          alert: state.alert,
          signals: state.signals,
          policyRoute: decision,
        });
        const additions = outcome.additions.filter(
          (agent) =>
            isSpecialist(agent) &&
            !specialists.includes(agent) &&
            (agent !== 'news_intelligence' || state.signals.newsConfigured),
        );
        if (additions.length > 0) {
          const selected = new Set([...route.selected, ...additions]);
          const orderedSelected = AGENT_ORDER.filter((agent) => selected.has(agent));
          route = {
            ...route,
            llmAdditions: Array.from(new Set([...route.llmAdditions, ...additions])),
            selected: orderedSelected,
          };
          specialists = orderedSelected;
          rationale = `${decision.rationale}; supervisor added ${additions.join(', ')}: ${outcome.rationale}`;
          selectedBy = 'supervisor';
        } else {
          rationale = `${decision.rationale}; supervisor: ${outcome.rationale}`;
          selectedBy = 'supervisor';
        }
        supervisorTrace = await recordNodeTrace(state, 'supervisor', started, outcome, 'completed');
      } catch (error) {
        degradedFlags.push('supervisor_degraded');
        supervisorTrace = await recordNodeTrace(
          state,
          'supervisor',
          started,
          {
            degraded: true,
            error: error instanceof Error ? error.message : String(error),
          },
          'degraded',
        );
      }
    }

    const plan = buildPlan({
      alert: state.alert,
      route,
      specialists,
      rationale,
      policyVersion: deps.policyVersion,
      selectedBy,
      now: now(),
      planId: newId(),
      investigationId: investigationIdOf(state),
    });
    // The plan is persisted before any specialist can run.
    await deps.plans.save(plan);

    await emit(state, {
      type: 'plan_created',
      stage: 'planned',
      node: 'supervisor',
      degraded: degradedFlags.length > 0,
      summary: `The plan was written: ${route.selected.map((agent) => AGENT_LABEL[agent]).join(', ')}.`,
      payload: {
        route: route.selected,
        mandatory: route.mandatory,
        llmAdditions: route.llmAdditions,
        selectedBy,
        rationale,
        degradedFlags,
      },
    });

    return {
      plan,
      route,
      degradedFlags,
      trace: [supervisorTrace],
    };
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
      investigationId: investigationIdOf(state),
    });
    await deps.plans.save(plan);
    await emit(state, {
      type: 'route_decision',
      stage: 'planned',
      node: 'supervisor',
      summary: 'The investigation ended early, so the other specialists were not needed.',
      payload: { route: route.selected, rationale: plan.rationale },
    });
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
    await emit(state, {
      type: 'route_decision',
      stage: 'recheck',
      node: target,
      summary: `${AGENT_LABEL[target]} was asked to reconcile a disagreement.`,
      payload: { agent: target, reason: handoff.reason },
    });
    return {
      ...update,
      recheckTarget: null,
      // The stored route must show that the re-check happened.
      ...(state.route === null ? {} : { route: { ...state.route, rechecks: state.rechecks } }),
      handoffs: [...(update.handoffs ?? []), handoff],
    };
  };

  const handoff = async (state: State): Promise<Update> => {
    const request = state.pendingHandoff;
    if (!request || !isSpecialist(request.toAgent)) return { pendingHandoff: null };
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
    const started = now().getTime();
    const scored = scoreRisk(
      {
        z: state.alert.z ?? 0,
        volumeRatio: state.signals.volumeRatio,
        peerCount: state.signals.elevatedPeers,
      },
      deps.risk,
    );
    const deterministicJustification =
      `Deterministic score ${scored.score}/100 from z=${state.alert.z ?? 'missing'}, ` +
      `volume ratio ${state.signals.volumeRatio} and ${state.signals.elevatedPeers} elevated peers.`;

    let adjustment = 0;
    let justification = deterministicJustification;
    const flags: string[] = [];
    let riskTrace: TraceEntry;

    if (deps.riskAssessor !== undefined) {
      let outcome: RiskAssessorOutcome | undefined;
      try {
        outcome = await deps.riskAssessor({
          alert: state.alert,
          signals: state.signals,
          findings: state.findings,
          deterministic: scored,
        });
        const validated = validateRiskAdjustment(
          { adjustment: outcome.adjustment, justification: outcome.justification },
          deps.guardrails.maxRiskAdjustment,
        );
        if (validated === undefined) throw new Error('risk adjustment rejected by guardrail');
        // The written justification is agent text, so every number in it must
        // come from the risk tools, the deterministic score, the bound or the
        // alert's own measured inputs. The inputs are known to the node, so
        // quoting them is not an invention; a number that none of them holds
        // still is.
        const grounding = checkGroundedness(
          validated.justification,
          [
            scored.score,
            validated.adjustment,
            deps.guardrails.maxRiskAdjustment,
            100,
            ...(state.alert.z == null ? [] : [state.alert.z]),
            state.signals.volumeRatio,
            state.signals.elevatedPeers,
            ...toolNumbers(outcome.steps ?? [], outcome.executions ?? []),
          ],
          { tolerance: deps.guardrails.groundednessTolerance },
        );
        if (grounding.ungroundedNumbers.length > 0) {
          throw new Error(
            `risk adjustment rejected by guardrail: ungrounded numbers: ${grounding.ungroundedNumbers.join(', ')}`,
          );
        }
        adjustment = validated.adjustment;
        justification = validated.justification;
        riskTrace = await recordNodeTrace(state, 'risk_assessor', started, outcome, 'completed');
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        flags.push(outcome === undefined ? 'risk_assessor_degraded' : 'risk_adjustment_rejected');
        riskTrace = await recordNodeTrace(
          state,
          'risk_assessor',
          started,
          { ...(outcome ?? {}), degraded: true, error: reason },
          'degraded',
        );
      }
    } else if (deps.riskAdjuster !== undefined) {
      try {
        const candidate = parseRiskAdjustment(
          await deps.riskAdjuster({
            alert: state.alert,
            signals: state.signals,
            deterministic: scored,
            findings: state.findings,
          }),
        );
        const validated =
          candidate === undefined
            ? undefined
            : validateRiskAdjustment(candidate, deps.guardrails.maxRiskAdjustment);
        if (validated === undefined) throw new Error('risk adjustment rejected by guardrail');
        adjustment = validated.adjustment;
        justification = validated.justification;
      } catch {
        flags.push('risk_adjustment_rejected');
      }
      riskTrace = traceEntry({
        node: 'risk_assessor',
        startedAt: new Date(started).toISOString(),
        durationMs: now().getTime() - started,
        status: flags.length > 0 ? 'degraded' : 'completed',
        toolCalls: 0,
        tokens: 0,
        costUsd: 0,
      });
    } else {
      riskTrace = traceEntry({
        node: 'risk_assessor',
        startedAt: new Date(started).toISOString(),
        durationMs: now().getTime() - started,
        status: 'completed',
        toolCalls: 0,
        tokens: 0,
        costUsd: 0,
      });
    }

    const assessment: RiskAssessment = buildRiskAssessment(scored, adjustment, justification);
    await emit(state, {
      type: 'node_finished',
      stage: 'risk_assessed',
      node: 'risk_assessor',
      degraded: flags.length > 0,
      summary: `The risk assessor scored the move ${assessment.level} (${assessment.score}/100).`,
      payload: {
        agent: 'risk_assessor',
        level: assessment.level,
        score: assessment.score,
        adjustment,
        flags,
      },
    });
    return {
      risk: assessment,
      ...(flags.length > 0 ? { degradedFlags: flags } : {}),
      trace: [riskTrace],
    };
  };

  const reporter = async (state: State): Promise<Update> => {
    const started = now().getTime();
    if (state.risk === null) throw new Error('the reporter requires a risk assessment');
    const agents = new Set(state.findings.map((finding) => finding.agent));
    let checked = state.groundednessChecked;
    let ungrounded = [...state.ungroundedNumbers];
    // The headline is read by a person, so the time is written in words.
    let headline = `${state.alert.symbol} ${state.alert.tier} volatility at ${plainUtcTime(
      state.alert.ts,
    )}`;
    let executiveSummary =
      `${agents.size} specialist${agents.size === 1 ? '' : 's'} reviewed the move; ` +
      `deterministic risk ${state.risk.level} (${state.risk.score}/100).`;
    const flags: string[] = [];
    let reporterTrace: TraceEntry;

    if (deps.reporter === undefined) {
      reporterTrace = traceEntry({
        node: 'reporter',
        startedAt: new Date(started).toISOString(),
        durationMs: now().getTime() - started,
        status: 'completed',
        toolCalls: 0,
        tokens: 0,
        costUsd: 0,
      });
    } else {
      try {
        const outcome = await deps.reporter({
          alert: state.alert,
          signals: state.signals,
          findings: state.findings,
          risk: state.risk,
          analogues: state.analogues,
          sources: state.sources,
          deterministic: { headline, executiveSummary },
        });
        const advice =
          hasTradingAdvice(outcome.headline) || hasTradingAdvice(outcome.executiveSummary);
        const grounding = checkGroundedness(
          `${outcome.headline}\n${outcome.executiveSummary}`,
          reporterNumbers(state),
          { tolerance: deps.guardrails.groundednessTolerance },
        );
        checked += grounding.checkedNumbers;
        if (advice || grounding.ungroundedNumbers.length > 0) {
          flags.push(advice ? 'reporter_trading_advice' : 'reporter_ungrounded');
          ungrounded = [...ungrounded, ...grounding.ungroundedNumbers];
        } else {
          headline = outcome.headline;
          executiveSummary = outcome.executiveSummary;
        }
        reporterTrace = await recordNodeTrace(
          state,
          'reporter',
          started,
          outcome,
          // The trace describes this node only; an earlier degraded node does
          // not make the reporter's own prose degraded.
          flags.length > 0 ? 'degraded' : 'completed',
        );
      } catch (error) {
        flags.push('reporter_degraded');
        reporterTrace = await recordNodeTrace(
          state,
          'reporter',
          started,
          {
            degraded: true,
            error: error instanceof Error ? error.message : String(error),
          },
          'degraded',
        );
      }
    }

    const score =
      checked === 0
        ? ungrounded.length === 0
          ? 1
          : 0
        : Math.max(0, Math.min(1, (checked - ungrounded.length) / checked));
    const draft: ReportDraft = {
      headline,
      executiveSummary,
      agentCount: agents.size,
      groundedness: {
        score,
        checkedNumbers: checked,
        ungroundedNumbers: ungrounded,
      },
      sources: state.sources,
    };
    await emit(state, {
      type: 'node_finished',
      stage: 'reporting',
      node: 'reporter',
      degraded: flags.length > 0,
      summary: `The reporter wrote the draft: ${headline}`,
      payload: { agent: 'reporter', groundednessScore: score, flags },
    });
    return {
      draft,
      status: flags.length > 0 || state.degradedFlags.length > 0 ? 'degraded' : 'completed',
      ...(flags.length > 0 ? { degradedFlags: flags } : {}),
      trace: [reporterTrace],
    };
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
  const investigationId = input.investigationId ?? input.alert.alertId;
  return (await graph.invoke(
    { ...input, investigationId },
    { configurable: { thread_id: threadId } },
  )) as State;
}

/** Resume an interrupted run on the same thread; pass no new input. */
export async function resumeInvestigation(
  graph: ReturnType<typeof buildInvestigationGraph>,
  threadId: string,
): Promise<State> {
  return (await graph.invoke(null, { configurable: { thread_id: threadId } })) as State;
}

export { AGENT_ORDER };
