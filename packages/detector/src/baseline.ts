import { MINUTE_MS, mean, sampleStd } from './features.js';
import type { DetectorSettings } from './types.js';

export interface BaselineSample {
  windowEnd: number;
  value: number;
}

export interface BaselineStats {
  count: number;
  mean: number;
  std: number;
  effectiveStd: number;
  percentile: (value: number) => number;
}

/** Rolling baseline of non-overlapping 15-minute realized-volatility samples. */
export class RollingBaseline {
  private samples: BaselineSample[] = [];

  constructor(
    private readonly windowMinutes: number,
    private readonly maxPoints: number,
    private readonly minPoints: number,
    private readonly minStdRatio: number,
  ) {}

  static fromSettings(settings: DetectorSettings): RollingBaseline {
    return new RollingBaseline(
      settings.baselineWindowMinutes,
      settings.baselinePoints,
      settings.minBaselinePoints,
      settings.minStdRatio,
    );
  }

  add(windowEnd: number, value: number): void {
    this.samples.push({ windowEnd, value });
    this.prune(windowEnd + MINUTE_MS);
    if (this.samples.length > this.maxPoints) {
      this.samples = this.samples.slice(this.samples.length - this.maxPoints);
    }
  }

  count(nowWindowEnd: number): number {
    this.prune(nowWindowEnd);
    return this.samples.length;
  }

  stats(nowWindowEnd: number): BaselineStats | null {
    this.prune(nowWindowEnd);
    if (this.samples.length < this.minPoints) return null;

    const values = this.samples.map((sample) => sample.value);
    const average = mean(values);
    const rawStd = sampleStd(values);
    if (rawStd === null) return null;
    const effectiveStd = Math.max(rawStd, this.minStdRatio * average);
    if (effectiveStd <= 0) return null;

    return {
      count: values.length,
      mean: average,
      std: rawStd,
      effectiveStd,
      percentile: (value: number) => {
        const atOrBelow = values.filter((sample) => sample <= value).length;
        return (100 * atOrBelow) / values.length;
      },
    };
  }

  private prune(nowWindowEnd: number): void {
    const cutoff = nowWindowEnd - this.windowMinutes * MINUTE_MS;
    this.samples = this.samples.filter((sample) => sample.windowEnd > cutoff);
  }
}
