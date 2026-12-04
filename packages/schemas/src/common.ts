import { z } from 'zod';

export const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const;
export const symbolSchema = z.enum(symbols);
export type Symbol = z.infer<typeof symbolSchema>;

export const tierSchema = z.enum(['Normal', 'Elevated', 'High']);
export type Tier = z.infer<typeof tierSchema>;

export const sourceSchema = z.enum(['live', 'replay']);
export type Source = z.infer<typeof sourceSchema>;

export const isoTimestampSchema = z.string().refine((value) => {
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed);
}, 'Expected an ISO-8601 timestamp');

export const urlSchema = z.string().refine((value) => {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}, 'Expected a valid URL');

export const positiveNumberSchema = z.number().positive().finite();
export const nonNegativeNumberSchema = z.number().nonnegative().finite();
export const epochMsSchema = z.number().int().nonnegative();
