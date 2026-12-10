import { describe, expect, it } from 'vitest';
import { loadConfig } from '@volsentry/config';
import { computeGroupLag, serviceHealthUrls } from '../src/pipeline.js';

describe('consumer lag', () => {
  it('subtracts committed offsets from log-end offsets', () => {
    const group = computeGroupLag(
      'vs-sink',
      'Stable',
      2,
      [{ topic: 'crypto-volatility', partitions: [{ partition: 0, offset: '90' }] }],
      [{ topic: 'crypto-volatility', partitions: [{ partition: 0, low: '0', high: '100' }] }],
    );

    expect(group.totalLag).toBe(10);
    expect(group.partitions[0]).toMatchObject({ committed: 90, logEnd: 100, lag: 10 });
  });

  it('clamps offsets below the low watermark and hides negative commits', () => {
    const group = computeGroupLag(
      'vs-api',
      'Empty',
      0,
      [{ topic: 'crypto-alerts', partitions: [{ partition: 0, offset: '-1' }] }],
      [{ topic: 'crypto-alerts', partitions: [{ partition: 0, low: '500', high: '510' }] }],
    );

    expect(group.partitions[0]).toMatchObject({ committed: null, lag: 10 });
    expect(group.totalLag).toBe(10);
  });

  it('reports unknown lag when the topic has no end offset', () => {
    const group = computeGroupLag(
      'vs-processor',
      'Stable',
      1,
      [{ topic: 'crypto-klines-1m', partitions: [{ partition: 0, offset: '5' }] }],
      [],
    );

    expect(group.partitions[0]?.lag).toBeNull();
    expect(group.totalLag).toBeNull();
    expect(group.error).toBe('no committed offsets');
  });
});

describe('service health urls', () => {
  it('uses the configured host and ports', () => {
    const config = loadConfig();
    const urls = serviceHealthUrls(config);

    expect(urls.map((entry) => entry.name)).toEqual(['producer', 'processor', 'sink', 'agents']);
    expect(urls[0]?.url).toContain(`:${config.services.producerPort}/healthz`);
    expect(urls[2]?.url).toContain(`:${config.services.sinkPort}/healthz`);
    expect(urls[3]?.url).toContain(`:${config.services.agentsPort}/healthz`);
  });
});
