import type { InvestigationReport, Source, ThresholdProposal } from '@volsentry/schemas';
import type { AlertSignal } from './graph/types.js';
import type { Queryable } from './usage.js';

export interface InvestigationStore {
  save(report: InvestigationReport, source: Source): Promise<void>;
  saveProposal(proposal: ThresholdProposal): Promise<void>;
}

/**
 * Writes the read model the API and dashboard consume. The insert is
 * idempotent so an at-least-once alert delivery can replay the same
 * investigation without duplicating or rewriting the stored report.
 */
export class PostgresInvestigationStore implements InvestigationStore {
  constructor(private readonly db: Queryable) {}

  async save(report: InvestigationReport, source: Source): Promise<void> {
    await this.db.query(
      `INSERT INTO investigations (
         investigation_id, alert_id, symbol, created_at,
         risk_level, risk_score, headline, report, source
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
       ON CONFLICT (investigation_id) DO NOTHING`,
      [
        report.investigationId,
        report.alertId,
        report.symbol,
        report.createdAt,
        report.risk.level,
        report.risk.score,
        report.headline,
        JSON.stringify(report),
        source,
      ],
    );
  }

  async saveProposal(proposal: ThresholdProposal): Promise<void> {
    await this.db.query(
      `INSERT INTO threshold_proposals (
         id, investigation_id, created_at, base_config_version,
         proposed, rationale, evidence, status, decided_at, decided_by
       ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8, $9, $10)
       ON CONFLICT (id) DO NOTHING`,
      [
        proposal.id,
        proposal.investigationId,
        proposal.createdAt,
        proposal.baseConfigVersion,
        JSON.stringify(proposal.proposed),
        proposal.rationale,
        JSON.stringify(proposal.evidence),
        proposal.status,
        proposal.decidedAt,
        proposal.decidedBy,
      ],
    );
  }
}

interface AlertRow {
  alert_id: string;
  type: AlertSignal['alertType'];
  symbol: AlertSignal['symbol'];
  tier: AlertSignal['tier'];
  episode_start: Date | string;
  ts: Date | string;
  z: number | string | null;
  source: Source;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** Loads the stored alert a queued manual investigation refers to. */
export async function readAlertSignal(
  db: Queryable,
  alertId: string,
  alertType?: AlertSignal['alertType'],
): Promise<{ alert: AlertSignal; source: Source } | null> {
  const result = await db.query<AlertRow>(
    `SELECT alert_id, type, symbol, tier, episode_start, ts, z, source
       FROM alerts
      WHERE alert_id = $1
        AND ($2::text IS NULL OR type = $2::text)
      ORDER BY ts ASC
      LIMIT 1`,
    [alertId, alertType ?? null],
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  return {
    alert: {
      alertId: row.alert_id,
      alertType: row.type,
      symbol: row.symbol,
      tier: row.tier,
      ts: toIso(row.ts),
      episodeStart: toIso(row.episode_start),
      z: row.z === null ? null : Number(row.z),
    },
    source: row.source,
  };
}

export interface QueuedInvestigationRequest {
  requestId: string;
  alertId: string;
  alertType: AlertSignal['alertType'];
  requestedBy: string;
  requestedAt: string;
}

interface RequestRow {
  request_id: string;
  alert_id: string;
  alert_type: AlertSignal['alertType'];
  requested_by: string;
  requested_at: Date | string;
}

/**
 * Atomically claims the oldest queued request with `FOR UPDATE SKIP LOCKED`, so
 * two agents replicas never run the same manual investigation.
 */
export async function claimInvestigationRequest(
  db: Queryable,
): Promise<QueuedInvestigationRequest | null> {
  const result = await db.query<RequestRow>(
    `WITH next AS (
       SELECT request_id
         FROM investigation_requests
        WHERE status = 'queued'
        ORDER BY requested_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
     )
     UPDATE investigation_requests AS request
        SET status = 'running'
       FROM next
      WHERE request.request_id = next.request_id
      RETURNING request.request_id, request.alert_id, request.alert_type,
                request.requested_by, request.requested_at`,
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  return {
    requestId: row.request_id,
    alertId: row.alert_id,
    alertType: row.alert_type,
    requestedBy: row.requested_by,
    requestedAt: toIso(row.requested_at),
  };
}

export async function finishInvestigationRequest(
  db: Queryable,
  requestId: string,
  status: 'completed' | 'failed',
  error?: string,
): Promise<void> {
  await db.query(
    `UPDATE investigation_requests
        SET status = $2, error = $3
      WHERE request_id = $1`,
    [requestId, status, error ?? null],
  );
}
