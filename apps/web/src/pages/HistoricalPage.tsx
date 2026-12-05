import { Fragment, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Database, RefreshCw } from 'lucide-react';
import { CoinChip } from '../components/CoinChip';
import { EmptyState, ErrorNotice, Loading, Panel } from '../components/AsyncState';
import { useApi } from '../hooks/useApi';
import { api, type Candle, type Symbol } from '../lib/api';
import {
  EM_DASH,
  formatDate,
  formatNumber,
  formatPercent,
  formatPrice,
  formatTimestamp,
  toIsoOrUndefined,
} from '../lib/format';
import {
  drawdownSeries,
  realizedVolatility,
  summariseCandles,
  volatilityHeatmap,
} from '../lib/series';

const SYMBOLS: Symbol[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const tooltipStyle = {
  backgroundColor: '#0f172a',
  borderColor: '#334155',
  borderRadius: 6,
  fontSize: 11,
  fontFamily: 'JetBrains Mono',
} as const;

export function HistoricalPage() {
  const [symbol, setSymbol] = useState<Symbol>('BTCUSDT');
  const [from, setFrom] = useState('2026-10-01');
  const [to, setTo] = useState('2026-10-08');

  const key = `candles:${symbol}:${from}:${to}`;
  const candles = useApi(
    key,
    (signal) =>
      api.candles(
        {
          symbol,
          from: toIsoOrUndefined(from ? `${from}T00:00:00Z` : ''),
          to: toIsoOrUndefined(to ? `${to}T00:00:00Z` : ''),
          limit: 20_000,
        },
        signal,
      ),
    0,
  );

  const rows: Candle[] = candles.data?.rows ?? [];

  const summary = useMemo(() => summariseCandles(rows), [rows]);
  const series = useMemo(() => {
    const points = realizedVolatility(rows, 15);
    return points.map((point) => ({
      time: formatTimestamp(new Date(point.openTime).toISOString(), false).slice(0, 8),
      close: point.close,
      vol: point.volatility === null ? null : point.volatility * 10_000,
    }));
  }, [rows]);

  const source = rows.find((row) => row.source)?.source;

  const heatmap = useMemo(() => volatilityHeatmap(rows), [rows]);
  const heatmapPeak = useMemo(
    () => Math.max(0, ...heatmap.matrix.flatMap((row) => row.map((value) => value ?? 0))),
    [heatmap],
  );

  const drawdown = useMemo(() => drawdownSeries(rows), [rows]);
  const drawdownChart = useMemo(
    () =>
      drawdown.points.map((point) => ({
        time: formatTimestamp(new Date(point.openTime).toISOString(), false).slice(0, 5),
        drawdown: point.drawdown * 100,
        close: point.close,
      })),
    [drawdown],
  );

  return (
    <div className="space-y-6">
      <Panel
        title="Historical explorer"
        subtitle="Closed one-minute candles persisted in TimescaleDB from the Binance Vision archive or the live sink"
        icon={<Database size={15} />}
        actions={
          <button
            onClick={candles.reload}
            className="flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300 hover:text-white"
          >
            <RefreshCw size={11} /> Reload
          </button>
        }
      >
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label className="space-y-1">
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
              Symbol
            </span>
            <select
              value={symbol}
              onChange={(event) => setSymbol(event.target.value as Symbol)}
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
              From (UTC)
            </span>
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-200"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
              To (UTC)
            </span>
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-200"
            />
          </label>
          <div className="ml-auto font-mono text-[11px] text-slate-500">
            limit 20,000 rows · source {source ?? EM_DASH}
          </div>
        </div>
      </Panel>

      {candles.error && <ErrorNotice message={candles.error} />}

      {candles.loading && rows.length === 0 ? (
        <Loading label="Loading archived candles…" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No candles in this range"
          detail="Import the Binance Vision archive with npm run db:import-candles, or widen the date range. The page does not substitute synthetic candles."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ['Rows', formatNumber(summary.rows)],
              ['First', formatDate(summary.first)],
              ['Last', formatDate(summary.last)],
              ['Low close', formatPrice(summary.minClose, symbol)],
              ['High close', formatPrice(summary.maxClose, symbol)],
              ['Max 1m move', formatPercent(summary.maxAbsReturn, 2)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
                <div className="mt-1 font-mono text-sm font-bold text-slate-200">{value}</div>
              </div>
            ))}
          </div>

          <Panel
            title={`${symbol} close price`}
            subtitle={`${formatTimestamp(summary.first)} → ${formatTimestamp(summary.last)} UTC`}
            icon={<BarChart3 size={15} />}
          >
            <div className="mb-2 flex items-center justify-between">
              <CoinChip symbol={symbol} size="sm" />
              <span className="font-mono text-[11px] text-slate-500">
                {formatNumber(rows.length)} candles
              </span>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series}>
                  <defs>
                    <linearGradient id="histPrice" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#22d3ee" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="time"
                    tick={{ fill: '#64748b', fontSize: 9 }}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    orientation="right"
                    domain={['auto', 'auto']}
                    width={78}
                    tick={{ fill: '#64748b', fontSize: 9 }}
                    tickFormatter={(value: number) => formatPrice(value, symbol)}
                  />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Area
                    type="monotone"
                    dataKey="close"
                    stroke="#22d3ee"
                    strokeWidth={1.5}
                    fill="url(#histPrice)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <Panel
            title="15-minute realized volatility (computed in the browser)"
            subtitle="Standard deviation of 1-minute log returns over a trailing 15-candle window. This is an explorer estimate, not detector output."
          >
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series}>
                  <XAxis
                    dataKey="time"
                    tick={{ fill: '#64748b', fontSize: 9 }}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    orientation="right"
                    domain={[0, 'auto']}
                    width={78}
                    tick={{ fill: '#64748b', fontSize: 9 }}
                    tickFormatter={(value: number) => `${value}bp`}
                  />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Line
                    type="monotone"
                    dataKey="vol"
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Panel
              title="Volatility heatmap"
              subtitle={`UTC day-of-week × hour, standard deviation of 1-minute log returns (bp), ${formatNumber(heatmap.samples)} returns`}
            >
              {heatmapPeak === 0 ? (
                <EmptyState
                  title="Not enough returns"
                  detail="At least two one-minute returns are needed in a day/hour bucket before it is coloured."
                />
              ) : (
                <div className="overflow-x-auto">
                  <div className="min-w-[560px]">
                    <div className="grid grid-cols-[2.5rem_repeat(24,minmax(0,1fr))] gap-0.5">
                      <span />
                      {heatmap.columns.map((hour) => (
                        <span
                          key={hour}
                          className="text-center font-mono text-[9px] text-slate-500"
                        >
                          {hour.toString().padStart(2, '0')}
                        </span>
                      ))}
                      {heatmap.matrix.map((row, dayIndex) => (
                        <Fragment key={heatmap.rows[dayIndex]}>
                          <span className="flex items-center font-mono text-[10px] text-slate-500">
                            {heatmap.rows[dayIndex]}
                          </span>
                          {row.map((value, hour) => (
                            <div
                              key={`${dayIndex}-${hour}`}
                              title={
                                value === null
                                  ? `${heatmap.rows[dayIndex]} ${hour}:00 — insufficient samples`
                                  : `${heatmap.rows[dayIndex]} ${hour}:00 — ${value.toFixed(2)} bp`
                              }
                              className="h-5 rounded-sm border border-slate-900/60"
                              style={{
                                backgroundColor:
                                  value === null
                                    ? 'rgba(30, 41, 59, 0.5)'
                                    : `rgba(34, 211, 238, ${(0.08 + (value / heatmapPeak) * 0.82).toFixed(3)})`,
                              }}
                            />
                          ))}
                        </Fragment>
                      ))}
                    </div>
                    <div className="mt-3 flex items-center justify-end gap-2 font-mono text-[10px] text-slate-500">
                      <span>0 bp</span>
                      <span className="h-2 w-24 rounded bg-gradient-to-r from-cyan-500/10 to-cyan-400/90" />
                      <span>{heatmapPeak.toFixed(2)} bp</span>
                    </div>
                  </div>
                </div>
              )}
            </Panel>

            <Panel
              title="Drawdown"
              subtitle={`Running peak-to-trough decline of stored closes · max ${formatPercent(drawdown.maxDrawdown)}`}
            >
              {drawdownChart.length === 0 ? (
                <EmptyState
                  title="No close prices"
                  detail="Drawdown needs stored candles in the selected range."
                />
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={drawdownChart}>
                      <defs>
                        <linearGradient id="drawdownFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis
                        dataKey="time"
                        tick={{ fill: '#64748b', fontSize: 9 }}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        orientation="right"
                        domain={['auto', 0]}
                        width={56}
                        tick={{ fill: '#64748b', fontSize: 9 }}
                        tickFormatter={(value: number) => `${value.toFixed(0)}%`}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Area
                        type="monotone"
                        dataKey="drawdown"
                        stroke="#f43f5e"
                        strokeWidth={1.5}
                        fill="url(#drawdownFill)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
