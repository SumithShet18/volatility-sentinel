import { klineSchema, tradeSchema, type Kline, type Trade } from '@volsentry/schemas';

interface CombinedEnvelope {
  stream?: unknown;
  data?: Record<string, unknown>;
}

interface RawTrade {
  e?: string;
  s?: unknown;
  t?: unknown;
  p?: unknown;
  q?: unknown;
  m?: unknown;
  E?: unknown;
}

interface RawKline extends RawTrade {
  k?: {
    t?: unknown;
    T?: unknown;
    o?: unknown;
    h?: unknown;
    l?: unknown;
    c?: unknown;
    v?: unknown;
    q?: unknown;
    n?: unknown;
    x?: unknown;
  };
}

export type NormaliseResult =
  | { kind: 'trade'; value: Trade }
  | { kind: 'kline'; value: Kline }
  | { kind: 'ignored'; reason: string }
  | { kind: 'invalid'; reason: string };

const number = (value: unknown): number => Number(value);

/** Builds the combined WebSocket URL for trades and 1m klines of every symbol. */
export function combinedStreamUrl(baseUrl: string, symbols: readonly string[]): string {
  const streams = symbols.flatMap((symbol) => {
    const lower = symbol.toLowerCase();
    return [`${lower}@trade`, `${lower}@kline_1m`];
  });
  return `${baseUrl}?streams=${streams.join('/')}`;
}

function validate(
  kind: 'trade' | 'kline',
  candidate: unknown,
  schema: typeof tradeSchema | typeof klineSchema,
): NormaliseResult {
  const result = schema.safeParse(candidate);
  if (!result.success) {
    return {
      kind: 'invalid',
      reason: `${kind}: ${result.error.issues.map((issue) => issue.message).join('; ')}`,
    };
  }
  return kind === 'trade'
    ? { kind: 'trade', value: result.data as Trade }
    : { kind: 'kline', value: result.data as Kline };
}

/**
 * Normalises one Binance combined-stream frame. Unclosed klines and unrelated
 * streams are ignored; structurally invalid data is reported so it can be
 * counted and dropped.
 */
export function normaliseStreamMessage(
  raw: string,
  allowedSymbols: readonly string[],
  ingestTime: number,
): NormaliseResult {
  let envelope: CombinedEnvelope;
  try {
    envelope = JSON.parse(raw) as CombinedEnvelope;
  } catch (error) {
    return { kind: 'invalid', reason: `invalid JSON: ${(error as Error).message}` };
  }

  const data = envelope.data;
  if (!data) return { kind: 'invalid', reason: 'missing data field' };

  const symbol = typeof data.s === 'string' ? data.s : undefined;
  if (!symbol || !allowedSymbols.includes(symbol)) {
    return { kind: 'ignored', reason: `unsupported symbol ${symbol ?? 'unknown'}` };
  }

  if (data.e === 'trade') {
    const trade = data as RawTrade;
    const price = number(trade.p);
    const quantity = number(trade.q);
    return validate(
      'trade',
      {
        symbol,
        tradeId: String(trade.t ?? ''),
        price,
        quantity,
        quoteQuantity: price * quantity,
        buyerIsMaker: trade.m === true,
        eventTime: number(trade.E),
        ingestTime,
      },
      tradeSchema,
    );
  }

  if (data.e === 'kline') {
    const kline = (data as RawKline).k;
    if (!kline) return { kind: 'invalid', reason: 'kline payload missing' };
    if (kline.x !== true) return { kind: 'ignored', reason: 'kline still open' };

    return validate(
      'kline',
      {
        symbol,
        openTime: number(kline.t),
        closeTime: number(kline.T),
        open: number(kline.o),
        high: number(kline.h),
        low: number(kline.l),
        close: number(kline.c),
        volume: number(kline.v),
        quoteVolume: number(kline.q),
        trades: number(kline.n),
        isClosed: true,
        ingestTime,
      },
      klineSchema,
    );
  }

  return { kind: 'ignored', reason: `unsupported event ${String(data.e ?? 'unknown')}` };
}

/** Binance REST kline rows are positional arrays. */
export function normaliseRestKline(
  symbol: string,
  row: readonly unknown[],
  ingestTime: number,
): NormaliseResult {
  return validate(
    'kline',
    {
      symbol,
      openTime: number(row[0]),
      open: number(row[1]),
      high: number(row[2]),
      low: number(row[3]),
      close: number(row[4]),
      volume: number(row[5]),
      closeTime: number(row[6]),
      quoteVolume: number(row[7]),
      trades: number(row[8]),
      isClosed: true,
      ingestTime,
    },
    klineSchema,
  );
}
