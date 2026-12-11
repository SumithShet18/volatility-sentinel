import { useMemo } from 'react';
import { Link } from 'react-router';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  FlaskConical,
  Radar,
  ScrollText,
} from 'lucide-react';
import { EmptyState, ErrorNotice, Loading } from '../components/AsyncState';
import { CoinChip } from '../components/CoinChip';
import { AiModeBadge, NewsModeBadge } from '../components/ModeBadges';
import { ProvenanceBadge, RiskBadge } from '../components/StatusBadges';
import { TierBadge } from '../components/TierBadge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import {
  useConfigQuery,
  useHealthQuery,
  useInvestigationQuery,
  useInvestigationsQuery,
  useLiveQuery,
  usePipelineQuery,
} from '../lib/queries';
import { formatRelative, formatTimestamp, humanizeTimestamps } from '../lib/format';

function startOfToday(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

export default function OverviewPage() {
  const health = useHealthQuery();
  const config = useConfigQuery();
  const pipeline = usePipelineQuery();
  const live = useLiveQuery();
  const investigations = useInvestigationsQuery({ limit: 100 });

  const latest = investigations.data?.rows[0] ?? null;
  const detail = useInvestigationQuery(latest?.investigationId);

  const investigationsToday = useMemo(() => {
    const rows = investigations.data?.rows ?? [];
    const since = startOfToday();
    const count = rows.filter((row) => Date.parse(row.createdAt) >= since).length;
    const total = investigations.data?.total ?? 0;
    // The list endpoint is paged, so a larger total means the count is a floor.
    return { count, partial: total > rows.length };
  }, [investigations.data]);

  const latestRow = detail.data?.report ?? null;
  const agentsRun = latestRow?.findings.length ?? 0;

  if (investigations.isError) {
    return <ErrorNotice message={investigations.error.message} />;
  }

  return (
    <div className="space-y-8">
      <section className="max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">
          Volatility Sentinel
        </h1>
        <p className="mt-2 text-base leading-relaxed text-muted sm:text-lg">
          When crypto prices start swinging unusually hard, a team of AI agents investigates why,
          rates how serious it is, and shows the evidence behind every number.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <AiModeBadge config={config.data} />
          <NewsModeBadge config={config.data} />
          <ProvenanceBadge source={live.data?.latest[0]?.source ?? 'live'} />
        </div>
      </section>

      <section aria-labelledby="how-it-works-strip">
        <h2 id="how-it-works-strip" className="sr-only">
          The three steps
        </h2>
        <ol className="grid gap-3 md:grid-cols-3">
          <StepCard
            step={1}
            icon={<Radar size={18} aria-hidden="true" />}
            title="Detect"
            body="Every minute, the system compares price swings with the previous 24 hours."
            status={
              live.isPending
                ? 'Checking the latest reading…'
                : live.data?.latest.length
                  ? `Last reading ${formatRelative(live.data.latest[0]?.ts)}`
                  : 'No reading yet'
            }
          />
          <StepCard
            step={2}
            icon={<Bot size={18} aria-hidden="true" />}
            title="Investigate"
            body="A supervisor plans the work and assigns specialist agents: anomaly, market, history and news."
            status={
              investigations.isPending
                ? 'Counting investigations…'
                : `${investigationsToday.count}${investigationsToday.partial ? '+' : ''} investigation${
                    investigationsToday.count === 1 ? '' : 's'
                  } today`
            }
          />
          <StepCard
            step={3}
            icon={<ClipboardCheck size={18} aria-hidden="true" />}
            title="Verify"
            body="Every number in the report is checked against the data the agents retrieved. Risk is scored by rules, and the AI can only adjust it slightly."
            status={
              latestRow
                ? `Latest fact check ${(latestRow.groundedness.score * 100).toFixed(0)}%`
                : 'No report to check yet'
            }
          />
        </ol>
      </section>

      <section aria-labelledby="latest-investigation">
        <h2 id="latest-investigation" className="mb-2 text-lg font-semibold text-fg">
          Latest investigation
        </h2>
        {investigations.isPending ? (
          <Loading label="Loading the latest investigation…" />
        ) : latest ? (
          <Card className="p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <RiskBadge level={latest.riskLevel} score={latest.riskScore} />
                  <CoinChip symbol={latest.symbol} size="sm" />
                  {detail.data && <ProvenanceBadge source={detail.data.source} />}
                </div>
                <h3 className="mt-2 text-lg font-semibold text-fg">
                  {humanizeTimestamps(latest.headline)}
                </h3>
                {latestRow ? (
                  <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
                    {latestRow.executiveSummary}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-muted">Loading the summary…</p>
                )}
                <p className="mt-2 text-xs text-muted">
                  {formatTimestamp(latest.createdAt)} · {agentsRun || 'No'} agent
                  {agentsRun === 1 ? '' : 's'} reported
                  {latestRow && latestRow.degradedFlags.length > 0
                    ? ` · ${latestRow.degradedFlags.length} fell back to a rule-based answer`
                    : ''}
                </p>
              </div>
              <Button asChild variant="primary">
                <Link to={`/investigations/${latest.investigationId}`}>
                  Open case file
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </Card>
        ) : (
          <EmptyState
            title="No investigations yet"
            detail={
              <>
                They start automatically when the detector raises an alert.{' '}
                {config.data?.features.replay ? (
                  <Link className="text-brand underline" to="/replay">
                    You can also watch a replay.
                  </Link>
                ) : (
                  'You can also open How it works to see what the system does.'
                )}
              </>
            }
          />
        )}
      </section>

      <section aria-labelledby="market-strip">
        <h2 id="market-strip" className="mb-2 text-lg font-semibold text-fg">
          Market right now
        </h2>
        {live.isPending ? (
          <Loading label="Loading the market…" />
        ) : live.isError ? (
          <ErrorNotice message={live.error.message} />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-3">
            {(live.data?.latest ?? []).map((row) => (
              <li key={row.symbol}>
                <Link
                  to={`/market/${row.symbol}`}
                  className="block rounded-xl border border-line bg-panel p-4 transition-colors hover:border-brand/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <CoinChip symbol={row.symbol} />
                    <TierBadge tier={row.tier} size="sm" />
                  </div>
                  <p className="mt-2 text-xl font-semibold text-fg">
                    {row.close.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </p>
                  <p className="text-xs text-muted">
                    Last updated {formatRelative(row.ts)} · {row.source}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-wrap gap-3">
        {config.data?.features.replay ? (
          <Button asChild variant="primary">
            <Link to="/replay">
              <FlaskConical size={15} aria-hidden="true" />
              Watch a replay of a real crisis
            </Link>
          </Button>
        ) : null}
        <Button asChild variant={config.data?.features.replay ? 'secondary' : 'primary'}>
          <Link to="/how-it-works">
            <ScrollText size={15} aria-hidden="true" />
            Read how it works
          </Link>
        </Button>
      </section>

      <section aria-labelledby="system-status">
        <h2 id="system-status" className="sr-only">
          System status
        </h2>
        <Card className="p-4 text-sm sm:p-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="inline-flex items-center gap-1.5 text-fg">
              <CheckCircle2
                size={14}
                className={health.data?.status === 'ok' ? 'text-ok' : 'text-warn'}
                aria-hidden="true"
              />
              {health.data?.replay ? 'Running in replay mode' : 'Running on live market data'}
            </span>
            <AiModeBadge config={config.data} />
            <span className="text-muted">{serviceSentence(pipeline)}</span>
          </div>
        </Card>
      </section>
    </div>
  );
}

function StepCard({
  step,
  icon,
  title,
  body,
  status,
}: {
  step: number;
  icon: React.ReactNode;
  title: string;
  body: string;
  status: string;
}) {
  return (
    <li className="surface-flat p-4">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
          {icon}
        </span>
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">
          Step {step}
        </span>
      </div>
      <h3 className="mt-2 text-base font-semibold text-fg">{title}</h3>
      <p className="mt-1 text-sm leading-relaxed text-muted">{body}</p>
      <p className="mt-2 text-xs font-medium text-brand">{status}</p>
    </li>
  );
}

/**
 * The service line. It never claims the services are healthy before the
 * pipeline answer has arrived: an unbacked "all good" is exactly the kind of
 * claim the redesign forbids.
 */
function serviceSentence(pipeline: ReturnType<typeof usePipelineQuery>): string {
  if (pipeline.isPending) return 'Checking the services…';
  if (pipeline.isError) return 'The service status could not be read.';
  const services = pipeline.data?.services ?? [];
  if (services.length === 0) return 'The service list is empty.';
  const degraded = services.filter((service) => service.status !== 'ok');
  if (degraded.length === 0) {
    return `All ${services.length} services are healthy.`;
  }
  return `${degraded.length} of ${services.length} services are not reachable: ${degraded
    .map((service) => service.name)
    .join(', ')}.`;
}
