import { useState } from 'react';
import { BellRing, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { CoinChip } from '../components/CoinChip';
import { TierBadge } from '../components/TierBadge';
import { EmptyState, ErrorNotice, Loading, Panel } from '../components/AsyncState';
import { useApi } from '../hooks/useApi';
import { api, type Symbol } from '../lib/api';
import { formatBp, formatTimestamp, formatZ } from '../lib/format';

const PAGE_SIZE = 50;

export function AlertsPage() {
  const [symbol, setSymbol] = useState<Symbol | 'ALL'>('ALL');
  const [type, setType] = useState<'all' | 'open' | 'escalate' | 'close'>('all');
  const [page, setPage] = useState(0);

  const key = `alerts:${symbol}:${type}:${page}`;
  const alerts = useApi(
    key,
    (signal) =>
      api.alerts(
        {
          symbols: symbol === 'ALL' ? undefined : symbol,
          type: type === 'all' ? undefined : type,
          limit: PAGE_SIZE,
          offset: page * PAGE_SIZE,
        },
        signal,
      ),
    15_000,
  );

  const total = alerts.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <Panel
        title="Alerts log"
        subtitle="Detector episode events persisted in TimescaleDB, newest first"
        icon={<BellRing size={15} />}
        actions={
          <button
            onClick={alerts.reload}
            className="flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300 hover:text-white"
          >
            <RefreshCw size={11} /> Reload
          </button>
        }
      >
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-wider text-slate-500">Symbol</span>
            <select
              value={symbol}
              onChange={(change) => {
                setSymbol(change.target.value as Symbol | 'ALL');
                setPage(0);
              }}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-200"
            >
              <option value="ALL">ALL</option>
              <option value="BTCUSDT">BTCUSDT</option>
              <option value="ETHUSDT">ETHUSDT</option>
              <option value="SOLUSDT">SOLUSDT</option>
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-wider text-slate-500">Type</span>
            <select
              value={type}
              onChange={(change) => {
                setType(change.target.value as typeof type);
                setPage(0);
              }}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-200"
            >
              <option value="all">all</option>
              <option value="open">open</option>
              <option value="escalate">escalate</option>
              <option value="close">close</option>
            </select>
          </label>
          <span className="ml-auto font-mono text-[11px] text-slate-500">
            {total.toLocaleString()} event(s) · page {page + 1}/{pages}
          </span>
        </div>
      </Panel>

      {alerts.error && <ErrorNotice message={alerts.error} />}

      <Panel title="Events" subtitle="Open, escalation and close events are stored separately">
        {alerts.loading && !alerts.data ? (
          <Loading label="Loading alerts…" />
        ) : (alerts.data?.rows.length ?? 0) === 0 ? (
          <EmptyState
            title="No alerts match these filters"
            detail="The detector has not persisted a matching episode event. Run the live pipeline or import a replay to populate this table."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[10px] uppercase tracking-wider text-slate-500">
                  <tr className="border-b border-slate-800">
                    <th className="py-2 pr-3">Time (UTC)</th>
                    <th className="py-2 pr-3">Symbol</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">Tier</th>
                    <th className="py-2 pr-3 text-right">15m vol</th>
                    <th className="py-2 pr-3 text-right">Z</th>
                    <th className="py-2 pr-3">Reason</th>
                    <th className="py-2">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.data?.rows.map((row) => (
                    <tr
                      key={`${row.alertId}-${row.type}`}
                      className="border-b border-slate-800/50 align-top"
                    >
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-400">
                        {formatTimestamp(row.ts)}
                      </td>
                      <td className="py-2 pr-3">
                        <CoinChip symbol={row.symbol} size="sm" />
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] uppercase text-slate-300">
                        {row.type}
                      </td>
                      <td className="py-2 pr-3">
                        <TierBadge tier={row.tier} size="sm" />
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-cyan-300">
                        {formatBp(row.vol15m)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-300">
                        {formatZ(row.z)}
                      </td>
                      <td className="max-w-md py-2 pr-3 text-[11px] leading-relaxed text-slate-400">
                        {row.reason}
                      </td>
                      <td className="py-2 font-mono text-[10px] text-slate-500">{row.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-slate-800/70 pt-3">
              <button
                disabled={page === 0}
                onClick={() => setPage((value) => Math.max(0, value - 1))}
                className="flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 disabled:opacity-40"
              >
                <ChevronLeft size={12} /> Prev
              </button>
              <span className="font-mono text-[11px] text-slate-500">
                {page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} of {total}
              </span>
              <button
                disabled={page + 1 >= pages}
                onClick={() => setPage((value) => value + 1)}
                className="flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 disabled:opacity-40"
              >
                Next <ChevronRight size={12} />
              </button>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
