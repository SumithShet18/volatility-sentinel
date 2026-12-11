import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import {
  alertsResponseSchema,
  candlesResponseSchema,
  configResponseSchema,
  healthResponseSchema,
  investigationEventsResponseSchema,
  investigationResponseSchema,
  investigationsResponseSchema,
  liveResponseSchema,
  limitationsResponseSchema,
  pipelineResponseSchema,
  runningInvestigationsResponseSchema,
  thresholdProposalSchema,
  thresholdsResponseSchema,
  volatilityResponseSchema,
  type AlertRow,
  type Candle,
  type ConfigResponse,
  type HealthResponse,
  type InvestigationEventsResponse,
  type InvestigationResponse,
  type InvestigationsResponse,
  type LiveResponse,
  type LimitationsResponse,
  type PipelineResponse,
  type RunningInvestigationsResponse,
  type Source,
  type Symbol,
  type ThresholdsResponse,
  type VolatilityResponse,
} from '@volsentry/schemas';
import { z } from 'zod';
import { ApiError, getJson, postJson, query } from './api';
import { POLL_INTERVALS } from './polling';

export const queryKeys = {
  health: ['health'] as const,
  config: ['config'] as const,
  live: ['live'] as const,
  volatility: (params: object) => ['volatility', params] as const,
  candles: (params: object) => ['candles', params] as const,
  alerts: (params: object) => ['alerts', params] as const,
  investigations: (params: object) => ['investigations', params] as const,
  investigation: (id: string) => ['investigation', id] as const,
  events: (id: string) => ['investigation-events', id] as const,
  thresholds: (params: object) => ['thresholds', params] as const,
  pipeline: ['pipeline'] as const,
};

export function useHealthQuery(): UseQueryResult<HealthResponse> {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => getJson('/healthz', healthResponseSchema, signal),
    refetchInterval: POLL_INTERVALS.health,
  });
}

export function useConfigQuery(): UseQueryResult<ConfigResponse> {
  return useQuery({
    queryKey: queryKeys.config,
    queryFn: ({ signal }) => getJson('/api/config', configResponseSchema, signal),
    refetchInterval: POLL_INTERVALS.config,
    staleTime: 30_000,
  });
}

export function useLiveQuery(): UseQueryResult<LiveResponse> {
  return useQuery({
    queryKey: queryKeys.live,
    queryFn: ({ signal }) => getJson('/api/live', liveResponseSchema, signal),
    refetchInterval: POLL_INTERVALS.live,
  });
}

export interface VolatilityParams {
  symbols?: string;
  from?: string;
  to?: string;
  source?: Source;
  bucket?: number;
  limit?: number;
}

export function useVolatilityQuery(params: VolatilityParams): UseQueryResult<VolatilityResponse> {
  return useQuery({
    queryKey: queryKeys.volatility(params),
    queryFn: ({ signal }) =>
      getJson(`/api/volatility${query(params)}`, volatilityResponseSchema, signal),
    refetchInterval: POLL_INTERVALS.volatility,
  });
}

export interface CandleParams {
  symbol: Symbol;
  from?: string;
  to?: string;
  source?: Source | 'archive';
  limit?: number;
}

export function useCandlesQuery(params: CandleParams): UseQueryResult<{
  symbol: Symbol;
  rows: Candle[];
}> {
  return useQuery({
    queryKey: queryKeys.candles(params),
    queryFn: ({ signal }) => getJson(`/api/candles${query(params)}`, candlesResponseSchema, signal),
    refetchInterval: POLL_INTERVALS.candles,
  });
}

export interface AlertParams {
  symbols?: string;
  type?: string;
  from?: string;
  to?: string;
  source?: Source;
  limit?: number;
  offset?: number;
}

export function useAlertsQuery(params: AlertParams): UseQueryResult<{
  total: number;
  limit: number;
  offset: number;
  rows: AlertRow[];
}> {
  return useQuery({
    queryKey: queryKeys.alerts(params),
    queryFn: ({ signal }) => getJson(`/api/alerts${query(params)}`, alertsResponseSchema, signal),
    refetchInterval: POLL_INTERVALS.alerts,
  });
}

export interface InvestigationListParams {
  symbols?: string;
  limit?: number;
  offset?: number;
}

export function useInvestigationsQuery(
  params: InvestigationListParams,
): UseQueryResult<InvestigationsResponse> {
  return useQuery({
    queryKey: queryKeys.investigations(params),
    queryFn: ({ signal }) =>
      getJson(`/api/investigations${query(params)}`, investigationsResponseSchema, signal),
    refetchInterval: POLL_INTERVALS.investigations,
  });
}

export function useInvestigationQuery(
  id: string | undefined,
): UseQueryResult<InvestigationResponse> {
  return useQuery({
    queryKey: queryKeys.investigation(id ?? ''),
    queryFn: ({ signal }) =>
      getJson(
        `/api/investigations/${encodeURIComponent(id ?? '')}`,
        investigationResponseSchema,
        signal,
      ),
    enabled: Boolean(id),
    refetchInterval: POLL_INTERVALS.investigation,
  });
}

export function useInvestigationEventsQuery(
  id: string | undefined,
): UseQueryResult<InvestigationEventsResponse> {
  return useQuery({
    queryKey: queryKeys.events(id ?? ''),
    queryFn: ({ signal }) =>
      getJson(
        `/api/investigations/${encodeURIComponent(id ?? '')}/events`,
        investigationEventsResponseSchema,
        signal,
      ),
    enabled: Boolean(id),
    refetchInterval: POLL_INTERVALS.events,
  });
}

export function useThresholdsQuery(
  params: { status?: string; limit?: number } = {},
): UseQueryResult<ThresholdsResponse> {
  return useQuery({
    queryKey: queryKeys.thresholds(params),
    queryFn: ({ signal }) =>
      getJson(`/api/thresholds${query(params)}`, thresholdsResponseSchema, signal),
    refetchInterval: POLL_INTERVALS.thresholds,
  });
}

export function usePipelineQuery(): UseQueryResult<PipelineResponse> {
  return useQuery({
    queryKey: queryKeys.pipeline,
    queryFn: ({ signal }) => getJson('/api/pipeline', pipelineResponseSchema, signal),
    refetchInterval: POLL_INTERVALS.pipeline,
  });
}

/**
 * Investigations that are still running. The endpoint reads the stored
 * progress events, so a missing route is treated as "nothing is running"
 * rather than as an error.
 */
export function useRunningInvestigationsQuery(): UseQueryResult<RunningInvestigationsResponse> {
  return useQuery({
    queryKey: ['investigations-running'],
    queryFn: async ({ signal }) => {
      try {
        return await getJson(
          '/api/investigations/running',
          runningInvestigationsResponseSchema,
          signal,
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          return { rows: [] };
        }
        throw error;
      }
    },
    refetchInterval: POLL_INTERVALS.investigations,
  });
}

export function useLimitationsQuery(): UseQueryResult<LimitationsResponse> {
  return useQuery({
    queryKey: ['limitations'],
    queryFn: ({ signal }) => getJson('/api/limitations', limitationsResponseSchema, signal),
    staleTime: 5 * 60_000,
  });
}

const decisionBodySchema = z.object({ decidedBy: z.string().min(1) });

/** Records an operator decision on a threshold proposal. */
export function useDecideProposalMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      decision,
      decidedBy,
      token,
    }: {
      id: string;
      decision: 'approved' | 'rejected';
      decidedBy: string;
      token: string;
    }) => {
      // The API routes are the verbs "approve" and "reject"; the status value
      // is the past tense.
      const action = decision === 'approved' ? 'approve' : 'reject';
      return postJson(
        `/api/admin/threshold-proposals/${encodeURIComponent(id)}/${action}`,
        thresholdProposalSchema,
        decisionBodySchema.parse({ decidedBy }),
        token,
      );
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['thresholds'] });
      void client.invalidateQueries({ queryKey: ['investigation'] });
    },
  });
}

const manualInvestigationSchema = z.object({
  requestId: z.string(),
  alertId: z.string(),
  alertType: z.string(),
  symbol: z.string(),
  requestedBy: z.string(),
  requestedAt: z.string(),
  trigger: z.literal('manual'),
  source: z.string(),
});

/** Queues a manual investigation for a stored alert. */
export function useManualInvestigationMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      alertId,
      requestedBy,
      token,
    }: {
      alertId: string;
      requestedBy: string;
      token: string;
    }) =>
      postJson(
        '/api/admin/investigations',
        manualInvestigationSchema,
        { alertId, requestedBy },
        token,
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['investigations'] });
    },
  });
}
