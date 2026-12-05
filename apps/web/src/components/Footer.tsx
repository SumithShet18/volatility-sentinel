import type { PublicConfig } from '../lib/api';

export function Footer({ config }: { config: PublicConfig | null }) {
  return (
    <footer className="mt-10 border-t border-slate-800/80 bg-slate-950/80">
      <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-5 text-[11px] text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <span>
          Volatility Sentinel · detector config{' '}
          <code className="text-slate-400">{config?.configVersion ?? 'unavailable'}</code>
          {config && ` · ${config.app.env}`}
        </span>
        <span className="font-mono">
          Baselines: {config ? String(config.detector.baselinePoints ?? 96) : '96'} non-overlapping
          15m points · no synthetic data
        </span>
      </div>
    </footer>
  );
}
