import { z } from 'zod';
import { agentIdSchema } from './agent.js';
import { findTradingAdvice } from './advice.js';
import { isoTimestampSchema, nonNegativeNumberSchema, symbolSchema, urlSchema } from './common.js';
import { thresholdProposalSchema } from './threshold.js';

export const riskLevelSchema = z.enum(['Low', 'Medium', 'High', 'Critical']);
export type RiskLevel = z.infer<typeof riskLevelSchema>;

export const toolCallSchema = z
  .object({
    name: z.string().min(1),
    args: z.record(z.string(), z.unknown()),
    outputHash: z.string().min(1),
    latencyMs: nonNegativeNumberSchema,
    ok: z.boolean(),
    error: z.string().min(1).optional(),
  })
  .strict();

export const evidenceSchema = z
  .object({
    tool: z.string().min(1),
    claim: z.string().min(1),
    value: z.unknown().optional(),
  })
  .strict();

export const findingSchema = z
  .object({
    agent: agentIdSchema,
    summary: z.string().min(1),
    confidence: z.number().min(0).max(1),
    evidence: z.array(evidenceSchema),
    toolCalls: z.array(toolCallSchema),
  })
  .strict();

export type Finding = z.infer<typeof findingSchema>;

export const riskAssessmentSchema = z
  .object({
    level: riskLevelSchema,
    score: z.number().int().min(0).max(100),
    deterministic: z.number().int().min(0).max(100),
    adjustment: z.number().int().min(-15).max(15),
    justification: z.string().min(1),
  })
  .strict()
  .superRefine((risk, ctx) => {
    const expected = Math.min(100, Math.max(0, Math.round(risk.deterministic + risk.adjustment)));
    if (risk.score !== expected) {
      ctx.addIssue({
        code: 'custom',
        path: ['score'],
        message: `score must equal clamp(deterministic + adjustment) = ${expected}`,
      });
    }
  });

export type RiskAssessment = z.infer<typeof riskAssessmentSchema>;

export const analogueSchema = z
  .object({
    episodeId: z.string().min(1),
    /** The asset the analogue belongs to; optional for reports stored before it was recorded. */
    symbol: symbolSchema.optional(),
    start: isoTimestampSchema,
    distance: nonNegativeNumberSchema,
    forwardReturns: z
      .object({
        h1: z.number().finite().nullable(),
        h4: z.number().finite().nullable(),
        h24: z.number().finite().nullable(),
      })
      .strict(),
  })
  .strict();

export type Analogue = z.infer<typeof analogueSchema>;

export const newsSourceSchema = z
  .object({
    title: z.string().min(1),
    url: urlSchema,
    publishedAt: isoTimestampSchema.optional(),
  })
  .strict();

export type NewsSource = z.infer<typeof newsSourceSchema>;

export const routeSchema = z
  .object({
    mandatory: z.array(agentIdSchema),
    selected: z.array(agentIdSchema),
    llmAdditions: z.array(agentIdSchema),
    shortCircuited: z.boolean(),
    rechecks: z.number().int().min(0).max(1),
  })
  .strict()
  .superRefine((route, ctx) => {
    for (const required of ['anomaly_investigator', 'risk_assessor', 'reporter'] as const) {
      if (!route.mandatory.includes(required)) {
        ctx.addIssue({
          code: 'custom',
          path: ['mandatory'],
          message: `mandatory route must include ${required}`,
        });
      }
      if (!route.selected.includes(required)) {
        ctx.addIssue({
          code: 'custom',
          path: ['selected'],
          message: `selected route must include ${required}`,
        });
      }
    }
  });

export type Route = z.infer<typeof routeSchema>;

export const traceEntrySchema = z
  .object({
    node: agentIdSchema,
    startedAt: isoTimestampSchema,
    durationMs: nonNegativeNumberSchema,
    status: z.enum(['completed', 'skipped', 'degraded', 'failed']),
    toolCalls: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative(),
    costUsd: nonNegativeNumberSchema,
  })
  .strict();

export type TraceEntry = z.infer<typeof traceEntrySchema>;

export const groundednessSchema = z
  .object({
    score: z.number().min(0).max(1),
    checkedNumbers: z.number().int().nonnegative(),
    ungroundedNumbers: z.array(z.string()),
  })
  .strict();

export type Groundedness = z.infer<typeof groundednessSchema>;

export const investigationReportSchema = z
  .object({
    schemaVersion: z.literal('1.0'),
    investigationId: z.string().min(1),
    alertId: z.string().min(1),
    symbol: z.enum(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']),
    trigger: z.enum(['alert', 'manual']),
    createdAt: isoTimestampSchema,
    headline: z.string().min(1),
    risk: riskAssessmentSchema,
    executiveSummary: z.string().min(1),
    findings: z.array(findingSchema),
    analogues: z.array(analogueSchema),
    sources: z.array(newsSourceSchema),
    recommendedActions: z.array(z.string().min(1)),
    thresholdProposal: thresholdProposalSchema.nullable(),
    route: routeSchema,
    trace: z.array(traceEntrySchema),
    groundedness: groundednessSchema,
    degradedFlags: z.array(z.string().min(1)),
    usage: z
      .object({
        tokens: z.number().int().nonnegative(),
        costUsd: nonNegativeNumberSchema,
      })
      .strict(),
    durationMs: nonNegativeNumberSchema,
  })
  .strict()
  .superRefine((report, ctx) => {
    const fields: Array<[string, string]> = [
      ['headline', report.headline],
      ['executiveSummary', report.executiveSummary],
      ...report.recommendedActions.map(
        (action, index) => [`recommendedActions.${index}`, action] as [string, string],
      ),
      ...report.findings.map(
        (finding, index) => [`findings.${index}.summary`, finding.summary] as [string, string],
      ),
    ];
    for (const [path, value] of fields) {
      const advice = findTradingAdvice(value);
      if (advice.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: path.split('.'),
          message: `trading advice is not allowed (matched "${advice[0]}")`,
        });
      }
    }
  });

export type InvestigationReport = z.infer<typeof investigationReportSchema>;
