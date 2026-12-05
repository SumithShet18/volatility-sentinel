import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Flame, HelpCircle, Radio, RefreshCw } from 'lucide-react';
import { CoinChip } from '../components/CoinChip';
import { TierBadge } from '../components/TierBadge';
import { EmptyState, ErrorNotice, Loading, Panel } from '../components/AsyncState';
import { useApi } from '../hooks/useApi';
import { useLiveStream } from '../hooks/useLiveStream';
import { api, type AlertRow, type Symbol, type VolatilityPoint } from '../lib/api';
import {
  EM_DASH,
  formatBp,
  formatPrice,
  formatRelative,
  formatTimestamp,
  formatZ,
  formatNumber,
} from '../lib/format';

const SYMBOLS: Symbol[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];

const tooltipStyle = {
  backgroundColor: '#0f172a',
  borderColor: '#334155',
  borderRadius: 6,
  fontSize: 11,
  fontFamily: 'JetBrains Mono',
} as const;

export function LiveMonitorPage() {
  const [selected, setSelected] = useState<Symbol>('BTCUSDT');
  const live = useApi('live', (signal) => api.live(undefined, signal), 5_000);
  const history = useApi(
    `vol:${selected}`,
    (signal) => api.volatility({ symbols: selected, bucket: 1, limit: 240 }, signal),
    5_000,
  );

  const [points, setPoints] = useState<VolatilityPoint[]>([]);
  useEffect(() => {
    if (history.data) setPoints(history.data.rows);
  }, [history.data]);

  useLiveStream(
    (event) => {
      if (event.channel !== 'volatility') return;
      const row = event.data as VolatilityPoint;
      if (row.symbol !== selected) return;
      setPoints((current) => {
        if (current.length === 0) return [row];
        const last = current[current.length - 1];
        if (last && new Date(row.ts).getTime() < new Date(last.ts).getTime()) return current;
        const next = [...current.filter((point) => point.ts !== row.ts), row];
        return next.slice(-240);
      });
    },
    ['volatility'],
  );

  const latest = live.data?.latest ?? [];
  const active = latest.find((row) => row.symbol === selected) ?? null;
  const activeAlerts = (live.data?.alerts ?? []).filter((row) => row.symbol === selected);

  const chart = useMemo(
    () =>
      points.map((row, index) => ({
        index,
        label: formatTimestamp(row.ts, false).slice(0, 8),
        close: row.close,
        vol: row.vol15m === null ? null : row.vol15m * 10_000,
        baseline: row.baselineMean === null ? null : row.baselineMean * 10_000,
        z: row.z,
        tier: row.tier,
      })),
    [points],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-800/80 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
            Asset
          </span>
          {SYMBOLS.map((symbol) => (
            <button
              key={symbol}
              onClick={() => setSelected(symbol)}
              className={`rounded-md border px-2 py-1 font-mono text-xs font-bold transition ${
                selected === symbol
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              {symbol}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-400">
          <span className="flex items-center gap-1.5 font-mono">
            <Radio size={12} className="text-emerald-400" />
            Last row: {formatRelative(active?.ts ?? live.data?.serverTime)}
          </span>
          <span className="text-slate-700">•</span>
          <button
            onClick={() => {
              live.reload();
              history.reload();
            }}
            className="flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] hover:text-slate-200"
          >
            <RefreshCw size={11} />
            Refresh
          </button>
        </div>
      </div>

      {live.error && <ErrorNotice message={live.error} />}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {SYMBOLS.map((symbol) => {
          const row = latest.find((item) => item.symbol === symbol);
          return (
            <button
              key={symbol}
              onClick={() => setSelected(symbol)}
              className={`space-y-3 rounded-xl border bg-slate-900/70 p-4 text-left transition hover:border-slate-700 ${
                selected === symbol ? 'border-cyan-500/40' : 'border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between">
                <CoinChip symbol={symbol} size="md" />
                <TierBadge tier={row?.tier} size="sm" />
              </div>
              <div className="font-mono text-2xl font-bold text-slate-100">
                {row ? `$${formatPrice(row.close, symbol)}` : EM_DASH}
              </div>
              <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-400">
                <span>15m vol</span>
                <span className="text-right font-mono text-slate-200">{formatBp(row?.vol15m)}</span>
                <span>Z-score</span>
                <span className="text-right font-mono text-slate-200">{formatZ(row?.z)}</span>
                <span>Percentile</span>
                <span className="text-right font-mono text-slate-200">
                  {row?.percentile === null || row?.percentile === undefined
                    ? EM_DASH
                    : `${row.percentile.toFixed(1)}%`}
                </span>
                <span>Episode</span>
                <span
                  className={`text-right font-mono ${row?.inEpisode ? 'text-amber-300' : 'text-slate-400'}`}
                >
                  {row?.inEpisode ? 'Active' : 'None'}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Panel
            title={`${selected} · live state`}
            subtitle="Latest detector row from the volatility table, not an exchange ticker"
            icon={<Activity size={15} />}
          >
            {!active ? (
              <EmptyState
                title="No volatility rows for this symbol"
                detail="Start the producer and processor, then wait for the 96-point baseline to mature. Values appear only after the detector has real rows."
              />
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <CoinChip symbol={selected} size="lg" showName />
                  <TierBadge tier={active.tier} size="lg" />
                  {active.inEpisode && (
                    <span className="rounded border border-amber-500/40 bg-amber-500/20 px-2 py-0.5 font-mono text-xs font-semibold text-amber-300">
                      IN EPISODE
                    </span>
                  )}
                  {active.warmingUp && (
                    <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-xs text-slate-400">
                      WARMING UP
                    </span>
                  )}
                  <span className="ml-auto font-mono text-xs text-slate-400">
                    {formatTimestamp(active.ts)} UTC
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    ['5-min', active.vol5m],
                    ['15-min', active.vol15m],
                    ['1-hour', active.vol1h],
                    ['24-hour', active.vol24h],
                  ].map(([label, value]) => (
                    <div
                      key={String(label)}
                      className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                    >
                      <div className="text-[11px] text-slate-400">{label} realized</div>
                      <div className="mt-1 font-mono text-lg font-bold text-cyan-300">
                        {formatBp(value as number | null)}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  {[
                    ['EWMA (λ config)', formatBp(active.ewma)],
                    ['Parkinson 15m', formatBp(active.parkinson)],
                    [
                      'Volume ratio',
                      active.volumeRatio === null ? EM_DASH : `${active.volumeRatio.toFixed(2)}×`,
                    ],
                    [
                      'Percentile',
                      active.percentile === null ? EM_DASH : `${active.percentile.toFixed(1)}%`,
                    ],
                    ['Baseline mean', formatBp(active.baselineMean)],
                    ['Baseline std', formatBp(active.baselineStd)],
                    ['Z-score', formatZ(active.z)],
                    ['Gap minutes', formatNumber(active.gapMinutes)],
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="rounded border border-slate-800/70 bg-slate-950/40 p-2"
                    >
                      <div className="text-[10px] text-slate-500">{label}</div>
                      <div className="mt-0.5 font-mono text-slate-200">{value}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Panel>

          <Panel
            title={`${selected} · last ${chart.length} one-minute rows`}
            subtitle="Close price, 15m realized volatility vs baseline mean, and Z-score from /api/volatility"
          >
            {history.loading && chart.length === 0 ? (
              <Loading label="Loading volatility series…" />
            ) : chart.length === 0 ? (
              <EmptyState
                title="No series yet"
                detail="The API returned no volatility rows for this symbol. This page never fabricates a series."
              />
            ) : (
              <div className="space-y-2">
                <div className="h-40 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chart}>
                      <defs>
                        <linearGradient id="livePrice" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.25} />
                          <stop offset="95%" stopColor="#38bdf8" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="index" hide />
                      <YAxis
                        orientation="right"
                        domain={['auto', 'auto']}
                        width={72}
                        tick={{ fill: '#64748b', fontSize: 10 }}
                        tickFormatter={(value: number) => formatPrice(value, selected)}
                      />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelFormatter={(value) => `row ${value}`}
                      />
                      <Area
                        type="monotone"
                        dataKey="close"
                        stroke="#38bdf8"
                        strokeWidth={1.5}
                        fill="url(#livePrice)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>

                <div className="h-36 w-full border-t border-slate-800/80 pt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chart}>
                      <XAxis dataKey="index" hide />
                      <YAxis
                        orientation="right"
                        domain={[0, 'auto']}
                        width={72}
                        tick={{ fill: '#64748b', fontSize: 10 }}
                        tickFormatter={(value: number) => `${value}bp`}
                      />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelFormatter={(value) => `row ${value}`}
                      />
                      <Line
                        type="monotone"
                        dataKey="baseline"
                        stroke="#94a3b8"
                        strokeDasharray="3 3"
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="vol"
                        stroke="#22d3ee"
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>

                <div className="h-28 w-full border-t border-slate-800/80 pt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chart}>
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#64748b', fontSize: 9 }}
                        interval={Math.max(0, Math.floor(chart.length / 6))}
                      />
                      <YAxis
                        orientation="right"
                        domain={['auto', 'auto']}
                        width={72}
                        tick={{ fill: '#64748b', fontSize: 10 }}
                        tickFormatter={(value: number) => `${value}σ`}
                      />
                      <ReferenceLine y={3} stroke="#f59e0b" strokeDasharray="2 2" />
                      <ReferenceLine y={5} stroke="#f43f5e" strokeDasharray="2 2" />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Line
                        type="monotone"
                        dataKey="z"
                        stroke="#a855f7"
                        dot={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel
            title="Baseline context"
            subtitle="Previous 24 hours of 15m grid values"
            icon={<HelpCircle size={15} />}
          >
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                ['15m vol', formatBp(active?.vol15m)],
                ['Baseline mean', formatBp(active?.baselineMean)],
                ['Baseline std', formatBp(active?.baselineStd)],
                ['Sigma distance', formatZ(active?.z)],
              ].map(([label, value]) => (
                <div key={label} className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
                  <div className="text-[10px] text-slate-500">{label}</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-200">{value}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
              Volatility is the standard deviation of one-minute log returns over the window. Basis
              points shown as value × 10,000. Annualised equivalents are available from the raw
              series.
            </p>
          </Panel>

          <Panel
            title="Live anomaly alerts"
            subtitle={`${activeAlerts.length} episode event(s) for ${selected} in the last response`}
            icon={<Flame size={15} />}
          >
            {activeAlerts.length === 0 ? (
              <EmptyState
                title="No alerts for this symbol"
                detail="A calm market is normal. Alerts appear only when the detector publishes an open, escalate or close event."
              />
            ) : (
              <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                {activeAlerts.map((row) => (
                  <AlertCard key={`${row.alertId}-${row.type}`} alert={row} />
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Freshness" subtitle="Age of the latest persisted rows">
            <dl className="space-y-2 text-xs">
              <Row label="Latest volatility" value={formatTimestamp(active?.ts)} />
              <Row label="Server time" value={formatTimestamp(live.data?.serverTime)} />
              <Row label="Source" value={active?.source ?? EM_DASH} />
            </dl>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-800/60 pb-1.5 last:border-0">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-mono text-slate-300">{value}</dd>
    </div>
  );
}

function AlertCard({ alert }: { alert: AlertRow }) {
  return (
    <div
      className={`rounded-lg border p-3 ${
        alert.tier === 'High'
          ? 'border-rose-800/50 bg-rose-950/25'
          : 'border-amber-800/50 bg-amber-950/20'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CoinChip symbol={alert.symbol} size="sm" />
          <TierBadge tier={alert.tier} size="sm" />
          <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
            {alert.type}
          </span>
        </div>
        <span className="font-mono text-xs font-bold text-slate-200">{formatZ(alert.z)}</span>
      </div>
      <p className="mt-2 font-mono text-[11px] leading-relaxed text-slate-300">{alert.reason}</p>
      <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-slate-500">
        <span>{formatTimestamp(alert.ts, false)} UTC</span>
        <span>15m {formatBp(alert.vol15m)}</span>
      </div>
    </div>
  );
}
