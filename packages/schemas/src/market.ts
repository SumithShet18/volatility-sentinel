import { z } from 'zod';
import {
  epochMsSchema,
  nonNegativeNumberSchema,
  positiveNumberSchema,
  symbolSchema,
} from './common.js';

export const tradeSchema = z
  .object({
    symbol: symbolSchema,
    tradeId: z.string().min(1),
    price: positiveNumberSchema,
    quantity: positiveNumberSchema,
    quoteQuantity: positiveNumberSchema,
    buyerIsMaker: z.boolean(),
    eventTime: epochMsSchema,
    ingestTime: epochMsSchema,
  })
  .strict();

export type Trade = z.infer<typeof tradeSchema>;

export const klineSchema = z
  .object({
    symbol: symbolSchema,
    openTime: epochMsSchema,
    closeTime: epochMsSchema,
    open: positiveNumberSchema,
    high: positiveNumberSchema,
    low: positiveNumberSchema,
    close: positiveNumberSchema,
    volume: nonNegativeNumberSchema,
    quoteVolume: nonNegativeNumberSchema,
    trades: z.number().int().nonnegative(),
    isClosed: z.boolean(),
    ingestTime: epochMsSchema,
  })
  .strict()
  .superRefine((kline, ctx) => {
    if (kline.closeTime <= kline.openTime) {
      ctx.addIssue({
        code: 'custom',
        path: ['closeTime'],
        message: 'closeTime must be after openTime',
      });
    }

    if (kline.high < kline.low) {
      ctx.addIssue({ code: 'custom', path: ['high'], message: 'high must be at least low' });
    }

    if (kline.high < Math.max(kline.open, kline.close)) {
      ctx.addIssue({
        code: 'custom',
        path: ['high'],
        message: 'high must be at least open and close',
      });
    }

    if (kline.low > Math.min(kline.open, kline.close)) {
      ctx.addIssue({
        code: 'custom',
        path: ['low'],
        message: 'low must be at most open and close',
      });
    }
  });

export type Kline = z.infer<typeof klineSchema>;
