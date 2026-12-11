import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepConsumerAlive } from '../src/kafka.js';

describe('keepConsumerAlive', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('beats at the configured interval while a long handler runs', async () => {
    const heartbeat = vi.fn().mockResolvedValue(undefined);
    const stop = keepConsumerAlive(heartbeat, () => undefined, 1_000);

    await vi.advanceTimersByTimeAsync(3_500);
    expect(heartbeat).toHaveBeenCalledTimes(3);

    stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(heartbeat).toHaveBeenCalledTimes(3);
  });

  it('reports a failed heartbeat instead of rejecting', async () => {
    const error = new Error('rebalance in progress');
    const heartbeat = vi.fn().mockRejectedValue(error);
    const onError = vi.fn();
    const stop = keepConsumerAlive(heartbeat, onError, 1_000);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(onError).toHaveBeenCalledWith(error);

    stop();
  });
});
