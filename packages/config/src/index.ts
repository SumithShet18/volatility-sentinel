import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

export const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const;
export type Symbol = (typeof symbols)[number];

const symbolSchema = z.enum(symbols);
const logLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);
const envSchema = z.enum(['development', 'test', 'production']);
const providerSchema = z.enum(['gemini', 'openrouter']);
const newsProviderSchema = z.enum(['tavily', 'cassette', 'none']);

const modelPricingSchema = z.object({
  inputPerMillionUsd: z.number().nonnegative(),
  outputPerMillionUsd: z.number().nonnegative(),
});

const urlString = z.string().refine((value) => {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}, 'Expected a valid URL');

const topicSchema = z.object({
  ticks: z.string().min(1),
  klines: z.string().min(1),
  volatility: z.string().min(1),
  alerts: z.string().min(1),
  investigations: z.string().min(1),
  /** Live progress events for one investigation run. */
  investigationEvents: z.string().min(1),
  dlqSuffix: z.string().min(1),
  replaySuffix: z.string().min(1),
});

export const configSchema = z
  .object({
    app: z.object({
      name: z.string().min(1),
      env: envSchema,
      logLevel: logLevelSchema,
      version: z.string().min(1),
      commit: z.string().min(1),
      repositoryUrl: urlString,
    }),
    api: z.object({
      port: z.number().int().min(1).max(65535),
      corsOrigins: z.array(urlString).min(1),
      rateLimit: z.object({
        windowMs: z.number().int().positive(),
        max: z.number().int().positive(),
      }),
      adminToken: z.string().min(16).optional(),
    }),
    services: z.object({
      host: z.string().min(1),
      producerPort: z.number().int().min(1).max(65535),
      processorPort: z.number().int().min(1).max(65535),
      sinkPort: z.number().int().min(1).max(65535),
      agentsPort: z.number().int().min(1).max(65535),
    }),
    runtime: z.object({
      replayMode: z.boolean(),
    }),
    /**
     * Optional product surfaces that need a backend before they can be shown.
     * The web app hides a nav item when its flag is off, so an unfinished
     * feature is never advertised.
     */
    features: z.object({
      replay: z.boolean(),
      evaluation: z.boolean(),
    }),
    kafka: z.object({
      brokers: z.array(z.string().min(1)).min(1),
      clientId: z.string().min(1),
      topics: topicSchema,
      consumerGroups: z.object({
        processor: z.string().min(1),
        sink: z.string().min(1),
        agents: z.string().min(1),
        api: z.string().min(1),
      }),
    }),
    binance: z.object({
      symbols: z.array(symbolSchema).min(1),
      wsUrls: z.array(urlString).min(1),
      restUrl: urlString,
      backfillMinutes: z.number().int().min(60),
      wsRotateHours: z.number().int().min(1).max(23),
      tradeSampleMs: z.number().int().min(0),
    }),
    detector: z.object({
      baselineWindowMinutes: z.number().int().positive(),
      baselineGridMinutes: z.number().int().positive(),
      baselinePoints: z.number().int().positive(),
      minBaselinePoints: z.number().int().positive(),
      minValidFraction: z.number().min(0.1).max(1),
      minStdRatio: z.number().positive(),
      ewmaLambda: z.number().min(0).max(0.999),
      elevatedZ: z.number().positive(),
      highZ: z.number().positive(),
      exitZ: z.number().positive(),
      exitConfirmMinutes: z.number().int().positive(),
      cooldownMinutes: z.number().int().positive(),
      floors: z.record(z.string(), z.number().positive()),
    }),
    database: z.object({
      url: z.string().min(1),
      /** Connection string for the SELECT-only role used by agent tools. */
      readOnlyUrl: z.string().min(1).optional(),
    }),
    agents: z.object({
      primaryProvider: providerSchema,
      fallbackProvider: providerSchema,
      service: z.object({
        /** Interval for polling queued manual investigation requests. */
        manualPollMs: z.number().int().positive(),
      }),
      models: z.object({
        gemini: z.string().min(1),
        openrouter: z.string().min(1),
        judge: z.string().min(1),
      }),
      budgets: z.object({
        maxLlmCalls: z.number().int().positive(),
        maxTokens: z.number().int().positive(),
        maxOutputTokens: z.number().int().positive(),
        nodeTimeoutMs: z.number().int().positive(),
        totalTimeoutMs: z.number().int().positive(),
        dailyUsd: z.number().positive(),
        maxCostPerCallUsd: z.number().positive(),
      }),
      pricing: z.object({
        gemini: modelPricingSchema,
        openrouter: modelPricingSchema,
      }),
      news: z.object({
        provider: newsProviderSchema,
        endpoint: urlString,
        maxResults: z.number().int().positive(),
        windowHours: z.number().int().positive(),
        /** Directory of frozen replay snapshots, relative to the repo root. */
        cassetteDir: z.string().min(1),
        /** TTL for live Tavily entries; cassette entries never expire. */
        cacheTtlSeconds: z.number().int().positive(),
        /** Maximum paid news calls per UTC day. */
        dailyCreditCap: z.number().int().positive(),
        /** Maximum news provider calls inside one investigation. */
        maxCallsPerInvestigation: z.number().int().positive(),
        /** Read-time filters applied to every provider article. */
        filter: z.object({
          /** Maximum characters kept from a snippet. */
          maxTextChars: z.number().int().positive(),
          /** Maximum characters kept from a title. */
          maxTitleChars: z.number().int().positive(),
          /** Title similarity at which one article counts as a duplicate. */
          titleSimilarity: z.number().min(0).max(1),
        }),
        cassette: z.object({
          /** Days searched before an event window when fetching cassettes. */
          leadInDays: z.number().int().nonnegative(),
        }),
      }),
      routing: z.object({
        /** Elevated tier selects the Market Analyst only above this volume ratio. */
        marketElevatedVolumeRatio: z.number().positive(),
        /** At or above this many elevated peers the move is treated as systemic. */
        systemicPeerCount: z.number().int().positive(),
      }),
      guardrails: z.object({
        /** Relative tolerance for matching a claimed number to tool output. */
        groundednessTolerance: z.number().nonnegative().max(1),
        /** Absolute cap on the LLM risk adjustment; the schema never allows >15. */
        maxRiskAdjustment: z.number().int().min(0).max(15),
      }),
      tools: z.object({
        timeoutMs: z.number().int().positive(),
        /** Postgres statement timeout for tool queries; must stay under timeoutMs. */
        statementTimeoutMs: z.number().int().positive(),
        defaults: z.object({
          volWindowMinutes: z.number().int().positive(),
          correlationWindowMinutes: z.number().int().positive(),
          recentAlertsDays: z.number().int().positive(),
          /** Lookback for `recall_past_investigations`. */
          recallWindowHours: z.number().int().positive(),
          analogueLimit: z.number().int().positive(),
          minAnalogues: z.number().int().positive(),
        }),
        risk: z.object({
          weights: z.object({
            z: z.number().nonnegative(),
            volume: z.number().nonnegative(),
            peers: z.number().nonnegative(),
            analogue: z.number().nonnegative(),
          }),
          bands: z.object({
            medium: z.number().int().min(1).max(100),
            high: z.number().int().min(1).max(100),
            critical: z.number().int().min(1).max(100),
          }),
        }),
      }),
      secrets: z
        .object({
          geminiApiKey: z.string().min(1).optional(),
          openrouterApiKey: z.string().min(1).optional(),
          tavilyApiKey: z.string().min(1).optional(),
        })
        .default({}),
    }),
    telegram: z.object({
      enabled: z.boolean(),
      endpoint: urlString,
      timeoutMs: z.number().int().positive(),
      botToken: z.string().min(1).optional(),
      chatId: z.string().min(1).optional(),
    }),
  })
  .superRefine((config, ctx) => {
    const detector = config.detector;

    if (detector.baselineWindowMinutes % detector.baselineGridMinutes !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['detector', 'baselineGridMinutes'],
        message: 'baselineWindowMinutes must divide evenly by baselineGridMinutes',
      });
    }

    const expectedPoints = detector.baselineWindowMinutes / detector.baselineGridMinutes;
    if (detector.baselinePoints !== expectedPoints) {
      ctx.addIssue({
        code: 'custom',
        path: ['detector', 'baselinePoints'],
        message: `baselinePoints must equal baselineWindowMinutes / baselineGridMinutes (${expectedPoints})`,
      });
    }

    if (detector.minBaselinePoints > detector.baselinePoints) {
      ctx.addIssue({
        code: 'custom',
        path: ['detector', 'minBaselinePoints'],
        message: 'minBaselinePoints cannot exceed baselinePoints',
      });
    }

    if (detector.highZ <= detector.elevatedZ) {
      ctx.addIssue({
        code: 'custom',
        path: ['detector', 'highZ'],
        message: 'highZ must be greater than elevatedZ',
      });
    }

    if (detector.exitZ >= detector.elevatedZ) {
      ctx.addIssue({
        code: 'custom',
        path: ['detector', 'exitZ'],
        message: 'exitZ must be lower than elevatedZ',
      });
    }

    if (!('default' in detector.floors)) {
      ctx.addIssue({
        code: 'custom',
        path: ['detector', 'floors'],
        message: 'floors must include a default value',
      });
    }

    if (new Set(config.binance.symbols).size !== config.binance.symbols.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['binance', 'symbols'],
        message: 'binance.symbols must not contain duplicates',
      });
    }

    const ports = [
      config.api.port,
      config.services.producerPort,
      config.services.processorPort,
      config.services.sinkPort,
      config.services.agentsPort,
    ];
    if (new Set(ports).size !== ports.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['services'],
        message: 'api and service ports must be distinct',
      });
    }

    if (config.telegram.enabled && (!config.telegram.botToken || !config.telegram.chatId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['telegram'],
        message: 'telegram.botToken and telegram.chatId are required when telegram.enabled is true',
      });
    }

    if (config.agents.budgets.maxCostPerCallUsd > config.agents.budgets.dailyUsd) {
      ctx.addIssue({
        code: 'custom',
        path: ['agents', 'budgets', 'maxCostPerCallUsd'],
        message: 'maxCostPerCallUsd cannot exceed the daily USD cap',
      });
    }

    for (const provider of [config.agents.primaryProvider, config.agents.fallbackProvider]) {
      const price = config.agents.pricing[provider];
      if (price.inputPerMillionUsd === 0 && price.outputPerMillionUsd === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['agents', 'pricing', provider],
          message: `pricing for ${provider} must not be zero when it can be called`,
        });
        continue;
      }

      const outputCost =
        (config.agents.budgets.maxOutputTokens / 1_000_000) * price.outputPerMillionUsd;
      if (outputCost > config.agents.budgets.maxCostPerCallUsd) {
        ctx.addIssue({
          code: 'custom',
          path: ['agents', 'budgets', 'maxCostPerCallUsd'],
          message: `maxCostPerCallUsd must cover ${config.agents.budgets.maxOutputTokens} output tokens at ${provider} pricing ($${outputCost.toFixed(6)})`,
        });
      }
    }

    if (config.agents.news.provider === 'tavily' && !config.agents.secrets.tavilyApiKey) {
      ctx.addIssue({
        code: 'custom',
        path: ['agents', 'news', 'provider'],
        message: 'the tavily news provider requires agents.secrets.tavilyApiKey',
      });
    }

    const weights = config.agents.tools.risk.weights;
    const weightSum = weights.z + weights.volume + weights.peers + weights.analogue;
    if (Math.abs(weightSum - 1) > 0.001) {
      ctx.addIssue({
        code: 'custom',
        path: ['agents', 'tools', 'risk', 'weights'],
        message: `risk weights must sum to 1 (got ${weightSum})`,
      });
    }

    const bands = config.agents.tools.risk.bands;
    if (!(bands.medium < bands.high && bands.high < bands.critical)) {
      ctx.addIssue({
        code: 'custom',
        path: ['agents', 'tools', 'risk', 'bands'],
        message: 'risk bands must increase: medium < high < critical',
      });
    }

    if (config.agents.tools.statementTimeoutMs >= config.agents.tools.timeoutMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['agents', 'tools', 'statementTimeoutMs'],
        message: 'statementTimeoutMs must be shorter than the tool timeout',
      });
    }
  });

export type AppConfig = z.infer<typeof configSchema>;

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as UnknownRecord;
  }
  return undefined;
}

function setPath(root: UnknownRecord, path: readonly string[], value: unknown): void {
  if (path.length === 0) return;

  let cursor = root;
  for (const key of path.slice(0, -1)) {
    const existing = asRecord(cursor[key]);
    if (existing) {
      cursor = existing;
    } else {
      const created: UnknownRecord = {};
      cursor[key] = created;
      cursor = created;
    }
  }

  const leaf = path[path.length - 1];
  if (leaf) cursor[leaf] = value;
}

function setFromEnv(
  root: UnknownRecord,
  env: NodeJS.ProcessEnv,
  name: string,
  path: readonly string[],
  transform: (value: string) => unknown = (value) => value,
): void {
  const value = env[name];
  if (value === undefined || value === '') return;
  setPath(root, path, transform(value));
}

const parseCsv = (value: string): string[] =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

const parseBoolean = (value: string): boolean =>
  ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());

const parseNumber = (value: string): number => Number(value);

/**
 * Applies environment overrides to a parsed YAML configuration object.
 * Secrets are only ever read from the environment.
 */
export function applyEnvOverrides(raw: unknown, env: NodeJS.ProcessEnv = process.env): unknown {
  const clone = structuredClone(raw);
  const root = asRecord(clone);
  if (!root) {
    throw new Error('Configuration root must be a YAML object');
  }

  setFromEnv(root, env, 'NODE_ENV', ['app', 'env']);
  setFromEnv(root, env, 'LOG_LEVEL', ['app', 'logLevel']);
  setFromEnv(root, env, 'APP_COMMIT', ['app', 'commit']);
  setFromEnv(root, env, 'APP_VERSION', ['app', 'version']);
  setFromEnv(root, env, 'API_PORT', ['api', 'port'], parseNumber);
  setFromEnv(root, env, 'CORS_ORIGINS', ['api', 'corsOrigins'], parseCsv);
  setFromEnv(root, env, 'API_RATE_LIMIT_MAX', ['api', 'rateLimit', 'max'], parseNumber);
  setFromEnv(root, env, 'API_RATE_LIMIT_WINDOW_MS', ['api', 'rateLimit', 'windowMs'], parseNumber);
  setFromEnv(root, env, 'ADMIN_API_TOKEN', ['api', 'adminToken']);
  setFromEnv(root, env, 'SERVICE_HEALTH_HOST', ['services', 'host']);
  setFromEnv(root, env, 'PRODUCER_PORT', ['services', 'producerPort'], parseNumber);
  setFromEnv(root, env, 'PROCESSOR_PORT', ['services', 'processorPort'], parseNumber);
  setFromEnv(root, env, 'SINK_PORT', ['services', 'sinkPort'], parseNumber);
  setFromEnv(root, env, 'AGENTS_PORT', ['services', 'agentsPort'], parseNumber);
  if (env.REPLAY_MODE !== undefined && env.REPLAY_MODE !== '') {
    setPath(root, ['runtime', 'replayMode'], parseBoolean(env.REPLAY_MODE));
  }
  setFromEnv(root, env, 'FEATURE_REPLAY', ['features', 'replay'], parseBoolean);
  setFromEnv(root, env, 'FEATURE_EVALUATION', ['features', 'evaluation'], parseBoolean);

  setFromEnv(root, env, 'KAFKA_BROKERS', ['kafka', 'brokers'], parseCsv);
  setFromEnv(root, env, 'KAFKA_CLIENT_ID', ['kafka', 'clientId']);

  setFromEnv(root, env, 'BINANCE_SYMBOLS', ['binance', 'symbols'], parseCsv);
  setFromEnv(root, env, 'BINANCE_REST_URL', ['binance', 'restUrl']);
  setFromEnv(root, env, 'BINANCE_WS_URLS', ['binance', 'wsUrls'], parseCsv);
  setFromEnv(root, env, 'BINANCE_BACKFILL_MINUTES', ['binance', 'backfillMinutes'], parseNumber);
  setFromEnv(root, env, 'BINANCE_TRADE_SAMPLE_MS', ['binance', 'tradeSampleMs'], parseNumber);

  setFromEnv(root, env, 'DETECTOR_ELEVATED_Z', ['detector', 'elevatedZ'], parseNumber);
  setFromEnv(root, env, 'DETECTOR_HIGH_Z', ['detector', 'highZ'], parseNumber);
  setFromEnv(root, env, 'DETECTOR_EXIT_Z', ['detector', 'exitZ'], parseNumber);
  setFromEnv(root, env, 'DETECTOR_COOLDOWN_MINUTES', ['detector', 'cooldownMinutes'], parseNumber);

  setFromEnv(root, env, 'DATABASE_URL', ['database', 'url']);
  setFromEnv(root, env, 'DATABASE_READONLY_URL', ['database', 'readOnlyUrl']);

  setFromEnv(root, env, 'PRIMARY_LLM_PROVIDER', ['agents', 'primaryProvider']);
  setFromEnv(root, env, 'FALLBACK_LLM_PROVIDER', ['agents', 'fallbackProvider']);
  setFromEnv(
    root,
    env,
    'AGENTS_MANUAL_POLL_MS',
    ['agents', 'service', 'manualPollMs'],
    parseNumber,
  );
  setFromEnv(root, env, 'GEMINI_MODEL', ['agents', 'models', 'gemini']);
  setFromEnv(root, env, 'OPENROUTER_MODEL', ['agents', 'models', 'openrouter']);
  setFromEnv(root, env, 'JUDGE_MODEL', ['agents', 'models', 'judge']);
  setFromEnv(
    root,
    env,
    'RECALL_WINDOW_HOURS',
    ['agents', 'tools', 'defaults', 'recallWindowHours'],
    parseNumber,
  );
  setFromEnv(root, env, 'LLM_MAX_CALLS', ['agents', 'budgets', 'maxLlmCalls'], parseNumber);
  setFromEnv(root, env, 'LLM_MAX_TOKENS', ['agents', 'budgets', 'maxTokens'], parseNumber);
  setFromEnv(
    root,
    env,
    'LLM_MAX_OUTPUT_TOKENS',
    ['agents', 'budgets', 'maxOutputTokens'],
    parseNumber,
  );
  setFromEnv(root, env, 'LLM_NODE_TIMEOUT_MS', ['agents', 'budgets', 'nodeTimeoutMs'], parseNumber);
  setFromEnv(
    root,
    env,
    'LLM_TOTAL_TIMEOUT_MS',
    ['agents', 'budgets', 'totalTimeoutMs'],
    parseNumber,
  );
  setFromEnv(root, env, 'LLM_DAILY_BUDGET_USD', ['agents', 'budgets', 'dailyUsd'], parseNumber);
  setFromEnv(
    root,
    env,
    'LLM_MAX_COST_PER_CALL_USD',
    ['agents', 'budgets', 'maxCostPerCallUsd'],
    parseNumber,
  );
  setFromEnv(root, env, 'NEWS_PROVIDER', ['agents', 'news', 'provider']);
  setFromEnv(root, env, 'NEWS_ENDPOINT', ['agents', 'news', 'endpoint']);
  setFromEnv(root, env, 'NEWS_MAX_RESULTS', ['agents', 'news', 'maxResults'], parseNumber);
  setFromEnv(root, env, 'NEWS_WINDOW_HOURS', ['agents', 'news', 'windowHours'], parseNumber);
  setFromEnv(root, env, 'NEWS_CASSETTE_DIR', ['agents', 'news', 'cassetteDir']);
  setFromEnv(
    root,
    env,
    'NEWS_CACHE_TTL_SECONDS',
    ['agents', 'news', 'cacheTtlSeconds'],
    parseNumber,
  );
  setFromEnv(root, env, 'NEWS_DAILY_CREDIT_CAP', ['agents', 'news', 'dailyCreditCap'], parseNumber);
  setFromEnv(
    root,
    env,
    'NEWS_MAX_CALLS_PER_INVESTIGATION',
    ['agents', 'news', 'maxCallsPerInvestigation'],
    parseNumber,
  );
  setFromEnv(
    root,
    env,
    'NEWS_FILTER_MAX_TEXT_CHARS',
    ['agents', 'news', 'filter', 'maxTextChars'],
    parseNumber,
  );
  setFromEnv(
    root,
    env,
    'NEWS_FILTER_MAX_TITLE_CHARS',
    ['agents', 'news', 'filter', 'maxTitleChars'],
    parseNumber,
  );
  setFromEnv(
    root,
    env,
    'NEWS_FILTER_TITLE_SIMILARITY',
    ['agents', 'news', 'filter', 'titleSimilarity'],
    parseNumber,
  );
  setFromEnv(
    root,
    env,
    'NEWS_CASSETTE_LEAD_IN_DAYS',
    ['agents', 'news', 'cassette', 'leadInDays'],
    parseNumber,
  );
  setFromEnv(root, env, 'TOOL_TIMEOUT_MS', ['agents', 'tools', 'timeoutMs'], parseNumber);
  setFromEnv(
    root,
    env,
    'TOOL_STATEMENT_TIMEOUT_MS',
    ['agents', 'tools', 'statementTimeoutMs'],
    parseNumber,
  );

  setFromEnv(root, env, 'GEMINI_API_KEY', ['agents', 'secrets', 'geminiApiKey']);
  setFromEnv(root, env, 'OPENROUTER_API_KEY', ['agents', 'secrets', 'openrouterApiKey']);
  setFromEnv(root, env, 'TAVILY_API_KEY', ['agents', 'secrets', 'tavilyApiKey']);

  setFromEnv(root, env, 'TELEGRAM_BOT_TOKEN', ['telegram', 'botToken']);
  setFromEnv(root, env, 'TELEGRAM_CHAT_ID', ['telegram', 'chatId']);
  setFromEnv(root, env, 'TELEGRAM_ENDPOINT', ['telegram', 'endpoint']);
  setFromEnv(root, env, 'TELEGRAM_TIMEOUT_MS', ['telegram', 'timeoutMs'], parseNumber);
  if (env.TELEGRAM_ENABLED !== undefined && env.TELEGRAM_ENABLED !== '') {
    setPath(root, ['telegram', 'enabled'], parseBoolean(env.TELEGRAM_ENABLED));
  } else if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    setPath(root, ['telegram', 'enabled'], true);
  }

  return root;
}

/**
 * Parses a raw configuration object and applies environment overrides.
 * Throws a ZodError when the resulting configuration is invalid.
 */
export function parseConfig(raw: unknown, env: NodeJS.ProcessEnv = process.env): AppConfig {
  return configSchema.parse(applyEnvOverrides(raw, env));
}

export interface LoadConfigOptions {
  path?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Loads YAML configuration from disk, then applies environment overrides.
 * Defaults to config/default.yaml relative to the current working directory.
 */
export function loadConfig(options: LoadConfigOptions = {}): AppConfig {
  const env = options.env ?? process.env;
  const path = options.path ?? env.CONFIG_PATH ?? resolve(process.cwd(), 'config/default.yaml');
  const raw: unknown = parseYaml(readFileSync(path, 'utf8'));
  return parseConfig(raw, env);
}

export * from './hash.js';
