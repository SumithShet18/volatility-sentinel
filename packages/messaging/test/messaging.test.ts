import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@volsentry/config';
import { tradeSchema } from '@volsentry/schemas';
import {
  backoffDelay,
  buildDlqEnvelope,
  decodeMessage,
  dlqTopic,
  inputTopic,
  liveTopic,
  replayTopic,
  topicNames,
  topicPlan,
} from '../src/index.js';

const config = loadConfig({
  path: fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
  env: {},
});

describe('topic names', () => {
  it('resolves live and replay topics from configuration', () => {
    expect(liveTopic(config, 'klines')).toBe('crypto-klines-1m');
    expect(replayTopic(config, 'klines')).toBe('crypto-klines-1m-replay');
    expect(inputTopic(config, 'klines', true)).toBe('crypto-klines-1m-replay');
    expect(dlqTopic(config, 'crypto-klines-1m')).toBe('crypto-klines-1m.dlq');
    expect(topicNames(config, false).alerts).toBe('crypto-alerts');
    expect(topicNames(config, true).alerts).toBe('crypto-alerts-replay');
  });

  it('builds a topic plan with DLQs, replay variants and retention', () => {
    const plan = topicPlan(config);
    const byName = new Map(plan.map((spec) => [spec.topic, spec]));

    expect(byName.get('crypto-alerts')?.partitions).toBe(1);
    expect(byName.get('crypto-alerts')?.retentionMs).toBe(-1);
    expect(byName.get('crypto-ticks')?.retentionMs).toBe(24 * 3_600_000);
    expect(byName.get('crypto-klines-1m-replay')?.retentionMs).toBe(24 * 3_600_000);
    expect(byName.get('crypto-volatility.dlq')?.retentionMs).toBe(7 * 24 * 3_600_000);
    expect(byName.get('crypto-investigation-events')?.partitions).toBe(1);
    expect(byName.get('crypto-investigation-events')?.retentionMs).toBe(-1);
    // Five topic roles, each with a live topic, a replay topic and two DLQs.
    expect(plan).toHaveLength(24);
  });
});

describe('decodeMessage', () => {
  const valid = {
    symbol: 'BTCUSDT',
    tradeId: '1',
    price: 100,
    quantity: 1,
    quoteQuantity: 100,
    buyerIsMaker: false,
    eventTime: 1,
    ingestTime: 2,
  };

  it('parses and validates JSON', () => {
    const result = decodeMessage(JSON.stringify(valid), tradeSchema);
    expect(result).toEqual({ ok: true, value: valid });
  });

  it('reports malformed JSON', () => {
    const result = decodeMessage('{', tradeSchema);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('Invalid JSON');
  });

  it('reports schema failures with messages', () => {
    const result = decodeMessage(JSON.stringify({ ...valid, price: -1 }), tradeSchema);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
  });
});

describe('buildDlqEnvelope', () => {
  it('validates and truncates the error', () => {
    const envelope = buildDlqEnvelope({
      topic: 'crypto-klines-1m',
      partition: 2,
      offset: '42',
      error: 'x'.repeat(5000),
      payload: '{}',
      failedAt: new Date('2022-05-09T00:00:00.000Z'),
    });

    expect(envelope.topic).toBe('crypto-klines-1m');
    expect(envelope.error).toHaveLength(2000);
    expect(envelope.failedAt).toBe('2022-05-09T00:00:00.000Z');
    expect(envelope.schemaVersion).toBe('1');
  });
});

describe('backoffDelay', () => {
  it('grows exponentially and respects the cap', () => {
    expect(backoffDelay(0, 100, 10_000, () => 1)).toBe(100);
    expect(backoffDelay(3, 100, 10_000, () => 1)).toBe(800);
    expect(backoffDelay(20, 100, 10_000, () => 1)).toBe(10_000);
    expect(backoffDelay(1, 100, 10_000, () => 0)).toBe(0);
  });
});
