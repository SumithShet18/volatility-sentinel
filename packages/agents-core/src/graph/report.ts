import {
  investigationReportSchema,
  type InvestigationReport,
  type ThresholdProposal,
} from '@volsentry/schemas';
import type { InvestigationStateType } from './state.js';

export interface ReportBuildInput {
  investigationId: string;
  trigger: 'alert' | 'manual';
  createdAt: string;
  state: InvestigationStateType;
  durationMs: number;
  /** Persisted before the report; the report only carries a resolved or pending proposal. */
  thresholdProposal?: ThresholdProposal | null;
}

/**
 * Deterministic monitoring advice. This is deliberately not trading advice:
 * it names what to watch and what evidence is missing, never what to trade.
 */
export function buildRecommendedActions(state: InvestigationStateType): string[] {
  const actions = [
    `Continue monitoring ${state.alert.symbol} volatility, the baseline z-score and the volume ratio.`,
  ];

  if (state.risk !== null && (state.risk.level === 'High' || state.risk.level === 'Critical')) {
    actions.push(
      'Review the stored evidence and the active detector configuration for this episode.',
    );
  }
  if (state.degradedFlags.length > 0) {
    actions.push('Treat this report as degraded and review its flags before relying on it.');
  }
  if (state.sources.length === 0) {
    // Say which of the two happened: the route never ran news intelligence, or
    // it ran and the window held no dated result.
    const newsRan = state.route?.selected.includes('news_intelligence') ?? false;
    actions.push(
      newsRan
        ? 'News intelligence ran and found no dated evidence in the window; do not attribute the move to a catalyst without further evidence.'
        : 'News intelligence was not run for this episode, so no catalyst was checked; do not attribute the move to a catalyst without further evidence.',
    );
  }
  return actions;
}

function totalUsage(state: InvestigationStateType): { tokens: number; costUsd: number } {
  return state.trace.reduce(
    (total, entry) => ({
      tokens: total.tokens + entry.tokens,
      costUsd: total.costUsd + entry.costUsd,
    }),
    { tokens: 0, costUsd: 0 },
  );
}

/**
 * Turns the terminal graph state into the persisted `InvestigationReport`.
 *
 * Every field is copied from state the graph actually produced; nothing is
 * invented. A missing risk, route or draft is a programming error, so the
 * builder fails loudly instead of writing a schema-valid but empty report.
 */
export function buildInvestigationReport(input: ReportBuildInput): InvestigationReport {
  const { state } = input;
  if (state.risk === null) throw new Error('cannot build a report without a risk assessment');
  if (state.route === null) throw new Error('cannot build a report without a route');
  if (state.draft === null) throw new Error('cannot build a report without a reporter draft');

  const usage = totalUsage(state);
  return investigationReportSchema.parse({
    schemaVersion: '1.0',
    investigationId: input.investigationId,
    alertId: state.alert.alertId,
    symbol: state.alert.symbol,
    trigger: input.trigger,
    createdAt: input.createdAt,
    headline: state.draft.headline,
    risk: state.risk,
    executiveSummary: state.draft.executiveSummary,
    findings: state.findings,
    analogues: state.analogues,
    sources: state.sources,
    recommendedActions: buildRecommendedActions(state),
    thresholdProposal: input.thresholdProposal ?? null,
    route: state.route,
    trace: state.trace,
    groundedness: state.draft.groundedness,
    degradedFlags: state.degradedFlags,
    usage,
    durationMs: input.durationMs,
  });
}
