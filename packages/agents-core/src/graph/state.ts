import { Annotation } from '@langchain/langgraph';
import type {
  AgentId,
  AgentPlan,
  Analogue,
  Finding,
  Groundedness,
  Handoff,
  NewsSource,
  RiskAssessment,
  Route,
  TraceEntry,
} from '@volsentry/schemas';
import type { AlertSignal, HandoffRequest, RoutingSignals } from './types.js';

export type InvestigationStatus = 'running' | 'completed' | 'degraded' | 'failed';

/** Deterministic terminal text; the full report schema is built in P3.5. */
export interface ReportDraft {
  headline: string;
  executiveSummary: string;
  agentCount: number;
  groundedness: Groundedness;
  sources: NewsSource[];
}

/** Last-write-wins for scalars, with an explicit default for resume. */
function replace<T>(fallback: () => T) {
  return { reducer: (_prev: T, next: T): T => next, default: fallback };
}

/** Concatenate parallel branch writes; order is not part of the contract. */
function concat<T>() {
  return { reducer: (prev: T[], next: T[]): T[] => [...prev, ...next], default: (): T[] => [] };
}

/** Append while keeping one copy of each agent. */
function union<T>() {
  return {
    reducer: (prev: T[], next: T[]): T[] => Array.from(new Set([...prev, ...next])),
    default: (): T[] => [],
  };
}

/** Add counts from parallel branches. */
function sum() {
  return { reducer: (prev: number, next: number): number => prev + next, default: (): number => 0 };
}

/**
 * LangGraph state. Everything here is JSON-serializable so a Postgres
 * checkpointer can restore it after a crash and resume at the next node.
 */
export const InvestigationState = Annotation.Root({
  alert: Annotation<AlertSignal>(),
  signals: Annotation<RoutingSignals>(),
  trigger: Annotation<'alert' | 'manual'>(),
  /**
   * Identity of this investigation. It defaults to the alert id, so an alert
   * driven run keeps the alert id, and a manual run passes its own id so the
   * plan, trace, handoff and report rows all agree.
   */
  investigationId: Annotation<string>(replace<string>(() => '')),
  plan: Annotation<AgentPlan | null>(replace<AgentPlan | null>(() => null)),
  route: Annotation<Route | null>(replace<Route | null>(() => null)),
  findings: Annotation<Finding[]>(concat<Finding>()),
  specialistSignals: Annotation<Record<string, string>>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({}),
  }),
  executed: Annotation<AgentId[]>(union<AgentId>()),
  handoffs: Annotation<Handoff[]>(concat<Handoff>()),
  rechecks: Annotation<number>(replace<number>(() => 0)),
  recheckTarget: Annotation<AgentId | null>(replace<AgentId | null>(() => null)),
  pendingHandoff: Annotation<HandoffRequest | null>(replace<HandoffRequest | null>(() => null)),
  /** Findings present at the explicit join, recorded as evidence the join ran. */
  joinedFindings: Annotation<number>(replace<number>(() => 0)),
  /** Compact trace entries copied into the persisted report. */
  trace: Annotation<TraceEntry[]>(concat<TraceEntry>()),
  /** Analogues extracted from `find_similar_episodes` tool output. */
  analogues: Annotation<Analogue[]>(concat<Analogue>()),
  /** Citations accepted from grounded search metadata. */
  sources: Annotation<NewsSource[]>(concat<NewsSource>()),
  /** Total numeric claims checked across accepted agent text. */
  groundednessChecked: Annotation<number>(sum()),
  /** Numeric claims that could not be matched to tool output. */
  ungroundedNumbers: Annotation<string[]>(union<string>()),
  risk: Annotation<RiskAssessment | null>(replace<RiskAssessment | null>(() => null)),
  draft: Annotation<ReportDraft | null>(replace<ReportDraft | null>(() => null)),
  degradedFlags: Annotation<string[]>(union<string>()),
  status: Annotation<InvestigationStatus>(replace<InvestigationStatus>(() => 'running')),
});

export type InvestigationStateType = typeof InvestigationState.State;
export type InvestigationStateUpdate = typeof InvestigationState.Update;
