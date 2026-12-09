import type { AppConfig } from '@volsentry/config';
import type { InvestigationReport } from '@volsentry/schemas';

export interface TelegramNotifier {
  readonly enabled: boolean;
  notify(report: InvestigationReport): Promise<void>;
}

export interface TelegramOptions {
  config: AppConfig['telegram'];
  fetch?: typeof fetch;
}

/**
 * Telegram delivery for High and Critical risk reports. The endpoint and
 * timeout are configuration; the bot token is only ever read from the
 * environment and never logged. Delivery is best-effort: a failed message does
 * not invalidate a persisted report.
 */
export function createTelegramNotifier(options: TelegramOptions): TelegramNotifier {
  const { config } = options;
  const fetchImpl = options.fetch ?? fetch;
  const enabled = config.enabled && Boolean(config.botToken) && Boolean(config.chatId);

  return {
    enabled,
    async notify(report) {
      if (!enabled) return;
      if (report.risk.level !== 'High' && report.risk.level !== 'Critical') return;

      const base = config.endpoint.replace(/\/+$/, '');
      const url = `${base}/bot${config.botToken ?? ''}/sendMessage`;
      const text = [
        `${report.headline}`,
        `Risk: ${report.risk.level} (${report.risk.score}/100) · ${report.symbol}`,
        report.executiveSummary,
        `Investigation ${report.investigationId}`,
      ].join('\n');

      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: config.chatId, text, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(
          `telegram delivery failed with ${response.status}${detail ? `: ${detail}` : ''}`,
        );
      }
    },
  };
}
