import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CalendarSearch, Play } from 'lucide-react';
import { CoinChip } from '../components/CoinChip';
import { EmptyState, ErrorNotice, Loading, Panel } from '../components/AsyncState';
import { useApi } from '../hooks/useApi';
import { api, type Symbol } from '../lib/api';
import { EM_DASH, formatPercent, formatTimestamp, toIsoOrUndefined } from '../lib/format';
import { forwardReturns } from '../lib/series';

const SYMBOLS: Symbol[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const tooltipStyle = {
  backgroundColor: '#0f172a',
  borderColor: '#334155',
  borderRadius: 6,
  fontSize: 11,
  fontFamily: 'JetBrains Mono',
} as const;

export function EventStudyPage() {
  const [symbol, setSymbol] = useState<Symbol>('BTCUSDT');
  const [event, setEvent] = useState('2026-10-15T12:00');
  const [submitted, setSubmitted] = useState<string>('2026-10-15T12:00:00.000Z');

  const episodes = useApi('episodes', (signal) => api.episodes({ limit: 50 }, signal), 30_000);

  const eventTs = toIsoOrUndefined(submitted);
  const key = `event:${symbol}:${eventTs ?? 'none'}`;
  const candles = useApi(
    key,
    (signal) => {
      if (!eventTs) return Promise.resolve({ symbol, rows: [] });
      const start = new Date(new Date(eventTs).getTime() - 2 * 60 * 60_000);
      const end = new Date(new Date(eventTs).getTime() + 26 * 60 * 60_000);
      return api.candles(
        {
          symbol,
          from: start.toISOString(),
          to: end.toISOString(),
          limit: 20_000,
        },
        signal,
      );
    },
    0,
  );

  const rows = candles.data?.rows ?? [];
  const returns = useMemo(() => forwardReturns(rows, eventTs ?? ''), [rows, eventTs]);

  const chart = useMemo(() => {
    if (!eventTs || rows.length === 0) return [];
    const eventTime = new Date(eventTs).getTime();
    const entry = rows.find((row) => row.openTime >= eventTime);
    if (!entry) return [];
    return rows.map((row) => ({
      minute: Math.round((row.openTime - entry.openTime) / 60_000),
      price: row.close,
      change: (row.close / entry.close - 1) * 100,
    }));
  }, [rows, eventTs]);

  function runStudy() {
    setSubmitted(toIsoOrUndefined(`${event}:00Z`) ?? '');
  }

  return (
    <div className="space-y-6">
      <Panel
        title="Event study"
        subtitle="Forward returns from archived one-minute candles around an event"
        icon={<CalendarSearch size={15} />}
      >
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label className="space-y-1">
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
              Symbol
            </span>
            <select
              value={symbol}
              onChange={(change) => setSymbol(change.target.value as Symbol)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-200"
            >
              {SYMBOLS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
              Event time (UTC)
            </span>
            <input
              type="datetime-local"
              value={event}
              onChange={(change) => setEvent(change.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-200"
            />
          </label>
          <button
            onClick={runStudy}
            className="flex items-center gap-1.5 rounded border border-cyan-600/50 bg-cyan-600/20 px-3 py-1.5 font-mono text-xs font-semibold text-cyan-200 hover:bg-cyan-600/30"
          >
            <Play size={12} /> Run study
          </button>
          <span className="ml-auto font-mono text-[11px] text-slate-500">
            Window: −2h → +26h · source archive/live candles
          </span>
        </div>

        {(episodes.data?.rows.length ?? 0) > 0 && (
          <div className="mt-4 border-t border-slate-800/70 pt-3">
            <div className="mb-2 text-[10px] uppercase tracking-wider text-slate-500">
              Detector episodes (click to load)
            </div>
            <div className="flex flex-wrap gap-2">
              {episodes.data?.rows.slice(0, 12).map((episode) => (
                <button
                  key={episode.alertId}
                  onClick={() => {
                    setSymbol(episode.symbol);
                    const value = new Date(episode.startedAt).toISOString().slice(0, 16);
                    setEvent(value);
                    setSubmitted(new Date(episode.startedAt).toISOString());
                  }}
                  className="rounded border border-slate-800 bg-slate-950/60 px-2 py-1 font-mono text-[10px] text-slate-300 hover:border-cyan-500/40"
                >
                  {episode.symbol} · {episode.maxTier} · {formatTimestamp(episode.startedAt)}
                </button>
              ))}
            </div>
          </div>
        )}
      </Panel>

      {episodes.error && <ErrorNotice message={episodes.error} />}
      {candles.error && <ErrorNotice message={candles.error} />}

      {candles.loading && chart.length === 0 ? (
        <Loading label="Loading event window…" />
      ) : chart.length === 0 ? (
        <EmptyState
          title="No candles around this event"
          detail="Pick a timestamp inside an imported archive range (Oct 2026) or a live window. Without stored candles there is no forward return to show."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            {[
              ['Entry close', returns.entry === null ? EM_DASH : returns.entry.toFixed(2)],
              ['+1 hour', formatPercent(returns.h1 === null ? null : returns.h1 / 100)],
              ['+4 hours', formatPercent(returns.h4 === null ? null : returns.h4 / 100)],
              ['+24 hours', formatPercent(returns.h24 === null ? null : returns.h24 / 100)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
                <div className="mt-1 font-mono text-lg font-bold text-slate-200">{value}</div>
              </div>
            ))}
          </div>

          <Panel
            title={`${symbol} cumulative return from event`}
            subtitle={`Entry ${formatTimestamp(eventTs)} UTC · ${rows.length} candles`}
          >
            <div className="mb-2 flex items-center justify-between">
              <CoinChip symbol={symbol} size="sm" />
              <span className="font-mono text-[11px] text-slate-500">
                x-axis = minutes from entry
              </span>
            </div>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chart}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
                  <XAxis dataKey="minute" tick={{ fill: '#64748b', fontSize: 9 }} />
                  <YAxis
                    orientation="right"
                    width={64}
                    tick={{ fill: '#64748b', fontSize: 9 }}
                    tickFormatter={(value: number) => `${value.toFixed(1)}%`}
                  />
                  <ReferenceLine x={0} stroke="#22d3ee" strokeDasharray="3 3" />
                  <ReferenceLine y={0} stroke="#475569" />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Line
                    type="monotone"
                    dataKey="change"
                    stroke="#22d3ee"
                    strokeWidth={1.5}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
