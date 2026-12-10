import type { InvestigationEventType, InvestigationStage } from '@volsentry/schemas';
import type { Queryable } from './usage.js';

/**
 * One progress event emitted while an investigation runs. The payload carries
 * no secret and no raw prompt: it is a short, human-readable summary of what
 * the graph just did.
 */
export interface InvestigationEventInput {
  investigationId: string;
  alertId: string;
  symbol: string;
  type: InvestigationEventType;
  stage: InvestigationStage;
  node: string | null;
  summary: string;
  payload?: Record<string, unknown>;
  degraded: boolean;
  ts: string;
}

/** A stored event with its global id and its per-investigation order. */
export interface StoredInvestigationEvent extends InvestigationEventInput {
  eventId: number;
  seq: number;
}

export interface InvestigationEventSink {
  emit(event: InvestigationEventInput): Promise<void>;
}

/**
 * Allocates the per-investigation sequence number with one atomic upsert and
 * stores the event. The counter table makes the allocation safe when the
 * graph runs specialists in parallel.
 */
export class PostgresInvestigationEventStore implements InvestigationEventSink {
  constructor(private readonly db: Queryable) {}

  /**
   * Stores the event and returns it with the global id and the
   * per-investigation sequence number the database assigned.
   */
  async append(event: InvestigationEventInput): Promise<StoredInvestigationEvent> {
    const counter = await this.db.query<{ seq: number }>(
      `INSERT INTO investigation_event_counters (investigation_id, next_seq)
            VALUES ($1, 1)
       ON CONFLICT (investigation_id)
            DO UPDATE SET next_seq = investigation_event_counters.next_seq + 1
        RETURNING next_seq - 1 AS seq`,
      [event.investigationId],
    );
    const seq = counter.rows[0]?.seq ?? 0;

    const inserted = await this.db.query<{ event_id: number | string }>(
      `INSERT INTO investigation_events (
         investigation_id, seq, event_type, node, summary, payload, ts
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (investigation_id, seq) DO UPDATE SET summary = EXCLUDED.summary
       RETURNING event_id`,
      [
        event.investigationId,
        seq,
        event.type,
        event.node,
        event.summary,
        JSON.stringify({
          ...(event.payload ?? {}),
          alertId: event.alertId,
          symbol: event.symbol,
          stage: event.stage,
          degraded: event.degraded,
        }),
        event.ts,
      ],
    );
    const eventId = Number(inserted.rows[0]?.event_id ?? 0);
    return { ...event, eventId, seq };
  }

  async emit(event: InvestigationEventInput): Promise<void> {
    await this.append(event);
  }
}

interface EventRow {
  event_id: number | string;
  investigation_id: string;
  seq: number | string;
  event_type: InvestigationEventType;
  node: string | null;
  summary: string;
  payload: Record<string, unknown>;
  ts: Date | string;
}

function mapEvent(row: EventRow): StoredInvestigationEvent {
  const payload = row.payload ?? {};
  return {
    eventId: Number(row.event_id),
    investigationId: row.investigation_id,
    seq: Number(row.seq),
    type: row.event_type,
    stage: typeof payload.stage === 'string' ? (payload.stage as InvestigationStage) : 'planned',
    node: row.node,
    summary: row.summary,
    payload,
    degraded: payload.degraded === true,
    alertId: typeof payload.alertId === 'string' ? payload.alertId : row.investigation_id,
    symbol: typeof payload.symbol === 'string' ? payload.symbol : 'BTCUSDT',
    ts: row.ts instanceof Date ? row.ts.toISOString() : new Date(row.ts).toISOString(),
  };
}

/** Reads the stored events of one investigation, oldest first. */
export async function readInvestigationEvents(
  db: Queryable,
  investigationId: string,
): Promise<StoredInvestigationEvent[]> {
  const result = await db.query<EventRow>(
    `SELECT event_id, investigation_id, seq, event_type, node, summary, payload, ts
       FROM investigation_events
      WHERE investigation_id = $1
      ORDER BY seq ASC`,
    [investigationId],
  );
  return result.rows.map(mapEvent);
}

/**
 * The events the SSE stream missed while a client was disconnected. The
 * cursor is the global event id, so the stream resumes exactly where it
 * stopped.
 */
export async function readInvestigationEventsAfter(
  db: Queryable,
  afterEventId: number,
  limit = 500,
): Promise<StoredInvestigationEvent[]> {
  const result = await db.query<EventRow>(
    `SELECT event_id, investigation_id, seq, event_type, node, summary, payload, ts
       FROM investigation_events
      WHERE event_id > $1
      ORDER BY event_id ASC
      LIMIT $2`,
    [afterEventId, limit],
  );
  return result.rows.map(mapEvent);
}

export interface RunningInvestigation {
  investigationId: string;
  alertId: string;
  symbol: string;
  startedAt: string;
  stage: string;
  summary: string;
}

/**
 * The investigations that have started and have not finished. The list is
 * derived from the stored events, so an investigation that crashed before it
 * could write a `completed` event stops being listed once it is older than
 * the staleness window.
 */
export async function readRunningInvestigations(
  db: Queryable,
  staleAfterMs: number,
): Promise<RunningInvestigation[]> {
  const result = await db.query<{
    investigation_id: string;
    alert_id: string | null;
    symbol: string | null;
    started_at: Date | string;
    stage: string | null;
    summary: string | null;
  }>(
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
  return result.rows.map((row) => ({
    investigationId: row.investigation_id,
    alertId: row.alert_id ?? row.investigation_id,
    symbol: row.symbol ?? 'BTCUSDT',
    startedAt:
      row.started_at instanceof Date
        ? row.started_at.toISOString()
        : new Date(row.started_at).toISOString(),
    stage: row.stage ?? 'planned',
    summary: row.summary ?? 'The investigation is running.',
  }));
}
