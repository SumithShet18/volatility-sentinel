import { z } from 'zod';
import { riskLevelSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { clamp, round } from './stats.js';

const inputSchema = z
  .object({
    z: z.number().finite(),
    volumeRatio: z.number().nonnegative(),
    peerCount: z.number().int().nonnegative(),
    /** 0..1 severity derived from analogue forward returns; 0 when unknown. */
    analogueSeverity: z.number().min(0).max(1).optional(),
  })
  .strict();

const outputSchema = z
  .object({
    score: z.number().int().min(0).max(100),
    level: riskLevelSchema,
    components: z
      .object({
        z: z.number().min(0).max(1),
        volume: z.number().min(0).max(1),
        peers: z.number().min(0).max(1),
        analogue: z.number().min(0).max(1),
      })
      .strict(),
    contributions: z
      .object({
        z: z.number().nonnegative(),
        volume: z.number().nonnegative(),
        peers: z.number().nonnegative(),
        analogue: z.number().nonnegative(),
      })
      .strict(),
    weights: z
      .object({
        z: z.number().nonnegative(),
        volume: z.number().nonnegative(),
        peers: z.number().nonnegative(),
        analogue: z.number().nonnegative(),
      })
      .strict(),
    bands: z
      .object({
        medium: z.number().int().positive(),
        high: z.number().int().positive(),
        critical: z.number().int().positive(),
      })
      .strict(),
  })
  .strict();

export const riskScoreTool = defineTool({
  name: 'risk_score',
  description:
    'Deterministic severity score in 0..100 from the z-score, volume ratio, elevated peer count and analogue severity, using the configured weights and bands. The LLM may only adjust this score by up to 15 points with a written justification.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const { weights, bands } = ctx.config.agents.tools.risk;
    const zComponent = clamp(input.z / ctx.config.detector.highZ, 0, 1);
    const volumeComponent = clamp(Math.log2(Math.max(input.volumeRatio, 1)) / 2, 0, 1);
    const peerComponent = clamp(
      input.peerCount / Math.max(1, ctx.config.binance.symbols.length - 1),
      0,
      1,
    );
    const analogueComponent = clamp(input.analogueSeverity ?? 0, 0, 1);

    const contributions = {
      z: 100 * weights.z * zComponent,
      volume: 100 * weights.volume * volumeComponent,
      peers: 100 * weights.peers * peerComponent,
      analogue: 100 * weights.analogue * analogueComponent,
    };
    const raw = Object.values(contributions).reduce((sum, value) => sum + value, 0);
    const score = clamp(Math.round(raw), 0, 100);
    const level =
      score >= bands.critical
        ? 'Critical'
        : score >= bands.high
          ? 'High'
          : score >= bands.medium
            ? 'Medium'
            : 'Low';

    return {
      score,
      level,
      components: {
        z: round(zComponent, 6),
        volume: round(volumeComponent, 6),
        peers: round(peerComponent, 6),
        analogue: round(analogueComponent, 6),
      },
      contributions: {
        z: round(contributions.z, 6),
        volume: round(contributions.volume, 6),
        peers: round(contributions.peers, 6),
        analogue: round(contributions.analogue, 6),
      },
      weights,
      bands,
    };
  },
});
