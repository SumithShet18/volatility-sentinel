import { Link } from 'react-router';
import type { ConfigResponse } from '@volsentry/schemas';

export const DISCLAIMER = 'Monitoring only. Not financial or trading advice.';

export function Footer({ config }: { config: ConfigResponse | null | undefined }) {
  const detector = config?.detector ?? {};
  const baselinePoints =
    typeof detector.baselinePoints === 'number' ? detector.baselinePoints : null;
  const baselineGridMinutes =
    typeof detector.baselineGridMinutes === 'number' ? detector.baselineGridMinutes : null;

  return (
    <footer className="mt-10 border-t border-line bg-panel">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-5 text-xs text-muted sm:px-6">
        <p className="text-sm font-semibold text-fg">{DISCLAIMER}</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span>
            Volatility Sentinel · detector config{' '}
            <code className="font-mono text-fg">{config?.configVersion ?? 'not available'}</code>
            {config ? ` · ${config.app.env}` : ''}
          </span>
          <span className="font-mono">
            {baselinePoints !== null && baselineGridMinutes !== null
              ? `Baselines: ${baselinePoints} non-overlapping ${baselineGridMinutes}m points`
              : 'Baselines: not available'}
          </span>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span className="font-mono">
            version {config?.app.version ?? 'not available'} · commit{' '}
            {config?.app.commit ?? 'not available'}
          </span>
          <span className="flex items-center gap-3">
            <a href="/docs" target="_blank" rel="noreferrer" className="hover:text-brand">
              API documentation
            </a>
            <Link to="/how-it-works" className="hover:text-brand">
              How it works
            </Link>
          </span>
        </div>
      </div>
    </footer>
  );
}
