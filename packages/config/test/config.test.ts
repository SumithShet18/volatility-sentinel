import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import { applyEnvOverrides, configVersion, loadConfig, parseConfig } from '../src/index.js';

const configPath = fileURLToPath(new URL('../../../config/default.yaml', import.meta.url));

function baseRaw(): Record<string, unknown> {
  return parseYaml(readFileSync(configPath, 'utf8')) as Record<string, unknown>;
}

function nested(raw: Record<string, unknown>, key: string): Record<string, unknown> {
  return raw[key] as Record<string, unknown>;
}

describe('configuration', () => {
  it('parses the committed defaults', () => {
    const config = parseConfig(baseRaw(), {});

    expect(config.app.name).toBe('volatility-sentinel');
    expect(config.detector.baselinePoints).toBe(96);
    expect(config.detector.baselineWindowMinutes / config.detector.baselineGridMinutes).toBe(96);
    expect(config.binance.symbols).toEqual(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
    expect(config.api.corsOrigins).toEqual(['http://localhost:3000']);
    expect(config.services).toEqual({
      host: '127.0.0.1',
      producerPort: 3002,
      processorPort: 3003,
      sinkPort: 3004,
      agentsPort: 3005,
    });
    expect(config.runtime.replayMode).toBe(false);
    expect(config.telegram.enabled).toBe(false);
    expect(config.agents.secrets).toEqual({});
    expect(config.agents.news.filter).toEqual({
      maxTextChars: 600,
      maxTitleChars: 200,
      titleSimilarity: 0.8,
    });
    expect(config.agents.news.cassette).toEqual({ leadInDays: 2 });
  });

  it('applies every supported environment override', () => {
    const config = parseConfig(baseRaw(), {
      NODE_ENV: 'production',
      LOG_LEVEL: 'debug',
      API_PORT: '4000',
      SERVICE_HEALTH_HOST: 'services.internal',
      PRODUCER_PORT: '4102',
      PROCESSOR_PORT: '4103',
      SINK_PORT: '4104',
      AGENTS_PORT: '4105',
      REPLAY_MODE: 'true',
      CORS_ORIGINS: 'https://one.example, https://two.example',
      API_RATE_LIMIT_MAX: '5000',
      API_RATE_LIMIT_WINDOW_MS: '30000',
      ADMIN_API_TOKEN: '0123456789abcdef',
      KAFKA_BROKERS: 'kafka-1:9092, ,kafka-2:9092',
      KAFKA_CLIENT_ID: 'test-client',
      BINANCE_SYMBOLS: 'BTCUSDT,SOLUSDT',
      BINANCE_REST_URL: 'https://data-api.binance.vision/api/v3/klines',
      BINANCE_WS_URLS: 'wss://one.example/stream,wss://two.example/stream',
      BINANCE_BACKFILL_MINUTES: '120',
      BINANCE_TRADE_SAMPLE_MS: '0',
      DETECTOR_ELEVATED_Z: '3.5',
      DETECTOR_HIGH_Z: '6',
      DETECTOR_EXIT_Z: '1.2',
      DETECTOR_COOLDOWN_MINUTES: '45',
      DATABASE_URL: 'postgres://user:pass@db:5432/test',
      DATABASE_READONLY_URL: 'postgres://ro:pass@db:5432/test',
      PRIMARY_LLM_PROVIDER: 'openrouter',
      FALLBACK_LLM_PROVIDER: 'gemini',
      AGENTS_MANUAL_POLL_MS: '1500',
      GEMINI_MODEL: 'gemini-test',
      OPENROUTER_MODEL: 'openrouter-test',
      JUDGE_MODEL: 'judge-test',
      LLM_MAX_CALLS: '7',
      LLM_MAX_TOKENS: '1000',
      LLM_MAX_OUTPUT_TOKENS: '512',
      LLM_NODE_TIMEOUT_MS: '1000',
      LLM_TOTAL_TIMEOUT_MS: '2000',
      LLM_DAILY_BUDGET_USD: '1.5',
      LLM_MAX_COST_PER_CALL_USD: '0.02',
      NEWS_PROVIDER: 'none',
      NEWS_ENDPOINT: 'https://news.example/search',
      NEWS_MAX_RESULTS: '3',
      NEWS_WINDOW_HOURS: '12',
      NEWS_CASSETTE_DIR: 'eval/test-cassettes',
      NEWS_CACHE_TTL_SECONDS: '120',
      NEWS_DAILY_CREDIT_CAP: '7',
      NEWS_MAX_CALLS_PER_INVESTIGATION: '2',
      NEWS_FILTER_MAX_TEXT_CHARS: '900',
      NEWS_FILTER_MAX_TITLE_CHARS: '250',
      NEWS_FILTER_TITLE_SIMILARITY: '0.75',
      NEWS_CASSETTE_LEAD_IN_DAYS: '3',
      TOOL_TIMEOUT_MS: '2500',
      TOOL_STATEMENT_TIMEOUT_MS: '2000',
      GEMINI_API_KEY: 'gemini-key',
      OPENROUTER_API_KEY: 'openrouter-key',
      TAVILY_API_KEY: 'tavily-key',
      TELEGRAM_BOT_TOKEN: 'bot-token',
      TELEGRAM_CHAT_ID: 'chat-id',
      TELEGRAM_ENDPOINT: 'https://tg.example',
      TELEGRAM_TIMEOUT_MS: '2500',
    });

    expect(config.app).toEqual({
      name: 'volatility-sentinel',
      env: 'production',
      logLevel: 'debug',
      version: '0.1.0',
      commit: 'unknown',
      repositoryUrl: 'https://github.com/SumithShet18/volatility-sentinel',
    });
    expect(config.api.port).toBe(4000);
    expect(config.api.corsOrigins).toEqual(['https://one.example', 'https://two.example']);
    expect(config.api.rateLimit).toEqual({ max: 5000, windowMs: 30000 });
    expect(config.api.adminToken).toBe('0123456789abcdef');
    expect(config.services).toEqual({
      host: 'services.internal',
      producerPort: 4102,
      processorPort: 4103,
      sinkPort: 4104,
      agentsPort: 4105,
    });
    expect(config.runtime.replayMode).toBe(true);
    expect(config.kafka.brokers).toEqual(['kafka-1:9092', 'kafka-2:9092']);
    expect(config.kafka.clientId).toBe('test-client');
    expect(config.binance.symbols).toEqual(['BTCUSDT', 'SOLUSDT']);
    expect(config.binance.restUrl).toBe('https://data-api.binance.vision/api/v3/klines');
    expect(config.binance.wsUrls).toEqual(['wss://one.example/stream', 'wss://two.example/stream']);
    expect(config.binance.backfillMinutes).toBe(120);
    expect(config.binance.tradeSampleMs).toBe(0);
    expect(config.detector.elevatedZ).toBe(3.5);
    expect(config.detector.highZ).toBe(6);
    expect(config.detector.exitZ).toBe(1.2);
    expect(config.detector.cooldownMinutes).toBe(45);
    expect(config.database.url).toBe('postgres://user:pass@db:5432/test');
    expect(config.database.readOnlyUrl).toBe('postgres://ro:pass@db:5432/test');
    expect(config.agents.primaryProvider).toBe('openrouter');
    expect(config.agents.fallbackProvider).toBe('gemini');
    expect(config.agents.service.manualPollMs).toBe(1500);
    expect(config.agents.models).toEqual({
      gemini: 'gemini-test',
      openrouter: 'openrouter-test',
      judge: 'judge-test',
    });
    expect(config.agents.budgets).toEqual({
      maxLlmCalls: 7,
      maxTokens: 1000,
      maxOutputTokens: 512,
      nodeTimeoutMs: 1000,
      totalTimeoutMs: 2000,
      dailyUsd: 1.5,
      maxCostPerCallUsd: 0.02,
    });
    expect(config.agents.pricing.gemini.outputPerMillionUsd).toBe(2.5);
    expect(config.agents.news).toEqual({
      provider: 'none',
      endpoint: 'https://news.example/search',
      maxResults: 3,
      windowHours: 12,
      cassetteDir: 'eval/test-cassettes',
      cacheTtlSeconds: 120,
      dailyCreditCap: 7,
      maxCallsPerInvestigation: 2,
      filter: {
        maxTextChars: 900,
        maxTitleChars: 250,
        titleSimilarity: 0.75,
      },
      cassette: { leadInDays: 3 },
    });
    expect(config.agents.tools.timeoutMs).toBe(2500);
    expect(config.agents.tools.statementTimeoutMs).toBe(2000);
    expect(config.agents.routing).toEqual({
      marketElevatedVolumeRatio: 2,
      systemicPeerCount: 2,
    });
    expect(config.agents.tools.risk.weights.z).toBe(0.45);
    expect(config.agents.tools.risk.bands).toEqual({ medium: 40, high: 65, critical: 85 });
    expect(config.agents.secrets).toEqual({
      geminiApiKey: 'gemini-key',
      openrouterApiKey: 'openrouter-key',
      tavilyApiKey: 'tavily-key',
    });
    expect(config.telegram).toEqual({
      enabled: true,
      endpoint: 'https://tg.example',
      timeoutMs: 2500,
      botToken: 'bot-token',
      chatId: 'chat-id',
    });
  });

  it('keeps Telegram disabled when explicitly disabled', () => {
    const config = parseConfig(baseRaw(), {
      TELEGRAM_BOT_TOKEN: 'bot-token',
      TELEGRAM_CHAT_ID: 'chat-id',
      TELEGRAM_ENABLED: 'false',
    });

    expect(config.telegram.enabled).toBe(false);
  });

  it('accepts enabling Telegram with both secrets', () => {
    const config = parseConfig(baseRaw(), {
      TELEGRAM_ENABLED: 'yes',
      TELEGRAM_BOT_TOKEN: 'bot-token',
      TELEGRAM_CHAT_ID: 'chat-id',
    });

    expect(config.telegram.enabled).toBe(true);
  });

  it('rejects Telegram enabled without secrets', () => {
    expect(() => parseConfig(baseRaw(), { TELEGRAM_ENABLED: 'true' })).toThrow(/botToken/);
  });

  it('rejects highZ not above elevatedZ', () => {
    const raw = baseRaw();
    nested(raw, 'detector').highZ = 2;
    expect(() => parseConfig(raw, {})).toThrow(/highZ/);
  });

  it('rejects exitZ not below elevatedZ', () => {
    const raw = baseRaw();
    nested(raw, 'detector').exitZ = 4;
    expect(() => parseConfig(raw, {})).toThrow(/exitZ/);
  });

  it('rejects an inconsistent baseline point count', () => {
    const raw = baseRaw();
    nested(raw, 'detector').baselinePoints = 1440;
    expect(() => parseConfig(raw, {})).toThrow(/baselinePoints/);
  });

  it('rejects a baseline grid that does not divide the window', () => {
    const raw = baseRaw();
    nested(raw, 'detector').baselineGridMinutes = 7;
    expect(() => parseConfig(raw, {})).toThrow(/divide/);
  });

  it('rejects a minimum baseline larger than the window', () => {
    const raw = baseRaw();
    nested(raw, 'detector').minBaselinePoints = 200;
    expect(() => parseConfig(raw, {})).toThrow(/minBaselinePoints/);
  });

  it('requires a default volatility floor', () => {
    const raw = baseRaw();
    delete nested(raw, 'detector').floors;
    nested(raw, 'detector').floors = { BTCUSDT: 0.001 };
    expect(() => parseConfig(raw, {})).toThrow(/default/);
  });

  it('rejects duplicate symbols', () => {
    const raw = baseRaw();
    nested(raw, 'binance').symbols = ['BTCUSDT', 'BTCUSDT'];
    expect(() => parseConfig(raw, {})).toThrow(/duplicates/);
  });

  it('rejects shared service ports', () => {
    const raw = baseRaw();
    nested(raw, 'services').processorPort = 3001;
    expect(() => parseConfig(raw, {})).toThrow(/ports/);
  });

  it('rejects a per-call reservation above the daily cap', () => {
    const raw = baseRaw();
    nested(nested(raw, 'agents'), 'budgets').maxCostPerCallUsd = 10;
    expect(() => parseConfig(raw, {})).toThrow(/maxCostPerCallUsd/);
  });

  it('rejects zero pricing for a callable provider', () => {
    const raw = baseRaw();
    nested(nested(raw, 'agents'), 'pricing').gemini = {
      inputPerMillionUsd: 0,
      outputPerMillionUsd: 0,
    };
    expect(() => parseConfig(raw, {})).toThrow(/pricing for gemini/);
  });

  it('rejects a per-call reservation that cannot cover the output budget', () => {
    const raw = baseRaw();
    const budgets = nested(nested(raw, 'agents'), 'budgets');
    budgets.maxOutputTokens = 100_000;
    budgets.maxCostPerCallUsd = 0.05;
    expect(() => parseConfig(raw, {})).toThrow(/output tokens/);
  });

  it('rejects a title similarity outside 0..1', () => {
    const raw = baseRaw();
    nested(nested(nested(raw, 'agents'), 'news'), 'filter').titleSimilarity = 1.5;
    expect(() => parseConfig(raw, {})).toThrow(/titleSimilarity/);
  });

  it('rejects a non-positive news text limit', () => {
    const raw = baseRaw();
    nested(nested(nested(raw, 'agents'), 'news'), 'filter').maxTextChars = 0;
    expect(() => parseConfig(raw, {})).toThrow(/maxTextChars/);
  });

  it('rejects a negative cassette lead-in', () => {
    const raw = baseRaw();
    nested(nested(nested(raw, 'agents'), 'news'), 'cassette').leadInDays = -1;
    expect(() => parseConfig(raw, {})).toThrow(/leadInDays/);
  });

  it('rejects a news provider without an API key', () => {
    const raw = baseRaw();
    nested(nested(raw, 'agents'), 'news').provider = 'tavily';
    expect(() => parseConfig(raw, {})).toThrow(/tavilyApiKey/);
  });

  it('rejects risk weights that do not sum to 1', () => {
    const raw = baseRaw();
    const risk = nested(nested(nested(raw, 'agents'), 'tools'), 'risk') as Record<string, unknown>;
    risk.weights = { z: 0.5, volume: 0.2, peers: 0.15, analogue: 0.2 };
    expect(() => parseConfig(raw, {})).toThrow(/weights/);
  });

  it('rejects risk bands that are not ascending', () => {
    const raw = baseRaw();
    const risk = nested(nested(nested(raw, 'agents'), 'tools'), 'risk') as Record<string, unknown>;
    risk.bands = { medium: 65, high: 40, critical: 85 };
    expect(() => parseConfig(raw, {})).toThrow(/bands/);
  });

  it('rejects a statement timeout that is not shorter than the tool timeout', () => {
    const raw = baseRaw();
    const tools = nested(nested(raw, 'agents'), 'tools') as Record<string, unknown>;
    tools.statementTimeoutMs = 20_000;
    tools.timeoutMs = 10_000;
    expect(() => parseConfig(raw, {})).toThrow(/statementTimeoutMs/);
  });

  it('rejects a missing root section', () => {
    const raw = baseRaw();
    delete raw.app;
    expect(() => parseConfig(raw, {})).toThrow(/app/);
  });

  it('rejects invalid numbers and URLs from the environment', () => {
    expect(() => parseConfig(baseRaw(), { API_PORT: '0' })).toThrow(/port/);
    expect(() => parseConfig(baseRaw(), { CORS_ORIGINS: 'not-a-url' })).toThrow(/URL/);
  });

  it('rejects a non-object configuration root', () => {
    expect(() => applyEnvOverrides(null, {})).toThrow(/root/);
  });

  it('loads from an explicit path and honours CONFIG_PATH', () => {
    const fromOption = loadConfig({ path: configPath, env: {} });
    const fromEnv = loadConfig({ env: { CONFIG_PATH: configPath } });

    expect(fromOption.detector.baselinePoints).toBe(96);
    expect(fromEnv.detector.baselinePoints).toBe(96);
  });

  it('hashes equal configuration blocks equally', () => {
    const first = configVersion({ b: 2, a: { d: 4, c: 3 } });
    const second = configVersion({ a: { c: 3, d: 4 }, b: 2 });

    expect(first).toBe(second);
    expect(first).toMatch(/^[a-f0-9]{12}$/);
    expect(configVersion({ b: 3, a: { c: 3, d: 4 } })).not.toBe(first);
  });
});
