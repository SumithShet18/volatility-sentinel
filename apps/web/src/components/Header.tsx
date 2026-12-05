import { useState } from 'react';
import {
  Activity,
  BarChart3,
  BellRing,
  Bot,
  CalendarSearch,
  ExternalLink,
  GitBranch,
  Info,
  Menu,
  Radio,
  Scale,
  X,
} from 'lucide-react';
import type { Health } from '../lib/api';

export type PageId =
  'live' | 'agents' | 'historical' | 'event-study' | 'compare' | 'alerts' | 'pipeline' | 'about';

const NAV: Array<{ id: PageId; label: string; icon: typeof Activity }> = [
  { id: 'live', label: 'Live Monitor', icon: Activity },
  { id: 'agents', label: 'Agents', icon: Bot },
  { id: 'historical', label: 'Historical', icon: BarChart3 },
  { id: 'event-study', label: 'Event Study', icon: CalendarSearch },
  { id: 'compare', label: 'Compare', icon: Scale },
  { id: 'alerts', label: 'Alerts Log', icon: BellRing },
  { id: 'pipeline', label: 'Pipeline', icon: GitBranch },
  { id: 'about', label: 'Methodology', icon: Info },
];

function StatusPill({ health, error }: { health: Health | null; error: string | null }) {
  const state = error ? 'offline' : !health ? 'checking' : health.status;
  const styles = {
    ok: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    degraded: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    offline: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
    checking: 'border-slate-700 bg-slate-900 text-slate-400',
  } as const;
  const label = {
    ok: 'API connected',
    degraded: 'API degraded',
    offline: 'API unreachable',
    checking: 'Checking API…',
  } as const;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-mono font-bold ${styles[state]}`}
    >
      <Radio size={11} className={state === 'ok' ? 'animate-pulse' : ''} />
      {label[state]}
    </span>
  );
}

export function Header({
  activePage,
  onPageChange,
  health,
  healthError,
}: {
  activePage: PageId;
  onPageChange: (page: PageId) => void;
  health: Health | null;
  healthError: string | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-3 sm:px-6">
        <div className="flex h-16 items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/40 bg-gradient-to-br from-cyan-500/20 to-blue-600/30 shadow-[0_0_15px_rgba(6,182,212,0.25)]">
              <Activity size={20} className="text-cyan-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold tracking-tight text-slate-100 sm:text-lg">
                  Volatility Sentinel
                </span>
                {health?.replay && (
                  <span className="rounded border border-violet-500/30 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase text-violet-300">
                    Replay
                  </span>
                )}
              </div>
              <div className="hidden text-[11px] text-slate-500 sm:block">
                Kafka stream processing &amp; volatility analytics
              </div>
            </div>
          </div>

          <nav className="hidden items-center gap-1 rounded-lg border border-slate-800/60 bg-slate-900/60 p-1 lg:flex">
            {NAV.map(({ id, label, icon: Icon }) => {
              const active = activePage === id;
              return (
                <button
                  key={id}
                  onClick={() => onPageChange(id)}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'border border-cyan-500/30 bg-cyan-500/15 text-cyan-300'
                      : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-200'
                  }`}
                >
                  <Icon size={14} />
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <StatusPill health={health} error={healthError} />
            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="hidden rounded-md border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:text-cyan-300 sm:block"
              title="OpenAPI reference"
            >
              <ExternalLink size={15} />
            </a>
            <button
              onClick={() => setOpen((value) => !value)}
              className="rounded-md border border-slate-800 bg-slate-900 p-1.5 text-slate-300 lg:hidden"
              aria-label="Toggle navigation"
            >
              {open ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>
      </div>

      {open && (
        <div className="space-y-1 border-t border-slate-800 bg-slate-950 px-4 py-3 lg:hidden">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => {
                onPageChange(id);
                setOpen(false);
              }}
              className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs font-medium ${
                activePage === id
                  ? 'border border-cyan-500/30 bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-300 hover:bg-slate-900'
              }`}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
      )}
    </header>
  );
}
