import { useMemo, useState } from 'react';
import {
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Scale } from 'lucide-react';
import { CoinChip } from '../components/CoinChip';
import { EmptyState, ErrorNotice, Loading, Panel } from '../components/AsyncState';
import { useApi } from '../hooks/useApi';
import { api, type Candle, type Symbol } from '../lib/api';
import { EM_DASH, formatDate, formatPercent, toIsoOrUndefined } from '../lib/format';
import { correlationMatrix, normaliseSeries, summariseCandles } from '../lib/series';

const SYMBOLS: Symbol[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const COLORS: Record<Symbol, string> = {
  BTCUSDT: '#f59e0b',
  ETHUSDT: '#818cf8',
  SOLUSDT: '#a78bfa',
};
const tooltipStyle = {
  backgroundColor: '#0f172a',
  borderColor: '#334155',
  borderRadius: 6,
  fontSize: 11,
  fontFamily: 'JetBrains Mono',
} as const;

export function ComparePage() {
  const [enabled, setEnabled] = useState<Record<Symbol, boolean>>({
    BTCUSDT: true,
    ETHUSDT: true,
    SOLUSDT: true,
  });
  const [from, setFrom] = useState('2026-10-01');
  const [to, setTo] = useState('2026-10-08');

  const fromIso = toIsoOrUndefined(from ? `${from}T00:00:00Z` : '');
  const toIso = toIsoOrUndefined(to ? `${to}T00:00:00Z` : '');

  const load = (symbol: Symbol) => (signal: AbortSignal) =>
    api.candles({ symbol, from: fromIso, to: toIso, limit: 20_000 }, signal);

  const btc = useApi(`cmp:BTCUSDT:${from}:${to}`, load('BTCUSDT'), 0);
  const eth = useApi(`cmp:ETHUSDT:${from}:${to}`, load('ETHUSDT'), 0);
  const sol = useApi(`cmp:SOLUSDT:${from}:${to}`, load('SOLUSDT'), 0);

  const bySymbol: Record<Symbol, Candle[]> = {
    BTCUSDT: btc.data?.rows ?? [],
    ETHUSDT: eth.data?.rows ?? [],
    SOLUSDT: sol.data?.rows ?? [],
  };

  const chart = useMemo(
    () =>
      normaliseSeries(
        Object.fromEntries(
          SYMBOLS.filter((symbol) => enabled[symbol]).map((symbol) => [symbol, bySymbol[symbol]]),
        ),
      ).map((row) => ({
        ...row,
        label: formatDate(new Date(Number(row.openTime)).toISOString()),
      })),
    [btc.data, eth.data, sol.data, enabled],
  );

  const summaries = SYMBOLS.map((symbol) => {
    const rows = bySymbol[symbol];
    const summary = summariseCandles(rows);
    const first = rows[0]?.close ?? null;
    const last = rows[rows.length - 1]?.close ?? null;
    return {
      symbol,
      rows: summary.rows,
      change: first && last ? last / first - 1 : null,
      low: summary.minClose,
      high: summary.maxClose,
    };
  });

  const correlation = useMemo(() => correlationMatrix(bySymbol), [btc.data, eth.data, sol.data]);

  const anyLoading = btc.loading || eth.loading || sol.loading;
  const anyError = btc.error ?? eth.error ?? sol.error;
  const totalRows = summaries.reduce((sum, item) => sum + item.rows, 0);

  return (
    <div className="space-y-6">
      <Panel
        title="Compare assets"
        subtitle="Normalised close price and range statistics computed from stored one-minute candles"
        icon={<Scale size={15} />}
      >
        <div className="flex flex-wrap items-end gap-4 text-xs">
          <div className="space-y-1">
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
              Assets
            </span>
            <div className="flex gap-2">
              {SYMBOLS.map((symbol) => (
                <button
                  key={symbol}
                  onClick={() =>
                    setEnabled((current) => ({ ...current, [symbol]: !current[symbol] }))
                  }
                  className={`rounded border px-2 py-1.5 font-mono text-[11px] font-bold transition ${
                    enabled[symbol]
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-950 text-slate-500'
                  }`}
                >
                  {symbol}
                </button>
              ))}
            </div>
          </div>
          <label className="space-y-1">
            <span className="block text-[10px] uppercase tracking-wider text-slate-500">
              From (UTC)
            </span>
            <input
              type="date"
              value={from}
              onChange={(change) => setFrom(change.target.value)}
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
              onChange={(change) => setTo(change.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-200"
            />
          </label>
          <span className="ml-auto font-mono text-[11px] text-slate-500">
            {totalRows.toLocaleString()} candles loaded
          </span>
        </div>
      </Panel>

      {anyError && <ErrorNotice message={anyError} />}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {summaries.map((summary) => (
          <div
            key={summary.symbol}
            className="rounded-lg border border-slate-800 bg-slate-900/70 p-4"
          >
            <div className="flex items-center justify-between">
              <CoinChip symbol={summary.symbol} size="sm" />
              <span className="font-mono text-[10px] text-slate-500">{summary.rows} rows</span>
            </div>
            <div
              className={`mt-2 font-mono text-xl font-bold ${
                summary.change === null
                  ? 'text-slate-400'
                  : summary.change >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
              }`}
            >
              {formatPercent(summary.change)}
            </div>
            <div className="mt-1 font-mono text-[10px] text-slate-500">
              low {summary.low?.toFixed(2) ?? '—'} · high {summary.high?.toFixed(2) ?? '—'}
            </div>
          </div>
        ))}
      </div>

      <Panel title="Normalised performance" subtitle="First close in range = 100">
        {anyLoading && chart.length === 0 ? (
          <Loading label="Loading comparison…" />
        ) : chart.length === 0 ? (
          <EmptyState
            title="Nothing to compare"
            detail="Enable at least one asset with stored candles in the selected range."
          />
        ) : (
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart}>
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#64748b', fontSize: 9 }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  orientation="right"
                  domain={['auto', 'auto']}
                  width={58}
                  tick={{ fill: '#64748b', fontSize: 9 }}
                  tickFormatter={(value: number) => value.toFixed(0)}
                />
                <ReferenceLine y={100} stroke="#475569" strokeDasharray="3 3" />
                <Tooltip contentStyle={tooltipStyle} />
                {SYMBOLS.filter((symbol) => enabled[symbol]).map((symbol) => (
                  <Line
                    key={symbol}
                    type="monotone"
                    dataKey={symbol}
                    stroke={COLORS[symbol]}
                    strokeWidth={1.5}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <Panel
        title="Return correlation"
        subtitle={`Pearson correlation of aligned one-minute log returns · up to ${correlation.samples.toLocaleString()} overlapping returns`}
      >
        {correlation.symbols.length < 2 || correlation.samples < 2 ? (
          <EmptyState
            title="Not enough overlapping returns"
            detail="At least two assets need two or more candles with matching open times in the selected range."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-[360px] text-left text-xs">
              <thead>
                <tr>
                  <th className="py-2 pr-4 text-[10px] uppercase tracking-wider text-slate-500">
                    Pair
                  </th>
                  {correlation.symbols.map((symbol) => (
                    <th key={symbol} className="px-2 py-2 font-mono text-[10px] text-slate-400">
                      {symbol.replace('USDT', '')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {correlation.symbols.map((rowSymbol, rowIndex) => (
                  <tr key={rowSymbol} className="border-t border-slate-800/60">
                    <td className="py-2 pr-4 font-mono text-[11px] text-slate-400">
                      {rowSymbol.replace('USDT', '')}
                    </td>
                    {correlation.matrix[rowIndex]?.map((value, columnIndex) => (
                      <td
                        key={`${rowSymbol}-${correlation.symbols[columnIndex]}`}
                        className="px-1 py-1"
                      >
                        <div
                          className="flex h-10 min-w-[72px] items-center justify-center rounded border border-slate-800 font-mono text-[11px] font-bold"
                          style={{
                            backgroundColor:
                              value === null
                                ? 'rgba(30, 41, 59, 0.5)'
                                : value >= 0
                                  ? `rgba(34, 211, 238, ${(0.08 + Math.abs(value) * 0.45).toFixed(3)})`
                                  : `rgba(244, 63, 94, ${(0.08 + Math.abs(value) * 0.45).toFixed(3)})`,
                            color: value === null ? '#64748b' : value >= 0 ? '#a5f3fc' : '#fecdd3',
                          }}
                        >
                          {value === null ? EM_DASH : value.toFixed(2)}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
              Correlation is computed from stored closes only. It is descriptive and does not imply
              causation or a trading relationship.
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}
