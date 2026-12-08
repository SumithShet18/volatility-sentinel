import { z } from 'zod';
import { isoTimestampSchema, symbolSchema, tierSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { alignedCorrelation, logReturns, round, toIso } from './stats.js';

const inputSchema = z
  .object({
    symbol: symbolSchema.optional(),
    windowMinutes: z.number().int().min(60).max(10_080).optional(),
    /** Return sampling grid; 15 keeps the series short enough to correlate. */
    bucketMinutes: z.number().int().min(1).max(60).optional(),
  })
  .strict();

const outputSchema = z
  .object({
    symbol: symbolSchema,
    asOf: isoTimestampSchema,
    windowMinutes: z.number().int().positive(),
    bucketMinutes: z.number().int().positive(),
    peers: z.array(
      z
        .object({
          symbol: symbolSchema,
          correlation: z.number().min(-1).max(1).nullable(),
          samples: z.number().int().nonnegative(),
          tier: tierSchema.nullable(),
        })
        .strict(),
    ),
    peerCount: z.number().int().nonnegative(),
    elevatedPeers: z.array(symbolSchema),
  })
  .strict();

interface CandleRow {
  ts: Date | string;
  close: number;
}

interface TierRow {
  symbol: z.infer<typeof symbolSchema>;
  tier: z.infer<typeof tierSchema>;
}

const MINUTE_MS = 60_000;

export const getCrossAssetCorrelationTool = defineTool({
  name: 'get_cross_asset_correlation',
  description:
    'Correlates the symbol with every other configured symbol over a trailing window and reports how many peers are currently elevated. A low correlation points to an idiosyncratic move.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const windowMinutes =
      input.windowMinutes ?? ctx.config.agents.tools.defaults.correlationWindowMinutes;
    const bucketMinutes = input.bucketMinutes ?? 15;
    const asOf = new Date(ctx.alert.ts);
    const from = new Date(asOf.getTime() - windowMinutes * MINUTE_MS);
    const others = ctx.config.binance.symbols.filter((candidate) => candidate !== symbol);
    const bucketMs = bucketMinutes * MINUTE_MS;

    const returnsFor = async (target: string) => {
      const result = await ctx.db.query<CandleRow>(
        `SELECT ts, close
           FROM candles
          WHERE symbol = $1 AND ts > $2 AND ts <= $3
          ORDER BY ts ASC`,
        [target, from.toISOString(), asOf.toISOString()],
      );
      const grid = result.rows
        .map((row) => ({ at: Date.parse(toIso(row.ts)), close: row.close }))
        .filter((point) => point.at <= asOf.getTime())
        .filter((point) => point.at % bucketMs === 0);
      return logReturns(grid);
    };

    const baseReturns = await returnsFor(symbol);
    const tierResult = await ctx.db.query<TierRow>(
      `SELECT DISTINCT ON (symbol) symbol, tier
         FROM volatility
        WHERE symbol = ANY($1::text[]) AND ts <= $2
        ORDER BY symbol, ts DESC`,
      [[symbol, ...others], asOf.toISOString()],
    );
    const tiers = new Map(tierResult.rows.map((row) => [row.symbol, row.tier]));

    const peers = [];
    for (const other of others) {
      const { correlation, samples } = alignedCorrelation(baseReturns, await returnsFor(other));
      peers.push({
        symbol: other,
        correlation: correlation === null ? null : round(correlation, 6),
        samples,
        tier: tiers.get(other) ?? null,
      });
    }

    const elevatedPeers = peers
      .filter((peer) => peer.tier !== null && peer.tier !== 'Normal')
      .map((peer) => peer.symbol);

    return {
      symbol,
      asOf: asOf.toISOString(),
      windowMinutes,
      bucketMinutes,
      peers,
      peerCount: elevatedPeers.length,
      elevatedPeers,
    };
  },
});
