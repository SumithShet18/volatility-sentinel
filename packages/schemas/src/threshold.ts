import { z } from 'zod';
import { isoTimestampSchema } from './common.js';

export const detectorParamsSchema = z
  .object({
    elevatedZ: z.number().positive(),
    highZ: z.number().positive(),
    exitZ: z.number().positive(),
    cooldownMinutes: z.number().int().positive(),
  })
  .strict()
  .superRefine((params, ctx) => {
    if (params.highZ <= params.elevatedZ) {
      ctx.addIssue({
        code: 'custom',
        path: ['highZ'],
        message: 'highZ must be greater than elevatedZ',
      });
    }
    if (params.exitZ >= params.elevatedZ) {
      ctx.addIssue({
        code: 'custom',
        path: ['exitZ'],
        message: 'exitZ must be lower than elevatedZ',
      });
    }
  });

export type DetectorParams = z.infer<typeof detectorParamsSchema>;

export const thresholdProposalStatusSchema = z.enum(['pending', 'approved', 'rejected']);

export const thresholdProposalSchema = z
  .object({
    id: z.string().min(1),
    investigationId: z.string().min(1),
    createdAt: isoTimestampSchema,
    baseConfigVersion: z.string().min(1),
    proposed: detectorParamsSchema,
    rationale: z.string().min(1),
    evidence: z.array(z.string().min(1)),
    status: thresholdProposalStatusSchema,
    decidedAt: isoTimestampSchema.nullable(),
    decidedBy: z.string().min(1).nullable(),
  })
  .strict()
  .superRefine((proposal, ctx) => {
    if (proposal.status !== 'pending' && (!proposal.decidedAt || !proposal.decidedBy)) {
      ctx.addIssue({
        code: 'custom',
        path: ['decidedAt'],
        message: 'Resolved proposals require decidedAt and decidedBy',
      });
    }
  });

export type ThresholdProposal = z.infer<typeof thresholdProposalSchema>;
