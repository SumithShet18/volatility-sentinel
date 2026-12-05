import { useEffect, useState } from 'react';
import { AlertCircle, Flame, RefreshCw, X } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Header, type PageId } from './components/Header';
import { CoinChip } from './components/CoinChip';
import { TierBadge } from './components/TierBadge';
import { useApi } from './hooks/useApi';
import { useLiveStream } from './hooks/useLiveStream';
import { api, type AlertRow } from './lib/api';
import { formatTimestamp, formatZ } from './lib/format';
import { LiveMonitorPage } from './pages/LiveMonitorPage';
import { AgentsPage } from './pages/AgentsPage';
import { HistoricalPage } from './pages/HistoricalPage';
import { EventStudyPage } from './pages/EventStudyPage';
import { ComparePage } from './pages/ComparePage';
import { AlertsPage } from './pages/AlertsPage';
import { PipelinePage } from './pages/PipelinePage';
import { MethodologyPage } from './pages/MethodologyPage';

function Dashboard() {
  const [page, setPage] = useState<PageId>('live');
  const [alert, setAlert] = useState<AlertRow | null>(null);

  const health = useApi('health', (signal) => api.health(signal), 15_000);
  const config = useApi('config', (signal) => api.config(signal));

  useLiveStream(
    (event) => {
      if (event.channel === 'alerts') setAlert(event.data as AlertRow);
    },
    ['alerts'],
  );

  useEffect(() => {
    if (!alert) return;
    const timer = setTimeout(() => setAlert(null), 12_000);
    return () => clearTimeout(timer);
  }, [alert]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <Header
        activePage={page}
        onPageChange={setPage}
        health={health.data}
        healthError={health.error}
      />

      {health.error && (
        <div className="border-b border-amber-800/60 bg-amber-950/70 px-4 py-2 text-xs text-amber-200">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0 text-amber-400" />
              Cannot reach the API at <code className="font-mono text-amber-300">{api.base}</code>.
              Start the API service, then retry.
            </span>
            <button
              onClick={health.reload}
              className="flex shrink-0 items-center gap-1 rounded border border-amber-700/60 bg-amber-900/40 px-2 py-1 font-mono text-[11px] hover:bg-amber-800/50"
            >
              <RefreshCw size={12} />
              Retry
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {page === 'live' && <LiveMonitorPage />}
        {page === 'agents' && <AgentsPage />}
        {page === 'historical' && <HistoricalPage />}
        {page === 'event-study' && <EventStudyPage />}
        {page === 'compare' && <ComparePage />}
        {page === 'alerts' && <AlertsPage />}
        {page === 'pipeline' && <PipelinePage />}
        {page === 'about' && <MethodologyPage config={config.data} />}
      </main>

      {alert && (
        <div className="fixed bottom-6 right-6 z-50 w-full max-w-md animate-slideUp">
          <div
            className={`flex items-start justify-between gap-3 rounded-xl border p-4 shadow-2xl backdrop-blur-md ${
              alert.tier === 'High'
                ? 'border-rose-600/70 bg-rose-950/90 text-rose-100'
                : 'border-amber-600/70 bg-amber-950/90 text-amber-100'
            }`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`rounded-lg p-2 ${
                  alert.tier === 'High'
                    ? 'bg-rose-500/25 text-rose-300'
                    : 'bg-amber-500/25 text-amber-300'
                }`}
              >
                <Flame size={18} />
              </span>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider">
                    {alert.type === 'escalate'
                      ? 'Tier escalation'
                      : alert.type === 'close'
                        ? 'Episode closed'
                        : 'New volatility alert'}
                  </span>
                  <CoinChip symbol={alert.symbol} size="sm" />
                  <TierBadge tier={alert.tier} size="sm" />
                </div>
                <p className="font-mono text-xs leading-relaxed">{alert.reason}</p>
                <div className="font-mono text-[10px] opacity-80">
                  {formatTimestamp(alert.ts, false)} · Z {formatZ(alert.z)}
                </div>
              </div>
            </div>
            <button
              onClick={() => setAlert(null)}
              className="shrink-0 rounded p-1 text-slate-300 hover:text-white"
              aria-label="Dismiss alert"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      <Footer config={config.data} />
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <Dashboard />
    </ErrorBoundary>
  );
}
