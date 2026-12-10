import type {
  AgentId,
  AgentPlan,
  AgentTrace,
  AgentTraceStatus,
  Analogue,
  Finding,
  Handoff,
  NewsSource,
  RiskAssessment,
  Route,
  Tier,
} from '@volsentry/schemas';
import type { InvocationStep } from '../provider.js';
import type { InvestigationEventSink } from '../events.js';
import type { RiskScoringContext, RiskScoringResult } from '../tools/risk.js';
import type { TokenTotals } from '../traces.js';
import type { ToolExecution } from '../tools/types.js';

/** The alert the graph is explaining. Replay passes archived values verbatim. */
export interface AlertSignal {
  alertId: string;
  alertType: 'open' | 'escalate' | 'close';
  symbol: 'BTCUSDT' | 'ETHUSDT' | 'SOLUSDT';
  tier: Tier;
  ts: string;
  episodeStart: string;
  z: number | null;
}

/** Routing inputs the Supervisor reads before any specialist runs. */
export interface RoutingSignals {
  volumeRatio: number;
  elevatedPeers: number;
  newsConfigured: boolean;
}

export interface RoutingConfig {
  /** Elevated tier selects the Market Analyst only above this volume ratio. */
  marketElevatedVolumeRatio: number;
  /** At or above this many elevated peers the move is treated as systemic. */
  systemicPeerCount: number;
}

export interface RouteDecision {
  route: Route;
  specialists: AgentId[];
  rationale: string;
}

export interface GuardrailConfig {
  /** Relative tolerance for the groundedness checker. */
  groundednessTolerance: number;
  /** Maximum absolute LLM risk adjustment; the report schema caps it at 15. */
  maxRiskAdjustment: number;
}

export interface RiskAdjustmentRequest {
  alert: AlertSignal;
  signals: RoutingSignals;
  deterministic: RiskScoringResult;
  findings: Finding[];
}

export interface RiskAdjustment {
  adjustment: number;
  justification: string;
}

export type RiskAdjuster = (request: RiskAdjustmentRequest) => Promise<RiskAdjustment>;

export interface HandoffRequest {
  toAgent: AgentId;
  reason: string;
  /** Requested depth. Anything above two is recorded and refused. */
  depth: number;
}

export interface SpecialistRequest {
  agent: AgentId;
  alert: AlertSignal;
  signals: RoutingSignals;
  /** Findings already collected; includes the conflicting finding on a re-check. */
  findings: Finding[];
  /** Present when the run is a re-check or an accepted handoff. */
  reason?: string;
}

export interface SpecialistOutcome {
  finding: Finding;
  /** Short structured stance used for the router; not part of the report schema. */
  signal?: string;
  handoffs?: HandoffRequest[];
  status?: AgentTraceStatus;
  steps?: readonly InvocationStep[];
  executions?: readonly ToolExecution[];
  /** Citations copied only from `grounded_news_search` metadata. */
  sources?: NewsSource[];
  usage?: TokenTotals;
  provider?: string;
  model?: string;
  degraded?: boolean;
  error?: string;
}

export type SpecialistRunner = (request: SpecialistRequest) => Promise<SpecialistOutcome>;

export interface PlanStore {
  save(plan: AgentPlan): Promise<void>;
}

export interface TraceStore {
  save(trace: AgentTrace): Promise<void>;
}

export interface HandoffStore {
  save(handoff: Handoff): Promise<void>;
}

export interface SupervisorRequest {
  alert: AlertSignal;
  signals: RoutingSignals;
  /** Deterministic policy route; the supervisor may add, never remove. */
  policyRoute: RouteDecision;
}

export interface SupervisorOutcome {
  /** Specialists the model adds on top of the policy route. */
  additions: AgentId[];
  rationale: string;
  status?: AgentTraceStatus;
  steps?: readonly InvocationStep[];
  executions?: readonly ToolExecution[];
  usage?: TokenTotals;
  provider?: string;
  model?: string;
  degraded?: boolean;
  error?: string;
}

export type SupervisorRunner = (request: SupervisorRequest) => Promise<SupervisorOutcome>;

export interface RiskAssessorRequest {
  alert: AlertSignal;
  signals: RoutingSignals;
  findings: Finding[];
  deterministic: RiskScoringResult;
}

export interface RiskAssessorOutcome {
  adjustment: number;
  justification: string;
  summary?: string;
  confidence?: number;
  status?: AgentTraceStatus;
  steps?: readonly InvocationStep[];
  executions?: readonly ToolExecution[];
  usage?: TokenTotals;
  provider?: string;
  model?: string;
  degraded?: boolean;
  error?: string;
}

export type RiskAssessorRunner = (request: RiskAssessorRequest) => Promise<RiskAssessorOutcome>;

export interface ReporterRequest {
  alert: AlertSignal;
  signals: RoutingSignals;
  findings: Finding[];
  risk: RiskAssessment;
  analogues: Analogue[];
  sources: NewsSource[];
  deterministic: { headline: string; executiveSummary: string };
}

export interface ReporterOutcome {
  headline: string;
  executiveSummary: string;
  status?: AgentTraceStatus;
  steps?: readonly InvocationStep[];
  executions?: readonly ToolExecution[];
  usage?: TokenTotals;
  provider?: string;
  model?: string;
  degraded?: boolean;
  error?: string;
}

export type ReporterRunner = (request: ReporterRequest) => Promise<ReporterOutcome>;

export interface InvestigationGraphDeps {
  specialist: SpecialistRunner;
  plans: PlanStore;
  traces: TraceStore;
  handoffs: HandoffStore;
  routing: RoutingConfig;
  risk: RiskScoringContext;
  guardrails: GuardrailConfig;
  /** Model-backed Supervisor with `get_alert_context`, `get_detector_snapshot` and `get_threshold_config`. */
  supervisor?: SupervisorRunner;
  /** Model-backed Risk Assessor with `risk_score` and `get_threshold_config`. */
  riskAssessor?: RiskAssessorRunner;
  /** Model-backed Reporter; it has no tools. */
  reporter?: ReporterRunner;
  /** Optional model risk adjustment; deterministic 0 is used when absent. */
  riskAdjuster?: RiskAdjuster;
  /** Stamped on every plan so a policy change is visible in stored evidence. */
  policyVersion: string;
  /**
   * Optional sink for live progress events. When it is absent the graph runs
   * exactly as before; the events are an addition, never a requirement.
   */
  events?: InvestigationEventSink;
  now?: () => Date;
  newId?: () => string;
  /** A "not significant" anomaly at or above this confidence short-circuits. */
  shortCircuitConfidence?: number;
  /** Conflicts at or above this confidence trigger the single re-check. */
  conflictConfidence?: number;
}
