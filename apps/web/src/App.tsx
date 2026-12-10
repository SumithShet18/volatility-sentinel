import { useEffect, useState } from 'react';
import { Outlet } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, X } from 'lucide-react';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { CoinChip } from './components/CoinChip';
import { TierBadge } from './components/TierBadge';
import { useLiveStream } from './hooks/useLiveStream';
import { useConfigQuery, useLiveQuery } from './lib/queries';
import { formatRelative } from './lib/format';

export function App() {
  const queryClient = useQueryClient();
  const config = useConfigQuery();
  const live = useLiveQuery();
  const [pendingAlertId, setPendingAlertId] = useState<string | null>(null);

  // The live stream only refreshes cached server state. Nothing is rendered
  // straight from a stream frame.
  useLiveStream(
    (event) => {
      if (event.channel === 'alerts') {
        const alert = event.data as { alertId?: string };
        if (alert.alertId) setPendingAlertId(alert.alertId);
        void queryClient.invalidateQueries({ queryKey: ['live'] });
        void queryClient.invalidateQueries({ queryKey: ['alerts'] });
        void queryClient.invalidateQueries({ queryKey: ['investigations'] });
        return;
      }
      if (event.channel === 'investigations') {
        void queryClient.invalidateQueries({ queryKey: ['investigations'] });
        void queryClient.invalidateQueries({ queryKey: ['investigation'] });
        return;
      }
      if (event.channel === 'investigation-events') {
        // The frame only says that something moved. The timeline, the case
        // file and the running list are refetched from the API.
        void queryClient.invalidateQueries({ queryKey: ['investigation-events'] });
        void queryClient.invalidateQueries({ queryKey: ['investigation'] });
        void queryClient.invalidateQueries({ queryKey: ['investigations'] });
        void queryClient.invalidateQueries({ queryKey: ['investigations-running'] });
      }
    },
    ['alerts', 'investigations', 'investigation-events'],
  );

  const alert = live.data?.alerts.find((row) => row.alertId === pendingAlertId) ?? null;

  useEffect(() => {
    if (!alert) return;
    const timer = setTimeout(() => setPendingAlertId(null), 12_000);
    return () => clearTimeout(timer);
  }, [alert]);

  return (
    <div className="flex min-h-screen flex-col bg-bg text-fg">
      <Header />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <Outlet />
      </main>

      {alert && (
        <div className="fixed bottom-4 right-4 z-50 w-full max-w-sm">
          <div
            className="flex items-start justify-between gap-3 rounded-xl border border-line bg-panel p-4 shadow-xl"
            role="status"
          >
            <div className="flex items-start gap-3">
              <span className="rounded-lg bg-warn/15 p-2 text-warn">
                <AlertTriangle size={17} aria-hidden="true" />
              </span>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-fg">
                    {alert.type === 'escalate'
                      ? 'Getting more severe'
                      : alert.type === 'close'
                        ? 'Turbulent period ended'
                        : 'New turbulent period'}
                  </span>
                  <CoinChip symbol={alert.symbol} size="sm" />
                  <TierBadge tier={alert.tier} size="sm" />
                </div>
                <p className="text-xs leading-relaxed text-muted">{alert.reason}</p>
                <p className="text-[11px] text-muted">{formatRelative(alert.ts)}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPendingAlertId(null)}
              className="shrink-0 rounded p-1 text-muted hover:text-fg"
              aria-label="Dismiss the alert"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <Footer config={config.data} />
    </div>
  );
}
