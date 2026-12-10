export type Symbol = 'BTCUSDT' | 'ETHUSDT' | 'SOLUSDT';
export type Tier = 'Normal' | 'Elevated' | 'High';
export type Source = 'live' | 'replay';
export type CandleSource = Source | 'archive';

export interface Health {
  status: 'ok' | 'degraded';
  replay: boolean;
  database: 'ok' | 'unavailable';
  kafka: 'ok' | 'unavailable';
  sseClients: number;
}

export interface PublicConfig {
  app: { name: string; env: string };
  symbols: Symbol[];
  replay: boolean;
  configVersion: string;
  detector: Record<string, unknown>;
}

export interface VolatilityPoint {
  symbol: Symbol;
  ts: string;
  close: number;
  vol5m: number | null;
  vol15m: number | null;
  vol1h: number | null;
  vol24h: number | null;
  ewma: number | null;
  parkinson: number | null;
  volumeRatio: number | null;
  baselineMean: number | null;
  baselineStd: number | null;
  z: number | null;
  percentile: number | null;
  tier: Tier;
  inEpisode: boolean;
  warmingUp: boolean;
  gapMinutes: number;
  source: Source;
}

export interface AlertRow {
  alertId: string;
  symbol: Symbol;
  type: 'open' | 'escalate' | 'close';
  tier: Tier;
  episodeStart: string;
  ts: string;
  vol15m: number;
  baselineMean: number | null;
  baselineStd: number | null;
  z: number | null;
  reason: string;
  configVersion: string;
  detectorVersion: string;
  source: Source;
}

export interface LiveResponse {
  serverTime: string;
  symbols: Symbol[];
  latest: VolatilityPoint[];
  alerts: AlertRow[];
}

export interface Candle {
  symbol: Symbol;
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
  trades: number;
  source: CandleSource;
}

export interface Episode {
  alertId: string;
  symbol: Symbol;
  tier: Tier;
  maxTier: Tier;
  startedAt: string;
  lastAlertAt: string;
  closedAt: string | null;
  source: Source;
}

export interface InvestigationSummary {
  investigationId: string;
  alertId: string;
  symbol: Symbol;
  createdAt: string;
  riskLevel: 'Low' | 'Medium' | 'High' | 'Critical';
  riskScore: number;
  headline: string;
}

export interface AgentPlan {
  planId: string;
  investigationId: string;
  createdAt: string;
  revision: number;
  selectedBy: 'policy' | 'supervisor' | 'revision';
  goals: Array<{
    id: string;
    description: string;
    priority: number;
    status: 'planned' | 'completed' | 'skipped' | 'degraded';
  }>;
  specialists: string[];
  rationale: string;
  policyVersion: string;
}

export interface ToolInvocation {
  toolCallId: string;
  name: string;
  args: Record<string, unknown>;
  output?: unknown;
  outputHash: string;
  latencyMs: number;
  ok: boolean;
  error?: string;
}

export interface AgentTrace {
  traceId: string;
  investigationId: string;
  agent: string;
  node: string;
  startedAt: string;
  durationMs: number;
  status: 'completed' | 'skipped' | 'degraded' | 'failed';
  toolCalls: ToolInvocation[];
  llmCalls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  degraded: boolean;
  provider?: string;
  model?: string;
  error?: string;
}

export interface Handoff {
  handoffId: string;
  investigationId: string;
  fromAgent: string;
  toAgent: string;
  reason: string;
  depth: number;
  status: 'requested' | 'accepted' | 'completed' | 'rejected';
  createdAt: string;
}

export interface InvestigationDetail {
  source: Source;
  insertedAt: string;
  report: {
    schemaVersion: '1.0';
    investigationId: string;
    alertId: string;
    symbol: Symbol;
    trigger: 'alert' | 'manual';
    createdAt: string;
    headline: string;
    risk: {
      level: 'Low' | 'Medium' | 'High' | 'Critical';
      score: number;
      deterministic: number;
      adjustment: number;
      justification: string;
    };
    executiveSummary: string;
    findings: Array<{
      agent: string;
      summary: string;
      confidence: number;
      evidence: Array<{ tool: string; claim: string; value?: unknown }>;
      toolCalls: Array<{
        name: string;
        args: Record<string, unknown>;
        outputHash: string;
        latencyMs: number;
        ok: boolean;
        error?: string;
      }>;
    }>;
    analogues: Array<{
      episodeId: string;
      symbol?: string;
      start: string;
      distance: number;
      forwardReturns: { h1: number | null; h4: number | null; h24: number | null };
    }>;
    sources: Array<{ title: string; url: string; publishedAt?: string }>;
    recommendedActions: string[];
    thresholdProposal: ThresholdProposal | null;
    route: {
      mandatory: string[];
      selected: string[];
      llmAdditions: string[];
      shortCircuited: boolean;
      rechecks: number;
    };
    trace: Array<{
      node: string;
      startedAt: string;
      durationMs: number;
      status: 'completed' | 'skipped' | 'degraded' | 'failed';
      toolCalls: number;
      tokens: number;
      costUsd: number;
    }>;
    groundedness: { score: number; checkedNumbers: number; ungroundedNumbers: string[] };
    degradedFlags: string[];
    usage: { tokens: number; costUsd: number };
    durationMs: number;
  };
  plan: AgentPlan | null;
  plans: AgentPlan[];
  traces: AgentTrace[];
  handoffs: Handoff[];
  proposal: ThresholdProposal | null;
}

export interface ThresholdProposal {
  id: string;
  investigationId: string;
  createdAt: string;
  baseConfigVersion: string;
  proposed: {
    elevatedZ: number;
    highZ: number;
    exitZ: number;
    cooldownMinutes: number;
  };
  rationale: string;
  evidence: string[];
  status: 'pending' | 'approved' | 'rejected';
  decidedAt: string | null;
  decidedBy: string | null;
}

export interface Thresholds {
  configVersion: string;
  detector: {
    elevatedZ: number;
    highZ: number;
    exitZ: number;
    cooldownMinutes: number;
    baselineWindowMinutes: number;
    baselineGridMinutes: number;
    baselinePoints: number;
    minBaselinePoints: number;
    ewmaLambda: number;
  };
  proposals: ThresholdProposal[];
}

export interface PipelineSnapshot {
  generatedAt: string;
  database: { status: 'ok' | 'unavailable'; latencyMs: number | null };
  broker: { status: 'ok' | 'unavailable'; brokers: string[]; error: string | null };
  groups: Array<{
    groupId: string;
    state: string;
    members: number;
    totalLag: number | null;
    partitions: Array<{
      topic: string;
      partition: number;
      committed: number | null;
      logEnd: number | null;
      lag: number | null;
    }>;
    error?: string;
  }>;
  topics: Array<{ topic: string; partitions: number; messages: number }>;
  services: Array<{
    name: string;
    url: string;
    status: 'ok' | 'unavailable';
    latencyMs: number | null;
    detail: Record<string, unknown> | null;
  }>;
  freshness: Array<{
    symbol: Symbol;
    latestVolatility: string | null;
    latestCandle: string | null;
    latestAlert: string | null;
    volatilityRows: number;
    candleRows: number;
    alertRows: number;
  }>;
}

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    signal,
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = (await response.json()) as { error?: string; detail?: string };
      detail = body.detail ?? body.error ?? detail;
    } catch {
      // Response was not JSON; keep the status text.
    }
    throw new ApiError(detail, response.status);
  }
  return (await response.json()) as T;
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const serialised = search.toString();
  return serialised ? `?${serialised}` : '';
}

export interface CandleQuery {
  symbol: Symbol;
  from?: string;
  to?: string;
  source?: CandleSource;
  limit?: number;
}

export const api = {
  base: API_BASE || window.location.origin,
  health: (signal?: AbortSignal) => request<Health>('/healthz', signal),
  config: (signal?: AbortSignal) => request<PublicConfig>('/api/config', signal),
  live: (symbols?: string, signal?: AbortSignal) =>
    request<LiveResponse>(`/api/live${query({ symbols })}`, signal),
  volatility: (
    params: {
      symbols?: string;
      from?: string;
      to?: string;
      source?: Source;
      bucket?: number;
      limit?: number;
    },
    signal?: AbortSignal,
  ) =>
    request<{ bucketMinutes: number; rows: VolatilityPoint[] }>(
      `/api/volatility${query(params)}`,
      signal,
    ),
  candles: (params: CandleQuery, signal?: AbortSignal) =>
    request<{ symbol: Symbol; rows: Candle[] }>(`/api/candles${query({ ...params })}`, signal),
  alerts: (
    params: {
      symbols?: string;
      type?: string;
      from?: string;
      to?: string;
      source?: Source;
      limit?: number;
      offset?: number;
    },
    signal?: AbortSignal,
  ) =>
    request<{ total: number; limit: number; offset: number; rows: AlertRow[] }>(
      `/api/alerts${query(params)}`,
      signal,
    ),
  episodes: (
    params: {
      symbols?: string;
      from?: string;
      to?: string;
      source?: Source;
      limit?: number;
      offset?: number;
    },
    signal?: AbortSignal,
  ) =>
    request<{ total: number; limit: number; offset: number; rows: Episode[] }>(
      `/api/episodes${query(params)}`,
      signal,
    ),
  investigations: (
    params: { symbols?: string; limit?: number; offset?: number },
    signal?: AbortSignal,
  ) =>
    request<{
      total: number;
      limit: number;
      offset: number;
      rows: InvestigationSummary[];
    }>(`/api/investigations${query(params)}`, signal),
  investigation: (id: string, signal?: AbortSignal) =>
    request<InvestigationDetail>(`/api/investigations/${encodeURIComponent(id)}`, signal),
  thresholds: (params: { status?: string; limit?: number } = {}, signal?: AbortSignal) =>
    request<Thresholds>(`/api/thresholds${query(params)}`, signal),
  pipeline: (signal?: AbortSignal) => request<PipelineSnapshot>('/api/pipeline', signal),
  streamUrl: (channels: string[], symbols?: string) =>
    `${API_BASE}/api/stream${query({ channels: channels.join(','), symbols })}`,
};
