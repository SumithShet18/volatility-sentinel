import { AlertTriangle, CheckCircle2, Siren } from 'lucide-react';
import type { Tier } from '@volsentry/schemas';
import { cn } from './ui/utils';

const TIER_STYLE: Record<Tier, { icon: typeof CheckCircle2; className: string; label: string }> = {
  Normal: {
    icon: CheckCircle2,
    className: 'border-line bg-panel-muted text-muted',
    label: 'Normal',
  },
  Elevated: {
    icon: AlertTriangle,
    className: 'border-warn/40 bg-warn/15 text-warn',
    label: 'Elevated',
  },
  High: {
    icon: Siren,
    className: 'border-danger/40 bg-danger/15 text-danger',
    label: 'High',
  },
};

const TIER_EXPLANATION: Record<Tier, string> = {
  Normal: 'Normal: the price swings are within the usual range.',
  Elevated: 'Elevated: unusual. The swings are bigger than normal.',
  High: 'High: very unusual. The swings are far bigger than normal.',
};

/**
 * A detector state. The colour is never the only signal: every badge carries
 * an icon and a word as well.
 */
export function TierBadge({
  tier,
  size = 'md',
  className,
}: {
  tier: Tier | null | undefined;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const value: Tier = tier ?? 'Normal';
  const { icon: Icon, className: tone, label } = TIER_STYLE[value];
  const sizes = {
    sm: 'px-1.5 py-0.5 text-[10px] gap-1',
    md: 'px-2 py-0.5 text-[11px] gap-1',
    lg: 'px-2.5 py-1 text-xs gap-1.5',
  } as const;

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border font-semibold uppercase tracking-wide',
        tone,
        sizes[size],
        className,
      )}
      title={TIER_EXPLANATION[value]}
    >
      <Icon size={size === 'sm' ? 11 : 13} aria-hidden="true" />
      {label}
    </span>
  );
}

export { TIER_EXPLANATION };
