import { tool as aiTool, type ToolSet } from 'ai';
import type { AgentId } from '@volsentry/schemas';
import {
  executeTool,
  type ErasedTool,
  type ExecuteToolOptions,
  type ToolContext,
  type ToolName,
} from './types.js';
import { getAlertContextTool } from './alert-context.js';
import { getDetectorSnapshotTool } from './detector-snapshot.js';
import { getVolStatsTool } from './vol-stats.js';
import { getBaselineDistributionTool } from './baseline.js';
import { getRecentAlertsTool } from './recent-alerts.js';
import { getReturnsMultiHorizonTool } from './returns.js';
import { getVolumeSurgeTool } from './volume.js';
import { getCrossAssetCorrelationTool } from './correlation.js';
import { findSimilarEpisodesTool } from './analogues.js';
import { recallPastInvestigationsTool } from './recall.js';
import { groundedNewsSearchTool } from './news.js';
import { riskScoreTool } from './risk.js';
import { getThresholdConfigTool } from './thresholds.js';

export * from './types.js';
export * from './stats.js';
export * from './db.js';
export {
  getAlertContextTool,
  getDetectorSnapshotTool,
  getVolStatsTool,
  getBaselineDistributionTool,
  getRecentAlertsTool,
  getReturnsMultiHorizonTool,
  getVolumeSurgeTool,
  getCrossAssetCorrelationTool,
  findSimilarEpisodesTool,
  recallPastInvestigationsTool,
  groundedNewsSearchTool,
  riskScoreTool,
  getThresholdConfigTool,
};
export { sanitiseExternalText } from './news.js';

export const toolRegistry: Record<ToolName, ErasedTool> = {
  get_alert_context: getAlertContextTool,
  get_detector_snapshot: getDetectorSnapshotTool,
  get_vol_stats: getVolStatsTool,
  get_baseline_distribution: getBaselineDistributionTool,
  get_recent_alerts: getRecentAlertsTool,
  get_returns_multi_horizon: getReturnsMultiHorizonTool,
  get_volume_surge: getVolumeSurgeTool,
  get_cross_asset_correlation: getCrossAssetCorrelationTool,
  find_similar_episodes: findSimilarEpisodesTool,
  recall_past_investigations: recallPastInvestigationsTool,
  grounded_news_search: groundedNewsSearchTool,
  risk_score: riskScoreTool,
  get_threshold_config: getThresholdConfigTool,
};

/** Which tools each specialist may select, per section 7.2. */
export const agentToolNames: Record<AgentId, ToolName[]> = {
  supervisor: ['get_alert_context', 'get_detector_snapshot', 'get_threshold_config'],
  anomaly_investigator: ['get_vol_stats', 'get_baseline_distribution', 'get_recent_alerts'],
  market_analyst: ['get_returns_multi_horizon', 'get_volume_surge', 'get_cross_asset_correlation'],
  historical_analogue: ['find_similar_episodes', 'recall_past_investigations'],
  news_intelligence: ['grounded_news_search'],
  risk_assessor: ['risk_score', 'get_threshold_config'],
  reporter: [],
  verifier: [],
};

export function toolsForAgent(agent: AgentId): ErasedTool[] {
  return agentToolNames[agent].map((name) => toolRegistry[name]);
}

export interface AiToolOptions extends ExecuteToolOptions {
  /** Called after every invocation so the node can record the trace row. */
  onExecution?: (execution: Awaited<ReturnType<typeof executeTool>>) => void;
}

/**
 * Wraps the deterministic tools as AI SDK tools. A failed tool throws so the
 * SDK records a tool error for the model instead of silently returning a
 * malformed output as data.
 */
export function createAiTools(
  tools: readonly ErasedTool[],
  ctx: ToolContext,
  options: AiToolOptions = {},
): ToolSet {
  const set: ToolSet = {};
  for (const definition of tools) {
    set[definition.name] = aiTool({
      description: definition.description,
      inputSchema: definition.inputSchema,
      execute: async (input: unknown, call?: { toolCallId?: string }) => {
        const execution = await executeTool(definition, input, ctx, {
          ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
          ...(options.clock === undefined ? {} : { clock: options.clock }),
          ...(call?.toolCallId === undefined
            ? options.newCallId === undefined
              ? {}
              : { newCallId: options.newCallId }
            : { newCallId: () => call.toolCallId! }),
        });
        options.onExecution?.(execution);
        if (!execution.ok) {
          throw new Error(execution.error ?? `${definition.name} failed`);
        }
        return execution.output;
      },
    });
  }
  return set;
}
