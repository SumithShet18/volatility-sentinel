import type { Symbol } from '@volsentry/schemas';
import { cn } from './ui/utils';

const CONFIG: Record<Symbol, { label: string; dot: string; text: string; ring: string }> = {
  BTCUSDT: {
    label: 'BTC',
    dot: 'bg-amber-500',
    text: 'text-amber-600 dark:text-amber-300',
    ring: 'border-amber-500/40',
  },
  ETHUSDT: {
    label: 'ETH',
    dot: 'bg-indigo-500',
    text: 'text-indigo-600 dark:text-indigo-300',
    ring: 'border-indigo-500/40',
  },
  SOLUSDT: {
    label: 'SOL',
    dot: 'bg-violet-500',
    text: 'text-violet-600 dark:text-violet-300',
    ring: 'border-violet-500/40',
  },
};

interface Props {
  symbol: Symbol;
  size?: 'sm' | 'md' | 'lg';
  showName?: boolean;
}

export function CoinChip({ symbol, size = 'md', showName = false }: Props) {
  const config = CONFIG[symbol] ?? CONFIG.BTCUSDT;
  const sizes = {
    sm: 'px-1.5 py-0.5 text-[10px] gap-1',
    md: 'px-2 py-1 text-xs gap-1.5',
    lg: 'px-2.5 py-1.5 text-sm gap-2',
  } as const;

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border bg-panel font-mono font-bold',
        config.ring,
        config.text,
        sizes[size],
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', config.dot)} aria-hidden="true" />
      {config.label}
      {showName && <span className="font-sans font-medium text-muted">/USDT</span>}
    </span>
  );
}
