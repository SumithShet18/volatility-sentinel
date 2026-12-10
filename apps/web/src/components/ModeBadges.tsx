import { Bot, Newspaper } from 'lucide-react';
import type { ConfigResponse } from '@volsentry/schemas';
import { cn } from './ui/utils';

/**
 * The AI transparency badge. It states exactly how the agent layer is
 * answering right now, so a visitor is never misled about what was written by
 * a model and what was written by a rule.
 */
export function AiModeBadge({
  config,
  className,
}: {
  config: ConfigResponse | null | undefined;
  className?: string;
}) {
  if (!config) return null;
  const { mode, model } = config.llm;
  const label =
    mode === 'live'
      ? `AI: live (${model ?? 'model configured'})`
      : mode === 'recorded'
        ? 'AI: recorded responses'
        : 'AI: rule-based stub';
  const tone =
    mode === 'live'
      ? 'border-brand/40 bg-brand-soft text-brand'
      : mode === 'recorded'
        ? 'border-info/40 bg-info/15 text-info'
        : 'border-line bg-panel-muted text-muted';

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium',
        tone,
        className,
      )}
      title="How the agent layer is answering right now."
    >
      <Bot size={12} aria-hidden="true" />
      {label}
    </span>
  );
}

/** The news transparency badge, backed by the same public configuration. */
export function NewsModeBadge({
  config,
  className,
}: {
  config: ConfigResponse | null | undefined;
  className?: string;
}) {
  if (!config) return null;
  const provider = config.news.provider;
  const label =
    provider === 'tavily'
      ? 'News: live search'
      : provider === 'cassette'
        ? 'News: cached articles'
        : 'News: off';
  const tone =
    provider === 'tavily'
      ? 'border-brand/40 bg-brand-soft text-brand'
      : provider === 'cassette'
        ? 'border-info/40 bg-info/15 text-info'
        : 'border-line bg-panel-muted text-muted';

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium',
        tone,
        className,
      )}
      title="Where news evidence comes from right now."
    >
      <Newspaper size={12} aria-hidden="true" />
      {label}
    </span>
  );
}
