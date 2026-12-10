import {
  agentPlanSchema,
  agentTraceSchema,
  handoffSchema,
  investigationEventSchema,
  investigationReportSchema,
  thresholdProposalSchema,
  type AlertEvent,
  type InvestigationEventType,
  type InvestigationRequest,
  type Source,
  type Symbol,
  type Tier,
} from '@volsentry/schemas';
import type { z } from 'zod';
import type {
  alertsQuerySchema,
  candleSchema,
  candlesQuerySchema,
  episodesQuerySchema,
  investigationResponseSchema,
  investigationsQuerySchema,
  proposalsQuerySchema,
  volatilityPointSchema,
} from './schemas.js';

export interface Queryable {
  query<T = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: T[] }>;
}

type VolatilityPoint = z.infer<typeof volatilityPointSchema>;
type Candle = z.infer<typeof candleSchema>;

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return new Date(value).toISOString();
  throw new Error(`Unexpected timestamp value: ${String(value)}`);
}

function toIsoOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : toIso(value);
}

function num(value: unknown): number {
  return Number(value);
}

function numOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

export interface VolatilityDbRow {
  symbol: Symbol;
  ts: Date | string;
  close: number | string;
  vol_5m: number | string | null;
  vol_15m: number | string | null;
  vol_1h: number | string | null;
  vol_24h: number | string | null;
  ewma: number | string | null;
  parkinson: number | string | null;
  volume_ratio: number | string | null;
  baseline_mean: number | string | null;
  baseline_std: number | string | null;
  z: number | string | null;
  percentile: number | string | null;
  tier: Tier;
  in_episode: boolean;
  warming_up: boolean;
  gap_minutes: number | string;
  source: Source;
}

export function mapVolatilityPoint(row: VolatilityDbRow): VolatilityPoint {
  return {
    symbol: row.symbol,
    ts: toIso(row.ts),
    close: num(row.close),
    vol5m: numOrNull(row.vol_5m),
    vol15m: numOrNull(row.vol_15m),
    vol1h: numOrNull(row.vol_1h),
    vol24h: numOrNull(row.vol_24h),
    ewma: numOrNull(row.ewma),
    parkinson: numOrNull(row.parkinson),
    volumeRatio: numOrNull(row.volume_ratio),
    baselineMean: numOrNull(row.baseline_mean),
    baselineStd: numOrNull(row.baseline_std),
    z: numOrNull(row.z),
    percentile: numOrNull(row.percentile),
    tier: row.tier,
    inEpisode: row.in_episode,
    warmingUp: row.warming_up,
    gapMinutes: num(row.gap_minutes),
    source: row.source,
  };
}

const VOLATILITY_POINT_COLUMNS = `
  symbol, ts, close,
  vol_5m, vol_15m, vol_1h, vol_24h,
  ewma, parkinson, volume_ratio,
  baseline_mean, baseline_std, z, percentile,
  tier, in_episode, warming_up, gap_minutes, source
`;

export interface VolatilityFilters {
  symbols: readonly Symbol[] | null;
  from: Date | null;
  to: Date | null;
  source: Source | null;
}

function filterValues(filters: VolatilityFilters): unknown[] {
  return [
    filters.symbols,
    filters.from?.toISOString() ?? null,
    filters.to?.toISOString() ?? null,
    filters.source,
  ];
}

const VOLATILITY_WHERE = `
  WHERE ($1::text[] IS NULL OR symbol = ANY($1::text[]))
    AND ($2::timestamptz IS NULL OR ts >= $2::timestamptz)
    AND ($3::timestamptz IS NULL OR ts <= $3::timestamptz)
    AND ($4::text IS NULL OR source = $4::text)
`;

export async function readVolatility(
  db: Queryable,
  filters: VolatilityFilters,
  bucketMinutes: number,
  limit: number,
): Promise<VolatilityPoint[]> {
  if (bucketMinutes <= 1) {
    const result = await db.query<VolatilityDbRow>(
      `SELECT ${VOLATILITY_POINT_COLUMNS} FROM volatility ${VOLATILITY_WHERE} ORDER BY ts DESC LIMIT $5`,
      [...filterValues(filters), limit],
    );
    return result.rows.reverse().map(mapVolatilityPoint);
  }

  const result = await db.query<VolatilityDbRow>(
    `SELECT
       symbol,
       time_bucket(make_interval(mins => $5::int), ts) AS ts,
       (array_agg(close ORDER BY ts DESC))[1] AS close,
       avg(vol_5m) AS vol_5m,
       avg(vol_15m) AS vol_15m,
       avg(vol_1h) AS vol_1h,
       avg(vol_24h) AS vol_24h,
       avg(ewma) AS ewma,
       avg(parkinson) AS parkinson,
       avg(volume_ratio) AS volume_ratio,
       avg(baseline_mean) AS baseline_mean,
       avg(baseline_std) AS baseline_std,
       avg(z) AS z,
       max(percentile) AS percentile,
       CASE max(CASE tier WHEN 'High' THEN 3 WHEN 'Elevated' THEN 2 ELSE 1 END)
         WHEN 3 THEN 'High'
         WHEN 2 THEN 'Elevated'
         ELSE 'Normal'
       END AS tier,
       bool_or(in_episode) AS in_episode,
       bool_or(warming_up) AS warming_up,
       max(gap_minutes) AS gap_minutes,
       max(source) AS source
     FROM volatility ${VOLATILITY_WHERE}
     GROUP BY symbol, ts
     ORDER BY ts DESC
     LIMIT $6`,
    [...filterValues(filters), bucketMinutes, limit],
  );
  return result.rows.reverse().map(mapVolatilityPoint);
}

export async function readLatestVolatility(
  db: Queryable,
  symbols: readonly Symbol[],
): Promise<VolatilityPoint[]> {
  const result = await db.query<VolatilityDbRow>(
    `SELECT DISTINCT ON (symbol) ${VOLATILITY_POINT_COLUMNS}
     FROM volatility
     WHERE symbol = ANY($1::text[])
     ORDER BY symbol, ts DESC`,
    [symbols],
  );
  return result.rows.map(mapVolatilityPoint);
}

export interface CandleDbRow {
  symbol: Symbol;
  open_time: string | number;
  close_time: string | number;
  open: number | string;
  high: number | string;
  low: number | string;
  close: number | string;
  volume: number | string;
  quote_volume: number | string;
  trades: number | string;
  source: Candle['source'];
}

export function mapCandle(row: CandleDbRow): Candle {
  return {
    symbol: row.symbol,
    openTime: num(row.open_time),
    closeTime: num(row.close_time),
    open: num(row.open),
    high: num(row.high),
    low: num(row.low),
    close: num(row.close),
    volume: num(row.volume),
    quoteVolume: num(row.quote_volume),
    trades: num(row.trades),
    source: row.source,
  };
}

export async function readCandles(
  db: Queryable,
  query: Pick<z.infer<typeof candlesQuerySchema>, 'symbol' | 'limit'> & {
    from: Date | null;
    to: Date | null;
    source: Candle['source'] | null;
  },
): Promise<Candle[]> {
  const result = await db.query<CandleDbRow>(
    `SELECT symbol, open_time, close_time, open, high, low, close,
            volume, quote_volume, trades, source
     FROM candles
     WHERE symbol = $1
       AND ($2::timestamptz IS NULL OR ts >= $2::timestamptz)
       AND ($3::timestamptz IS NULL OR ts <= $3::timestamptz)
       AND ($4::text IS NULL OR source = $4::text)
     ORDER BY ts ASC
     LIMIT $5`,
    [
      query.symbol,
      query.from?.toISOString() ?? null,
      query.to?.toISOString() ?? null,
      query.source,
      query.limit,
    ],
  );
  return result.rows.map(mapCandle);
}

export interface AlertDbRow {
  alert_id: string;
  type: AlertEvent['type'];
  symbol: Symbol;
  tier: Tier;
  episode_start: Date | string;
  ts: Date | string;
  vol_15m: number | string;
  baseline_mean: number | string | null;
  baseline_std: number | string | null;
  z: number | string | null;
  reason: string;
  config_version: string;
  detector_version: string;
  source: Source;
  total?: string | number;
}

export function mapAlert(row: AlertDbRow): AlertEvent {
  return {
    alertId: row.alert_id,
    symbol: row.symbol,
    type: row.type,
    tier: row.tier,
    episodeStart: toIso(row.episode_start),
    ts: toIso(row.ts),
    vol15m: num(row.vol_15m),
    baselineMean: numOrNull(row.baseline_mean),
    baselineStd: numOrNull(row.baseline_std),
    z: numOrNull(row.z),
    reason: row.reason,
    configVersion: row.config_version,
    detectorVersion: row.detector_version,
    source: row.source,
  };
}

export async function readAlerts(
  db: Queryable,
  query: Pick<z.infer<typeof alertsQuerySchema>, 'type' | 'limit' | 'offset'> & {
    symbols: readonly Symbol[] | null;
    from: Date | null;
    to: Date | null;
    source: Source | null;
  },
): Promise<{ total: number; rows: AlertEvent[] }> {
  const result = await db.query<AlertDbRow>(
    `SELECT alert_id, type, symbol, tier, episode_start, ts,
            vol_15m, baseline_mean, baseline_std, z, reason,
            config_version, detector_version, source,
            count(*) OVER() AS total
     FROM alerts
     WHERE ($1::text[] IS NULL OR symbol = ANY($1::text[]))
       AND ($2::timestamptz IS NULL OR ts >= $2::timestamptz)
       AND ($3::timestamptz IS NULL OR ts <= $3::timestamptz)
       AND ($4::text IS NULL OR source = $4::text)
       AND ($5::text IS NULL OR type = $5::text)
     ORDER BY ts DESC
     LIMIT $6 OFFSET $7`,
    [
      query.symbols,
      query.from?.toISOString() ?? null,
      query.to?.toISOString() ?? null,
      query.source,
      query.type ?? null,
      query.limit,
      query.offset,
    ],
  );

  return {
    total: result.rows.length > 0 ? num(result.rows[0]?.total ?? 0) : 0,
    rows: result.rows.map(mapAlert),
  };
}

export async function findAlertById(db: Queryable, alertId: string): Promise<AlertEvent | null> {
  const result = await db.query<AlertDbRow>(
    `SELECT alert_id, type, symbol, tier, episode_start, ts,
            vol_15m, baseline_mean, baseline_std, z, reason,
            config_version, detector_version, source
       FROM alerts
      WHERE alert_id = $1
      ORDER BY ts DESC
      LIMIT 1`,
    [alertId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapAlert(row);
}

export async function readRecentAlerts(
  db: Queryable,
  symbols: readonly Symbol[],
  limit: number,
): Promise<AlertEvent[]> {
  const result = await db.query<AlertDbRow>(
    `SELECT alert_id, type, symbol, tier, episode_start, ts,
            vol_15m, baseline_mean, baseline_std, z, reason,
            config_version, detector_version, source
     FROM alerts
     WHERE symbol = ANY($1::text[])
     ORDER BY ts DESC
     LIMIT $2`,
    [symbols, limit],
  );
  return result.rows.map(mapAlert);
}

export interface EpisodeDbRow {
  alert_id: string;
  symbol: Symbol;
  tier: Tier;
  max_tier: Tier;
  started_at: Date | string;
  last_alert_at: Date | string;
  closed_at: Date | string | null;
  source: Source;
  total?: string | number;
}

export function mapEpisode(row: EpisodeDbRow) {
  return {
    alertId: row.alert_id,
    symbol: row.symbol,
    tier: row.tier,
    maxTier: row.max_tier,
    startedAt: toIso(row.started_at),
    lastAlertAt: toIso(row.last_alert_at),
    closedAt: toIsoOrNull(row.closed_at),
    source: row.source,
  };
}

export async function readEpisodes(
  db: Queryable,
  query: Pick<z.infer<typeof episodesQuerySchema>, 'limit' | 'offset'> & {
    symbols: readonly Symbol[] | null;
    from: Date | null;
    to: Date | null;
    source: Source | null;
  },
): Promise<{ total: number; rows: ReturnType<typeof mapEpisode>[] }> {
  const result = await db.query<EpisodeDbRow>(
    `SELECT alert_id, symbol, tier, max_tier, started_at, last_alert_at, closed_at, source,
            count(*) OVER() AS total
     FROM episodes
     WHERE ($1::text[] IS NULL OR symbol = ANY($1::text[]))
       AND ($2::timestamptz IS NULL OR started_at >= $2::timestamptz)
       AND ($3::timestamptz IS NULL OR started_at <= $3::timestamptz)
       AND ($4::text IS NULL OR source = $4::text)
     ORDER BY started_at DESC
     LIMIT $5 OFFSET $6`,
    [
      query.symbols,
      query.from?.toISOString() ?? null,
      query.to?.toISOString() ?? null,
      query.source,
      query.limit,
      query.offset,
    ],
  );

  return {
    total: result.rows.length > 0 ? num(result.rows[0]?.total ?? 0) : 0,
    rows: result.rows.map(mapEpisode),
  };
}

export interface InvestigationRow {
  investigation_id: string;
  alert_id: string;
  symbol: Symbol;
  created_at: Date | string;
  risk_level: string;
  risk_score: number | string;
  headline: string;
  source: Source;
  inserted_at: Date | string;
  report?: unknown;
  total?: string | number;
  agent_count?: number | string;
  degraded?: boolean;
}

export function mapInvestigationSummary(row: InvestigationRow) {
  return {
    investigationId: row.investigation_id,
    alertId: row.alert_id,
    symbol: row.symbol,
    createdAt: toIso(row.created_at),
    riskLevel: row.risk_level,
    riskScore: num(row.risk_score),
    headline: row.headline,
    source: row.source,
    agentCount: num(row.agent_count ?? 0),
    degraded: row.degraded === true,
  };
}

export async function readInvestigations(
  db: Queryable,
  query: Pick<z.infer<typeof investigationsQuerySchema>, 'limit' | 'offset'> & {
    symbols: readonly Symbol[] | null;
  },
): Promise<{ total: number; rows: ReturnType<typeof mapInvestigationSummary>[] }> {
  const result = await db.query<InvestigationRow>(
    `SELECT investigation_id, alert_id, symbol, created_at,
            risk_level, risk_score, headline, source,
            jsonb_array_length(report->'findings') AS agent_count,
            (report->'degradedFlags') <> '[]'::jsonb AS degraded,
            count(*) OVER() AS total
     FROM investigations
     WHERE ($1::text[] IS NULL OR symbol = ANY($1::text[]))
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    [query.symbols, query.limit, query.offset],
  );

  return {
    total: result.rows.length > 0 ? num(result.rows[0]?.total ?? 0) : 0,
    rows: result.rows.map(mapInvestigationSummary),
  };
}

export interface InvestigationEventRow {
  event_id: number | string;
  investigation_id: string;
  seq: number | string;
  event_type: InvestigationEventType;
  node: string | null;
  summary: string;
  payload: Record<string, unknown>;
  ts: Date | string;
}

/**
 * Maps a stored progress event onto the public shape. The alert id, the asset
 * and the stage travel in the payload, because they are the same for every
 * event of one investigation and repeating them per row would be noise.
 */
export function mapInvestigationEvent(row: InvestigationEventRow) {
  const payload = row.payload ?? {};
  return investigationEventSchema.parse({
    investigationId: row.investigation_id,
    alertId: typeof payload.alertId === 'string' ? payload.alertId : row.investigation_id,
    symbol: typeof payload.symbol === 'string' ? payload.symbol : 'BTCUSDT',
    seq: num(row.seq),
    type: row.event_type,
    stage: typeof payload.stage === 'string' ? payload.stage : 'planned',
    node: row.node,
    summary: row.summary,
    payload,
    degraded: payload.degraded === true,
    ts: toIso(row.ts),
  });
}

/** The stored progress events of one investigation, oldest first. */
export async function readInvestigationEvents(
  db: Queryable,
  investigationId: string,
): Promise<ReturnType<typeof mapInvestigationEvent>[]> {
  const result = await db.query<InvestigationEventRow>(
    `SELECT event_id, investigation_id, seq, event_type, node, summary, payload, ts
       FROM investigation_events
      WHERE investigation_id = $1
      ORDER BY seq ASC`,
    [investigationId],
  );
  return result.rows.map(mapInvestigationEvent);
}

/**
 * The events the SSE stream missed while a client was disconnected. The
 * cursor is the global event id, so a reconnect resumes exactly where the
 * client stopped.
 */
export async function readInvestigationEventsAfter(
  db: Queryable,
  afterEventId: number,
  limit = 500,
): Promise<Array<{ eventId: number; event: ReturnType<typeof mapInvestigationEvent> }>> {
  const result = await db.query<InvestigationEventRow>(
    `SELECT event_id, investigation_id, seq, event_type, node, summary, payload, ts
       FROM investigation_events
      WHERE event_id > $1
      ORDER BY event_id ASC
      LIMIT $2`,
    [afterEventId, limit],
  );
  return result.rows.map((row) => ({
    eventId: num(row.event_id),
    event: mapInvestigationEvent(row),
  }));
}

export interface RunningInvestigationRow {
  investigation_id: string;
  alert_id: string | null;
  symbol: string | null;
  started_at: Date | string;
  stage: string | null;
  summary: string | null;
}

/**
 * The investigations that have started and have not finished. The list is
 * derived from the stored events, so nothing is shown that the agents service
 * did not actually record.
 */
export async function readRunningInvestigations(
  db: Queryable,
  staleAfterMs: number,
): Promise<
  Array<{
    investigationId: string;
    alertId: string;
    symbol: Symbol;
    startedAt: string;
    stage: string;
    summary: string;
  }>
> {
  const result = await db.query<RunningInvestigationRow>(
    `WITH latest AS (
       SELECT DISTINCT ON (investigation_id)
              investigation_id, seq, event_type, node, summary, payload, ts
         FROM investigation_events
        ORDER BY investigation_id, seq DESC
     )
     SELECT started.investigation_id,
            started.payload->>'alertId' AS alert_id,
            started.payload->>'symbol' AS symbol,
            started.ts AS started_at,
            latest.payload->>'stage' AS stage,
            latest.summary AS summary
       FROM investigation_events AS started
       JOIN latest ON latest.investigation_id = started.investigation_id
      WHERE started.seq = 0
        AND latest.event_type NOT IN ('completed', 'failed')
        AND started.payload->>'symbol' IS NOT NULL
        AND latest.ts > now() - ($1::bigint * interval '1 millisecond')
      ORDER BY started.ts DESC
      LIMIT 50`,
    [staleAfterMs],
  );
  return result.rows
    .filter((row) => row.symbol !== null)
    .map((row) => ({
      investigationId: row.investigation_id,
      alertId: row.alert_id ?? row.investigation_id,
      symbol: row.symbol as Symbol,
      startedAt: toIso(row.started_at),
      stage: row.stage ?? 'planned',
      summary: row.summary ?? 'The investigation is running.',
    }));
}

export interface AgentPlanRow {
  plan_id: string;
  investigation_id: string;
  created_at: Date | string;
  revision: number | string;
  selected_by: 'policy' | 'supervisor' | 'revision';
  goals: unknown;
  specialists: unknown;
  rationale: string;
  policy_version: string;
}
export function mapAgentPlan(row: AgentPlanRow) {
  return agentPlanSchema.parse({
    planId: row.plan_id,
    investigationId: row.investigation_id,
    createdAt: toIso(row.created_at),
    revision: num(row.revision),
    selectedBy: row.selected_by,
    goals: row.goals,
    specialists: row.specialists,
    rationale: row.rationale,
    policyVersion: row.policy_version,
  });
}

export interface AgentTraceRow {
  trace_id: string;
  investigation_id: string;
  agent: string;
  node: string;
  started_at: Date | string;
  duration_ms: number | string;
  status: 'completed' | 'skipped' | 'degraded' | 'failed';
  tool_calls: unknown;
  llm_calls: number | string;
  input_tokens: number | string;
  output_tokens: number | string;
  cost_usd: number | string;
  degraded: boolean;
  provider: string | null;
  model: string | null;
  error: string | null;
}

export function mapAgentTrace(row: AgentTraceRow) {
  return agentTraceSchema.parse({
    traceId: row.trace_id,
    investigationId: row.investigation_id,
    agent: row.agent,
    node: row.node,
    startedAt: toIso(row.started_at),
    durationMs: num(row.duration_ms),
    status: row.status,
    toolCalls: row.tool_calls,
    llmCalls: num(row.llm_calls),
    inputTokens: num(row.input_tokens),
    outputTokens: num(row.output_tokens),
    costUsd: num(row.cost_usd),
    degraded: row.degraded,
    provider: row.provider ?? undefined,
    model: row.model ?? undefined,
    error: row.error ?? undefined,
  });
}

export interface HandoffRow {
  handoff_id: string;
  investigation_id: string;
  from_agent: string;
  to_agent: string;
  reason: string;
  depth: number | string;
  status: 'requested' | 'accepted' | 'completed' | 'rejected';
  created_at: Date | string;
}

export function mapHandoff(row: HandoffRow) {
  return handoffSchema.parse({
    handoffId: row.handoff_id,
    investigationId: row.investigation_id,
    fromAgent: row.from_agent,
    toAgent: row.to_agent,
    reason: row.reason,
    depth: num(row.depth),
    status: row.status,
    createdAt: toIso(row.created_at),
  });
}

export async function readInvestigation(
  db: Queryable,
  id: string,
): Promise<z.infer<typeof investigationResponseSchema> | null> {
  const [investigation, plans, traces, handoffs, proposals] = await Promise.all([
    db.query<InvestigationRow>(
      `SELECT report, source, inserted_at
       FROM investigations
       WHERE investigation_id = $1`,
      [id],
    ),
    db.query<AgentPlanRow>(
      `SELECT plan_id, investigation_id, created_at, revision, selected_by,
              goals, specialists, rationale, policy_version
       FROM agent_plans
       WHERE investigation_id = $1
       ORDER BY revision DESC`,
      [id],
    ),
    db.query<AgentTraceRow>(
      `SELECT trace_id, investigation_id, agent, node, started_at, duration_ms,
              status, tool_calls, llm_calls, input_tokens, output_tokens,
              cost_usd, degraded, provider, model, error
       FROM agent_traces
       WHERE investigation_id = $1
       ORDER BY started_at ASC`,
      [id],
    ),
    db.query<HandoffRow>(
      `SELECT handoff_id, investigation_id, from_agent, to_agent, reason,
              depth, status, created_at
       FROM handoffs
       WHERE investigation_id = $1
       ORDER BY created_at ASC`,
      [id],
    ),
    db.query<ProposalRow>(
      `SELECT id, investigation_id, created_at, base_config_version,
              proposed, rationale, evidence, status, decided_at, decided_by
       FROM threshold_proposals
       WHERE investigation_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [id],
    ),
  ]);

  const row = investigation.rows[0];
  if (!row) return null;

  const mappedPlans = plans.rows.map(mapAgentPlan);
  return {
    source: row.source,
    insertedAt: toIso(row.inserted_at),
    report: investigationReportSchema.parse(row.report),
    plan: mappedPlans[0] ?? null,
    plans: mappedPlans,
    traces: traces.rows.map(mapAgentTrace),
    handoffs: handoffs.rows.map(mapHandoff),
    proposal: proposals.rows[0] ? mapProposal(proposals.rows[0]) : null,
  };
}

export interface ProposalRow {
  id: string;
  investigation_id: string;
  created_at: Date | string;
  base_config_version: string;
  proposed: unknown;
  rationale: string;
  evidence: unknown;
  status: 'pending' | 'approved' | 'rejected';
  decided_at: Date | string | null;
  decided_by: string | null;
}

export function mapProposal(row: ProposalRow) {
  return thresholdProposalSchema.parse({
    id: row.id,
    investigationId: row.investigation_id,
    createdAt: toIso(row.created_at),
    baseConfigVersion: row.base_config_version,
    proposed: row.proposed,
    rationale: row.rationale,
    evidence: row.evidence,
    status: row.status,
    decidedAt: toIsoOrNull(row.decided_at),
    decidedBy: row.decided_by,
  });
}

export async function readProposals(
  db: Queryable,
  query: Pick<z.infer<typeof proposalsQuerySchema>, 'status' | 'limit'>,
): Promise<ReturnType<typeof mapProposal>[]> {
  const result = await db.query<ProposalRow>(
    `SELECT id, investigation_id, created_at, base_config_version,
            proposed, rationale, evidence, status, decided_at, decided_by
     FROM threshold_proposals
     WHERE ($1::text IS NULL OR status = $1::text)
     ORDER BY created_at DESC
     LIMIT $2`,
    [query.status ?? null, query.limit],
  );
  return result.rows.map(mapProposal);
}

export async function decideProposal(
  db: Queryable,
  id: string,
  status: 'approved' | 'rejected',
  decidedBy: string,
): Promise<ReturnType<typeof mapProposal> | null> {
  const result = await db.query<ProposalRow>(
    `UPDATE threshold_proposals
     SET status = $2, decided_at = now(), decided_by = $3
     WHERE id = $1 AND status = 'pending'
     RETURNING id, investigation_id, created_at, base_config_version,
               proposed, rationale, evidence, status, decided_at, decided_by`,
    [id, status, decidedBy],
  );
  const row = result.rows[0];
  return row ? mapProposal(row) : null;
}

export async function findProposal(
  db: Queryable,
  id: string,
): Promise<ReturnType<typeof mapProposal> | null> {
  const result = await db.query<ProposalRow>(
    `SELECT id, investigation_id, created_at, base_config_version,
            proposed, rationale, evidence, status, decided_at, decided_by
     FROM threshold_proposals
     WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? mapProposal(row) : null;
}

export async function pingDatabase(
  db: Queryable,
): Promise<{ status: 'ok' | 'unavailable'; latencyMs: number | null }> {
  const started = performance.now();
  try {
    await db.query('SELECT 1');
    return { status: 'ok', latencyMs: Math.round(performance.now() - started) };
  } catch {
    return { status: 'unavailable', latencyMs: null };
  }
}

export interface FreshnessRow {
  symbol: Symbol;
  latest_volatility: Date | string | null;
  latest_candle: Date | string | null;
  latest_alert: Date | string | null;
  volatility_rows: string | number;
  candle_rows: string | number;
  alert_rows: string | number;
}

export async function readFreshness(db: Queryable, symbols: readonly Symbol[]) {
  const result = await db.query<FreshnessRow>(
    `SELECT s.symbol,
            (SELECT max(ts) FROM volatility v WHERE v.symbol = s.symbol) AS latest_volatility,
            (SELECT max(ts) FROM candles c WHERE c.symbol = s.symbol) AS latest_candle,
            (SELECT max(ts) FROM alerts a WHERE a.symbol = s.symbol) AS latest_alert,
            (SELECT count(*) FROM volatility v WHERE v.symbol = s.symbol) AS volatility_rows,
            (SELECT count(*) FROM candles c WHERE c.symbol = s.symbol) AS candle_rows,
            (SELECT count(*) FROM alerts a WHERE a.symbol = s.symbol) AS alert_rows
     FROM unnest($1::text[]) AS s(symbol)`,
    [symbols],
  );

  return result.rows.map((row) => ({
    symbol: row.symbol,
    latestVolatility: toIsoOrNull(row.latest_volatility),
    latestCandle: toIsoOrNull(row.latest_candle),
    latestAlert: toIsoOrNull(row.latest_alert),
    volatilityRows: num(row.volatility_rows),
    candleRows: num(row.candle_rows),
    alertRows: num(row.alert_rows),
  }));
}

export async function queueInvestigationRequest(
  db: Queryable,
  request: InvestigationRequest,
): Promise<void> {
  await db.query(
    `INSERT INTO investigation_requests (
       request_id, alert_id, alert_type, symbol, requested_by, requested_at, status, source
     ) VALUES ($1, $2, $3, $4, $5, $6, 'queued', $7)
     ON CONFLICT (request_id) DO NOTHING`,
    [
      request.requestId,
      request.alertId,
      request.alertType,
      request.symbol,
      request.requestedBy,
      request.requestedAt,
      request.source,
    ],
  );
}
