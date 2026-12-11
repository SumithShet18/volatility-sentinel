import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Symbol } from '@volsentry/schemas';
import { EmptyState, ErrorNotice, Loading } from '../components/AsyncState';
import { CoinChip } from '../components/CoinChip';
import { MetricTile } from '../components/MetricTile';
import { ProvenanceBadge } from '../components/StatusBadges';
import { TierBadge } from '../components/TierBadge';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '../components/ui/accordion';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import {
  useAlertsQuery,
  useCandlesQuery,
  useConfigQuery,
  useInvestigationsQuery,
  useLiveQuery,
  useVolatilityQuery,
} from '../lib/queries';
import { formatRelative, formatTimestamp, humanizeTimestamps } from '../lib/format';

const ASSETS: Symbol[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const ASSET_NAMES: Record<Symbol, string> = {
  BTCUSDT: 'BTC',
  ETHUSDT: 'ETH',
  SOLUSDT: 'SOL',
};
const ALERT_PAGE = 25;

const ALERT_TYPE_WORDS: Record<string, string> = {
  open: 'Turbulent period started',
  escalate: 'Getting more severe',
  close: 'Turbulent period ended',
};

export default function MarketPage() {
  const { symbol: routeSymbol } = useParams<{ symbol: string }>();
  const navigate = useNavigate();
  const [alertOffset, setAlertOffset] = useState(0);

  const symbol = (ASSETS.includes(routeSymbol as Symbol) ? routeSymbol : ASSETS[0]) as Symbol;

  const live = useLiveQuery();
  const config = useConfigQuery();
  // The API returns the oldest stored candles when no window is given, so the
  // page asks for the last 24 hours of live candles explicitly.
  const window = useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - 24 * 60 * 60 * 1000);
    return { from: from.toISOString(), to: to.toISOString() };
  }, []);
  const candles = useCandlesQuery({
    symbol,
    from: window.from,
    to: window.to,
    source: 'live',
    limit: 1440,
  });
  const volatility = useVolatilityQuery({ symbols: symbol, bucket: 15, limit: 288 });
  const alerts = useAlertsQuery({ symbols: symbol, limit: ALERT_PAGE, offset: alertOffset });
  const investigations = useInvestigationsQuery({ symbols: symbol, limit: 100 });

  const latest = live.data?.latest.find((row) => row.symbol === symbol) ?? null;
  const detector = config.data?.detector ?? {};
  const elevatedZ = typeof detector.elevatedZ === 'number' ? detector.elevatedZ : null;
  const highZ = typeof detector.highZ === 'number' ? detector.highZ : null;

  const investigationByAlert = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of investigations.data?.rows ?? []) map.set(row.alertId, row.investigationId);
    return map;
  }, [investigations.data]);

  const priceSeries = useMemo(
    () =>
      (candles.data?.rows ?? []).map((row) => ({
        ts: new Date(row.openTime).toISOString(),
        close: row.close,
      })),
    [candles.data],
  );

  const volatilitySeries = useMemo(
    () =>
      (volatility.data?.rows ?? []).map((row) => ({
        ts: row.ts,
        vol: row.vol15m,
        normalLow:
          row.baselineMean !== null && row.baselineStd !== null
            ? Math.max(0, row.baselineMean - row.baselineStd)
            : null,
        normalHigh:
          row.baselineMean !== null && row.baselineStd !== null
            ? row.baselineMean + row.baselineStd
            : null,
        z: row.z,
        tier: row.tier,
        inEpisode: row.inEpisode,
      })),
    [volatility.data],
  );

  const episodes = useMemo(() => {
    const ranges: Array<{ from: number; to: number }> = [];
    let start: number | null = null;
    for (let index = 0; index < volatilitySeries.length; index += 1) {
      const row = volatilitySeries[index];
      if (!row) continue;
      if (row.inEpisode && start === null) {
        start = index;
      } else if (!row.inEpisode && start !== null) {
        ranges.push({ from: start, to: index - 1 });
        start = null;
      }
    }
    if (start !== null) ranges.push({ from: start, to: volatilitySeries.length - 1 });
    return ranges;
  }, [volatilitySeries]);

  const episodeStart = volatilitySeries.find((row) => row.inEpisode)?.ts ?? null;
  const investigation = investigations.data?.rows[0] ?? null;

  if (live.isError) {
    return <ErrorNotice message={live.error.message} />;
  }

  return (
    <div className="space-y-6">
      <header className="max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">Live Market</h1>
        <p className="mt-2 text-base leading-relaxed text-muted sm:text-lg">
          What the detector sees right now for each asset, and the alerts it has raised.
        </p>
      </header>

      <nav aria-label="Assets" className="flex flex-wrap gap-2">
        {ASSETS.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => navigate(`/market/${value}`)}
            aria-current={value === symbol ? 'page' : undefined}
            className={
              value === symbol
                ? 'rounded-lg border border-brand/50 bg-brand-soft px-3 py-1.5 text-sm font-semibold text-brand'
                : 'rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-medium text-muted hover:text-fg'
            }
          >
            {ASSET_NAMES[value]}
          </button>
        ))}
      </nav>

      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <CoinChip symbol={symbol} size="lg" />
          {latest && <TierBadge tier={latest.tier} size="lg" />}
          <ProvenanceBadge source={latest?.source ?? 'live'} />
          {latest && (
            <span className="text-xs text-muted">last updated {formatRelative(latest.ts)}</span>
          )}
        </div>
        <p className="mt-3 text-base leading-relaxed text-fg">
          {stateSentence(latest, episodeStart)}
        </p>
        {investigation && (
          <p className="mt-1 text-sm text-muted">
            {investigation.riskLevel === 'Low' ? 'An investigation' : 'An investigation'} is{' '}
            <Link
              to={`/investigations/${encodeURIComponent(investigation.investigationId)}`}
              className="font-medium text-brand hover:underline"
            >
              complete
            </Link>{' '}
            for this asset: {humanizeTimestamps(investigation.headline)}
          </p>
        )}
      </Card>

      <section aria-labelledby="market-tiles">
        <h2 id="market-tiles" className="sr-only">
          What the detector measures right now
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <MetricTile
            label="Price swings, last 15 min"
            value={
              latest?.vol15m === null || latest?.vol15m === undefined
                ? 'not available'
                : (latest.vol15m * 100).toFixed(2)
            }
            unit="%"
            help="How much the price moved in the last 15 minutes, compared with the previous day."
          />
          <MetricTile
            label="Normal level over the last 24 hours"
            value={
              latest?.baselineMean === null || latest?.baselineMean === undefined
                ? 'not available'
                : (latest.baselineMean * 100).toFixed(2)
            }
            unit="%"
            help="The typical size of a 15-minute price swing, measured from the previous day."
          />
          <MetricTile
            label="Unusualness"
            value={
              latest?.z === null || latest?.z === undefined ? 'not available' : latest.z.toFixed(2)
            }
            unit="standard swings"
            help="How many 'normal swings' above the recent average the current swing is."
          />
        </div>
      </section>

      <section aria-labelledby="price-chart">
        <h2 id="price-chart" className="mb-1 text-lg font-semibold text-fg">
          Price
        </h2>
        <p className="mb-2 text-sm text-muted">
          The last 24 hours of closed candles. Shaded areas are turbulent periods.
        </p>
        <Card className="p-3 sm:p-4">
          {candles.isPending ? (
            <Loading label="Loading the price series…" />
          ) : candles.isError ? (
            <ErrorNotice message={candles.error.message} />
          ) : priceSeries.length === 0 ? (
            <EmptyState
              title="No stored candles for this asset"
              detail="The price chart fills itself once the producer has stored closed candles for this asset."
            />
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={priceSeries} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="ts"
                    tickFormatter={(value: string) => formatTimestamp(value, false).slice(0, 5)}
                    tick={{ fontSize: 11, fill: 'var(--muted)' }}
                    minTickGap={40}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fontSize: 11, fill: 'var(--muted)' }}
                    width={70}
                    tickFormatter={(value: number) => value.toLocaleString('en-US')}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--panel)',
                      border: '1px solid var(--line)',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    labelFormatter={(value) => formatTimestamp(String(value))}
                  />
                  {episodes.map((episode) => {
                    const from = volatilitySeries[episode.from];
                    const to = volatilitySeries[episode.to];
                    if (!from || !to) return null;
                    return (
                      <ReferenceArea
                        key={`${from.ts}-${to.ts}`}
                        x1={from.ts}
                        x2={to.ts}
                        fill="var(--warn)"
                        fillOpacity={0.12}
                        stroke="none"
                      />
                    );
                  })}
                  <Area
                    type="monotone"
                    dataKey="close"
                    stroke="var(--brand)"
                    fill="var(--brand-soft)"
                    fillOpacity={0.6}
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </section>

      <section aria-labelledby="swings-chart">
        <h2 id="swings-chart" className="mb-1 text-lg font-semibold text-fg">
          Price swings versus normal level
        </h2>
        <p className="mb-2 text-sm text-muted">
          The shaded band is the normal level. The two lines on the right are the detector
          thresholds from the running configuration.
        </p>
        <Card className="p-3 sm:p-4">
          {volatility.isPending ? (
            <Loading label="Loading the detector series…" />
          ) : volatility.isError ? (
            <ErrorNotice message={volatility.error.message} />
          ) : volatilitySeries.length === 0 ? (
            <EmptyState
              title="No detector output for this asset yet"
              detail="The series appears once the detector has published rows for this asset."
            />
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={volatilitySeries}
                  margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                >
                  <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="ts"
                    tickFormatter={(value: string) => formatTimestamp(value, false).slice(0, 5)}
                    tick={{ fontSize: 11, fill: 'var(--muted)' }}
                    minTickGap={40}
                  />
                  <YAxis
                    yAxisId="swings"
                    tick={{ fontSize: 11, fill: 'var(--muted)' }}
                    width={56}
                    tickFormatter={(value: number) => `${(value * 100).toFixed(1)}%`}
                  />
                  <YAxis
                    yAxisId="unusual"
                    orientation="right"
                    tick={{ fontSize: 11, fill: 'var(--muted)' }}
                    width={44}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--panel)',
                      border: '1px solid var(--line)',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    labelFormatter={(value) => formatTimestamp(String(value))}
                  />
                  <Area
                    yAxisId="swings"
                    type="monotone"
                    dataKey="normalHigh"
                    stroke="none"
                    fill="var(--panel-muted)"
                    fillOpacity={1}
                    connectNulls
                    isAnimationActive={false}
                    name="Normal level (upper)"
                  />
                  <Area
                    yAxisId="swings"
                    type="monotone"
                    dataKey="normalLow"
                    stroke="none"
                    fill="var(--panel)"
                    fillOpacity={1}
                    connectNulls
                    isAnimationActive={false}
                    name="Normal level (lower)"
                  />
                  <Line
                    yAxisId="swings"
                    type="monotone"
                    dataKey="vol"
                    stroke="var(--brand)"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                    name="Price swings (15-minute volatility)"
                  />
                  <Line
                    yAxisId="unusual"
                    type="monotone"
                    dataKey="z"
                    stroke="var(--info)"
                    strokeWidth={1.5}
                    dot={false}
                    isAnimationActive={false}
                    name="Unusualness (z-score)"
                  />
                  {elevatedZ !== null && (
                    <ReferenceLine
                      yAxisId="unusual"
                      y={elevatedZ}
                      stroke="var(--warn)"
                      strokeDasharray="5 4"
                      label={{ value: 'Unusual threshold', position: 'right', fontSize: 10 }}
                    />
                  )}
                  {highZ !== null && (
                    <ReferenceLine
                      yAxisId="unusual"
                      y={highZ}
                      stroke="var(--danger)"
                      strokeDasharray="5 4"
                      label={{ value: 'Very unusual threshold', position: 'right', fontSize: 10 }}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
        <p className="mt-2 text-xs text-muted">One sentence summary: {chartSummary(latest)}</p>
      </section>

      <Accordion type="single" className="surface-flat">
        <AccordionItem value="advanced">
          <AccordionTrigger>Advanced metrics</AccordionTrigger>
          <AccordionContent>
            {latest ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Metric</TableHead>
                    <TableHead>Value</TableHead>
                    <TableHead>What it means</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <AdvancedRow
                    label="Weighted average (EWMA)"
                    value={
                      latest.ewma === null ? 'not available' : `${(latest.ewma * 100).toFixed(3)}%`
                    }
                    meaning="A slower average of the price swings, which reacts less to one-off spikes."
                  />
                  <AdvancedRow
                    label="Range estimator (Parkinson)"
                    value={
                      latest.parkinson === null
                        ? 'not available'
                        : `${(latest.parkinson * 100).toFixed(3)}%`
                    }
                    meaning="Price swings estimated from the high and low of each candle instead of the close."
                  />
                  <AdvancedRow
                    label="Volume ratio"
                    value={
                      latest.volumeRatio === null ? 'not available' : latest.volumeRatio.toFixed(2)
                    }
                    meaning="How busy trading was compared with its own recent average."
                  />
                  <AdvancedRow
                    label="Percentile"
                    value={
                      latest.percentile === null
                        ? 'not available'
                        : `${latest.percentile.toFixed(0)}%`
                    }
                    meaning="How this reading compares with the last 24 hours of readings."
                  />
                  <AdvancedRow
                    label="Normal level spread"
                    value={
                      latest.baselineStd === null
                        ? 'not available'
                        : `${(latest.baselineStd * 100).toFixed(3)}%`
                    }
                    meaning="How much the usual size of a swing normally varies."
                  />
                  <AdvancedRow
                    label="Gap"
                    value={`${latest.gapMinutes} min`}
                    meaning="How much data was missing before this reading."
                  />
                </TableBody>
              </Table>
            ) : (
              <p className="text-sm text-muted">No reading is available for this asset yet.</p>
            )}
          </AccordionContent>
        </AccordionItem>
      </Accordion>

      <section aria-labelledby="alert-history">
        <h2 id="alert-history" className="mb-2 text-lg font-semibold text-fg">
          Alert history
        </h2>
        <Tabs defaultValue="alerts">
          <TabsList>
            <TabsTrigger value="alerts">Alerts</TabsTrigger>
          </TabsList>
          <TabsContent value="alerts">
            <Card className="p-3 sm:p-4">
              {alerts.isPending ? (
                <Loading label="Loading the alerts…" />
              ) : alerts.isError ? (
                <ErrorNotice message={alerts.error.message} />
              ) : (alerts.data?.rows.length ?? 0) === 0 ? (
                <EmptyState
                  title="No alerts for this asset"
                  detail="Alerts appear here when the detector finds a swing that is unusual for the last 24 hours."
                />
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Time</TableHead>
                        <TableHead>What happened</TableHead>
                        <TableHead>State</TableHead>
                        <TableHead>Reason</TableHead>
                        <TableHead>Investigation</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {alerts.data?.rows.map((alert) => {
                        const linked = investigationByAlert.get(alert.alertId);
                        return (
                          <TableRow key={`${alert.alertId}-${alert.type}-${alert.ts}`}>
                            <TableCell className="whitespace-nowrap text-xs">
                              {formatTimestamp(alert.ts)}
                            </TableCell>
                            <TableCell className="text-xs">
                              {ALERT_TYPE_WORDS[alert.type] ?? alert.type}
                            </TableCell>
                            <TableCell>
                              <TierBadge tier={alert.tier} size="sm" />
                            </TableCell>
                            <TableCell className="max-w-xs text-xs text-muted">
                              {alert.reason}
                            </TableCell>
                            <TableCell className="text-xs">
                              {linked ? (
                                <Link
                                  to={`/investigations/${encodeURIComponent(linked)}`}
                                  className="text-brand hover:underline"
                                >
                                  Open case file
                                </Link>
                              ) : (
                                <span className="text-muted">none linked</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  <div className="mt-3 flex items-center justify-between">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={alertOffset === 0}
                      onClick={() => setAlertOffset((value) => Math.max(0, value - ALERT_PAGE))}
                    >
                      Newer
                    </Button>
                    <span className="text-xs text-muted">
                      {alerts.data ? `${alerts.data.total} alerts in total` : ''}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!alerts.data || alertOffset + ALERT_PAGE >= alerts.data.total}
                      onClick={() => setAlertOffset((value) => value + ALERT_PAGE)}
                    >
                      Older
                    </Button>
                  </div>
                </>
              )}
            </Card>
          </TabsContent>
        </Tabs>
      </section>
    </div>
  );
}

function AdvancedRow({ label, value, meaning }: { label: string; value: string; meaning: string }) {
  return (
    <TableRow>
      <TableCell className="text-xs font-medium text-fg">{label}</TableCell>
      <TableCell className="font-mono text-xs">{value}</TableCell>
      <TableCell className="text-xs text-muted">{meaning}</TableCell>
    </TableRow>
  );
}

function stateSentence(
  latest: { symbol: Symbol; tier: string; inEpisode: boolean } | null,
  episodeStart: string | null,
): string {
  if (!latest) return 'No reading is available for this asset yet.';
  if (!latest.inEpisode && latest.tier === 'Normal') {
    return `${ASSET_NAMES[latest.symbol as Symbol] ?? 'This asset'} is in a normal period.`;
  }
  if (latest.inEpisode) {
    return `${ASSET_NAMES[latest.symbol as Symbol] ?? 'This asset'} is in a turbulent period (${
      latest.tier
    }) since ${episodeStart ? formatTimestamp(episodeStart, false) : 'an earlier time'}.`;
  }
  return `${ASSET_NAMES[latest.symbol as Symbol] ?? 'This asset'} is currently ${
    latest.tier === 'High' ? 'very unusual' : 'unusual'
  }.`;
}

function chartSummary(
  latest: { vol15m: number | null; baselineMean: number | null; z: number | null } | null,
): string {
  if (!latest) return 'no reading is available yet.';
  if (latest.vol15m === null) return 'the latest price swings are not available.';
  if (latest.baselineMean === null) return 'the normal level is not available yet.';
  if (latest.z === null) return 'the unusualness is not available yet.';
  const direction = latest.z >= 0 ? 'above' : 'below';
  return `price swings are ${(latest.vol15m * 100).toFixed(2)}%, which is ${
    latest.z >= 0 ? 'above' : 'below'
  } the normal level of ${(latest.baselineMean * 100).toFixed(2)}% by ${Math.abs(latest.z).toFixed(
    2,
  )} standard swings ${direction} the average.`;
}
