import { z } from 'zod';
import { isoTimestampSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { toIso } from './stats.js';

const inputSchema = z
  .object({
    proposalLimit: z.number().int().min(1).max(20).optional(),
  })
  .strict();

const proposalStatusSchema = z.enum(['pending', 'approved', 'rejected']);

const outputSchema = z
  .object({
    active: z
      .object({
        version: z.string().min(1),
        params: z.record(z.string(), z.unknown()),
        createdAt: isoTimestampSchema,
      })
      .strict()
      .nullable(),
    proposals: z.array(
      z
        .object({
          id: z.string().min(1),
          createdAt: isoTimestampSchema,
          baseConfigVersion: z.string().min(1),
          proposed: z.record(z.string(), z.unknown()),
          status: proposalStatusSchema,
        })
        .strict(),
    ),
  })
  .strict();

interface ConfigRow {
  version: string;
  params: Record<string, unknown>;
  created_at: Date | string;
}

interface ProposalRow {
  id: string;
  created_at: Date | string;
  base_config_version: string;
  proposed: Record<string, unknown>;
  status: z.infer<typeof proposalStatusSchema>;
}

export const getThresholdConfigTool = defineTool({
  name: 'get_threshold_config',
  description:
    'Reads the active detector configuration and the most recent threshold proposals, so any proposal the investigation makes names the version it would replace.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const limit = input.proposalLimit ?? 5;
    const active = await ctx.db.query<ConfigRow>(
      `SELECT version, params, created_at
         FROM detector_configs
        WHERE created_at <= $1
        ORDER BY created_at DESC
        LIMIT 1`,
      [ctx.alert.ts],
    );
    const proposals = await ctx.db.query<ProposalRow>(
      `SELECT id, created_at, base_config_version, proposed, status
         FROM threshold_proposals
        WHERE created_at <= $1
        ORDER BY created_at DESC
        LIMIT $2`,
      [ctx.alert.ts, limit],
    );

    const asOfMs = Date.parse(ctx.alert.ts);
    const row = active.rows.find((candidate) => Date.parse(toIso(candidate.created_at)) <= asOfMs);
    return {
      active: row
        ? { version: row.version, params: row.params, createdAt: toIso(row.created_at) }
        : null,
      proposals: proposals.rows
        .filter((proposal) => Date.parse(toIso(proposal.created_at)) <= asOfMs)
        .map((proposal) => ({
          id: proposal.id,
          createdAt: toIso(proposal.created_at),
          baseConfigVersion: proposal.base_config_version,
          proposed: proposal.proposed,
          status: proposal.status,
        })),
    };
  },
});
