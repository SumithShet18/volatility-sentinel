export interface SingleFlightOutcome<T> {
  value: T;
  /** True for the caller that started the task; followers did not run it. */
  leader: boolean;
}

/**
 * Runs at most one task per key at a time. Identical live news searches that
 * overlap share a single provider call, so a second investigation that asks
 * the same question never pays for the same query twice.
 */
export class SingleFlight<T> {
  private readonly inFlight = new Map<string, Promise<T>>();

  async run(key: string, task: () => Promise<T>): Promise<SingleFlightOutcome<T>> {
    const existing = this.inFlight.get(key);
    if (existing !== undefined) {
      return { value: await existing, leader: false };
    }

    const started = task();
    this.inFlight.set(key, started);
    try {
      return { value: await started, leader: true };
    } finally {
      this.inFlight.delete(key);
    }
  }
}
