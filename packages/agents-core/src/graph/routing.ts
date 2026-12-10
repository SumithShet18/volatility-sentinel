import {
  agentPlanSchema,
  type AgentId,
  type AgentPlan,
  type Route,
  type Tier,
} from '@volsentry/schemas';
import type { AlertSignal, RouteDecision, RoutingConfig, RoutingSignals } from './types.js';

/** Canonical order, used for plans and the report so replays are stable. */
export const AGENT_ORDER: AgentId[] = [
  'anomaly_investigator',
  'market_analyst',
  'historical_analogue',
  'news_intelligence',
  'risk_assessor',
  'reporter',
];

export const MANDATORY_AGENTS: AgentId[] = ['anomaly_investigator', 'risk_assessor', 'reporter'];

/** Plain-language names, used in the stored plan and in the live event feed. */
export const AGENT_LABEL: Record<AgentId, string> = {
  supervisor: 'Supervisor',
  anomaly_investigator: 'Anomaly investigator',
  market_analyst: 'Market analyst',
  historical_analogue: 'History specialist',
  news_intelligence: 'News specialist',
  risk_assessor: 'Risk assessor',
  reporter: 'Reporter',
  verifier: 'Verifier',
};

function ordered(agents: Iterable<AgentId>): AgentId[] {
  const set = new Set(agents);
  return AGENT_ORDER.filter((agent) => set.has(agent));
}

export function marketSelected(
  tier: Tier,
  signals: RoutingSignals,
  config: RoutingConfig,
): boolean {
  return (
    tier === 'High' ||
    (tier === 'Elevated' && signals.volumeRatio >= config.marketElevatedVolumeRatio)
  );
}

export function systemicMove(signals: RoutingSignals, config: RoutingConfig): boolean {
  return signals.elevatedPeers >= config.systemicPeerCount;
}

/**
 * Deterministic route from the alert and its measured signals. The LLM may add
 * specialists later, but it can never remove one selected here.
 */
export function selectRoute(
  tier: Tier,
  signals: RoutingSignals,
  config: RoutingConfig,
): RouteDecision {
  const selected = new Set<AgentId>(MANDATORY_AGENTS);
  const reasons: string[] = [`alert tier ${tier}`];

  if (marketSelected(tier, signals, config)) {
    selected.add('market_analyst');
    reasons.push(
      tier === 'High'
        ? 'High tier selects the market analyst'
        : `volume ratio ${signals.volumeRatio} >= ${config.marketElevatedVolumeRatio}`,
    );
  }

  selected.add('historical_analogue');
  reasons.push('historical analogues are always available from the archive');

  const systemic = systemicMove(signals, config);
  if (systemic) {
    reasons.push(`systemic move: ${signals.elevatedPeers} elevated peers`);
  }

  const newsWorthy = tier === 'High' || selected.has('market_analyst');
  if (signals.newsConfigured && newsWorthy && !systemic) {
    selected.add('news_intelligence');
    reasons.push('single-asset elevated move with a grounded news provider');
  } else if (!signals.newsConfigured) {
    reasons.push('news provider not configured');
  }

  const specialists = ordered(selected);

  return {
    route: {
      mandatory: [...MANDATORY_AGENTS],
      selected: specialists,
      llmAdditions: [],
      shortCircuited: false,
      rechecks: 0,
    },
    specialists,
    rationale: reasons.join('; '),
  };
}

/** The single permitted revision: the Anomaly Investigator found nothing. */
export function shortCircuitRoute(route: Route): Route {
  const selected = ordered(MANDATORY_AGENTS);
  return {
    mandatory: [...MANDATORY_AGENTS],
    selected,
    llmAdditions: [],
    shortCircuited: true,
    rechecks: route.rechecks,
  };
}

const GOAL_TEXT: Record<AgentId, string> = {
  supervisor: 'Route the investigation',
  anomaly_investigator: 'Decide whether the volatility break is significant',
  market_analyst: 'Explain the move from price, volume and peers',
  historical_analogue: 'Compare with closed episodes and prior investigations',
  news_intelligence: 'Find a dated catalyst before the alert',
  risk_assessor: 'Score severity deterministically',
  reporter: 'Write the grounded report',
  verifier: 'Check grounding and citations',
};

export interface BuildPlanInput {
  alert: AlertSignal;
  route: Route;
  specialists: readonly AgentId[];
  rationale: string;
  policyVersion: string;
  revision?: 0 | 1;
  selectedBy?: 'policy' | 'supervisor' | 'revision';
  now: Date;
  planId: string;
  /** Defaults to the alert id. */
  investigationId?: string;
}

export function buildPlan(input: BuildPlanInput): AgentPlan {
  const specialists = ordered(input.specialists);
  const goals = specialists.map((agent, index) => ({
    id: `${agent}-goal`,
    description: GOAL_TEXT[agent],
    priority: Math.min(9, index + 1),
    status: 'planned' as const,
  }));

  return agentPlanSchema.parse({
    planId: input.planId,
    investigationId: input.investigationId ?? input.alert.alertId,
    createdAt: input.now.toISOString(),
    revision: input.revision ?? 0,
    selectedBy: input.selectedBy ?? 'policy',
    goals,
    specialists,
    rationale: input.rationale,
    policyVersion: input.policyVersion,
  });
}
