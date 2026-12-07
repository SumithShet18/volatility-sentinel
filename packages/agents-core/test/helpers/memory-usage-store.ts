import type { UsageRecord, UsageStore } from '../../src/usage.js';

/** Test double for the daily ledger. Never used in production paths. */
export class MemoryUsageStore implements UsageStore {
  total = 0;
  records: UsageRecord[] = [];
  reserves = 0;
  releases = 0;

  async reserve(amountUsd: number, capUsd: number): Promise<boolean> {
    if (this.total + amountUsd > capUsd) return false;
    this.total += amountUsd;
    this.reserves += 1;
    return true;
  }

  async release(reservedUsd: number): Promise<void> {
    this.total = Math.max(0, this.total - reservedUsd);
    this.releases += 1;
  }

  async commit(reservedUsd: number, record: UsageRecord): Promise<void> {
    this.total = Math.max(0, this.total - reservedUsd + record.costUsd);
    this.records.push(record);
  }
}
