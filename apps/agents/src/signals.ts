import type { AlertSignal, Queryable, RoutingSignals } from '@volsentry/agents-core';

interface SignalRow {
  volume_ratio: number | string | null;
  elevated_peers: number | string | null;
}

/**
 * Deterministic pre-route signals, read at or before the alert timestamp.
 * `volume_ratio` missing reads as the neutral 1; peer rows after the alert are
 * never visible, so routing stays replay-safe.
 */
export async function readRoutingSignals(
  db: Queryable,
  alert: AlertSignal,
  newsConfigured: boolean,
): Promise<RoutingSignals> {
  const result = await db.query<SignalRow>(
    `SELECT
       (SELECT volume_ratio
          FROM volatility
         WHERE symbol = $1 AND ts <= $2
         ORDER BY ts DESC
         LIMIT 1) AS volume_ratio,
       (SELECT count(*)::int
          FROM (
            SELECT DISTINCT ON (symbol) symbol, tier
              FROM volatility
             WHERE ts <= $2 AND symbol <> $1
             ORDER BY symbol, ts DESC
          ) AS latest
         WHERE latest.tier <> 'Normal') AS elevated_peers`,
    [alert.symbol, alert.ts],
  );
  const row = result.rows[0];
  const volumeRatio =
    row?.volume_ratio === null || row?.volume_ratio === undefined ? 1 : Number(row.volume_ratio);
  const elevatedPeers =
    row?.elevated_peers === null || row?.elevated_peers === undefined
      ? 0
      : Number(row.elevated_peers);

  return {
    volumeRatio: Number.isFinite(volumeRatio) && volumeRatio > 0 ? volumeRatio : 1,
    elevatedPeers: Number.isFinite(elevatedPeers) ? Math.max(0, Math.trunc(elevatedPeers)) : 0,
    newsConfigured,
  };
}
