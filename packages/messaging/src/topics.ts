import type { AppConfig } from '@volsentry/config';

export type TopicRole =
  'ticks' | 'klines' | 'volatility' | 'alerts' | 'investigations' | 'investigationEvents';

export interface TopicNames {
  ticks: string;
  klines: string;
  volatility: string;
  alerts: string;
  investigations: string;
  investigationEvents: string;
}

const ROLE_KEYS: readonly TopicRole[] = [
  'ticks',
  'klines',
  'volatility',
  'alerts',
  'investigations',
  'investigationEvents',
];

/** Returns the live topic name for a role. */
export function liveTopic(config: AppConfig, role: TopicRole): string {
  return config.kafka.topics[role];
}

/** Returns the replay topic name for a role. */
export function replayTopic(config: AppConfig, role: TopicRole): string {
  return `${config.kafka.topics[role]}${config.kafka.topics.replaySuffix}`;
}

/**
 * Resolves every domain topic for the current runtime. Replay mode never
 * touches live topics.
 */
export function topicNames(config: AppConfig, replay: boolean): TopicNames {
  const resolve = (role: TopicRole): string =>
    replay ? replayTopic(config, role) : liveTopic(config, role);

  return {
    ticks: resolve('ticks'),
    klines: resolve('klines'),
    volatility: resolve('volatility'),
    alerts: resolve('alerts'),
    investigations: resolve('investigations'),
    investigationEvents: resolve('investigationEvents'),
  };
}

/** Resolves the input topic for one role. */
export function inputTopic(config: AppConfig, role: TopicRole, replay: boolean): string {
  return replay ? replayTopic(config, role) : liveTopic(config, role);
}

/** DLQ topic for a source topic, e.g. `crypto-klines-1m.dlq`. */
export function dlqTopic(config: AppConfig, topic: string): string {
  return `${topic}${config.kafka.topics.dlqSuffix}`;
}

export interface TopicSpec {
  topic: string;
  partitions: number;
  retentionMs: number;
  cleanupPolicy?: 'delete' | 'compact';
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const PARTITIONS: Record<TopicRole, number> = {
  ticks: 3,
  klines: 3,
  volatility: 3,
  alerts: 1,
  investigations: 1,
  investigationEvents: 1,
};

const RETENTION_MS: Record<TopicRole, number> = {
  ticks: DAY_MS,
  klines: 30 * DAY_MS,
  volatility: 7 * DAY_MS,
  alerts: -1,
  investigations: -1,
  investigationEvents: -1,
};

/**
 * Complete topic plan: live domains, replay variants and one DLQ per domain.
 * Creation is idempotent, so every service can call this safely at startup.
 */
export function topicPlan(config: AppConfig): TopicSpec[] {
  const specs: TopicSpec[] = [];

  for (const role of ROLE_KEYS) {
    const live = liveTopic(config, role);
    const replay = replayTopic(config, role);
    specs.push({
      topic: live,
      partitions: PARTITIONS[role],
      retentionMs: RETENTION_MS[role],
    });
    specs.push({
      topic: replay,
      partitions: PARTITIONS[role],
      retentionMs: DAY_MS,
    });
    specs.push({
      topic: dlqTopic(config, live),
      partitions: 1,
      retentionMs: 7 * DAY_MS,
    });
    specs.push({
      topic: dlqTopic(config, replay),
      partitions: 1,
      retentionMs: 7 * DAY_MS,
    });
  }

  return specs;
}
