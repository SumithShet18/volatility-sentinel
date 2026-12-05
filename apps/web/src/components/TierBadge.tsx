import type { Tier } from '../lib/api';

const STYLES: Record<Tier, string> = {
  Normal: 'bg-slate-800/80 text-slate-300 border-slate-700',
  Elevated: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  High: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
};

export function TierBadge({
  tier,
  size = 'md',
}: {
  tier: Tier | null | undefined;
  size?: 'sm' | 'md' | 'lg';
}) {
  const value: Tier = tier ?? 'Normal';
  const sizes = {
    sm: 'px-1.5 py-0.5 text-[10px]',
    md: 'px-2 py-0.5 text-[11px]',
    lg: 'px-2.5 py-1 text-xs',
  } as const;

  return (
    <span
      className={`inline-flex items-center rounded border font-mono font-bold uppercase tracking-wider ${STYLES[value]} ${sizes[size]}`}
    >
      {value}
    </span>
  );
}
