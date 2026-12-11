import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Loader2, Search, TriangleAlert } from 'lucide-react';
import type { RiskLevel, Symbol } from '@volsentry/schemas';
import { EmptyState, ErrorNotice, Loading } from '../components/AsyncState';
import { CoinChip } from '../components/CoinChip';
import { ProvenanceBadge, RiskBadge } from '../components/StatusBadges';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { SelectField } from '../components/ui/select-field';
import { useInvestigationsQuery, useRunningInvestigationsQuery } from '../lib/queries';
import { formatRelative, formatTimestamp, humanizeTimestamps } from '../lib/format';

const RISK_LEVELS: RiskLevel[] = ['Low', 'Medium', 'High', 'Critical'];
const ASSETS: Symbol[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const PAGE_SIZE = 25;

type StatusFilter = 'all' | 'running' | 'done' | 'degraded';

export default function InvestigationsPage() {
  const [asset, setAsset] = useState<string>('all');
  const [risk, setRisk] = useState<string>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);

  const investigations = useInvestigationsQuery({
    symbols: asset === 'all' ? undefined : asset,
    limit,
  });
  const running = useRunningInvestigationsQuery();

  const rows = useMemo(() => {
    const all = investigations.data?.rows ?? [];
    return all.filter((row) => {
      if (risk !== 'all' && row.riskLevel !== risk) return false;
      if (status === 'degraded' && !row.degraded) return false;
      if (status === 'done' && row.degraded) return false;
      return true;
    });
  }, [investigations.data, risk, status]);

  const runningRows = running.data?.rows ?? [];
  const showRunning = status === 'all' || status === 'running';

  return (
    <div className="space-y-6">
      <header className="max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">Investigations</h1>
        <p className="mt-2 text-base leading-relaxed text-muted sm:text-lg">
          Every case the agent team has worked on, newest first. Open one to read the verdict, the
          evidence and the trust checks.
        </p>
      </header>

      <Card className="p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Filter label="Asset">
            <SelectField
              value={asset}
              onChange={(event) => setAsset(event.target.value)}
              aria-label="Filter by asset"
            >
              <option value="all">All assets</option>
              {ASSETS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </SelectField>
          </Filter>
          <Filter label="Risk level">
            <SelectField
              value={risk}
              onChange={(event) => setRisk(event.target.value)}
              aria-label="Filter by risk level"
            >
              <option value="all">Any risk</option>
              {RISK_LEVELS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </SelectField>
          </Filter>
          <Filter label="Status">
            <SelectField
              value={status}
              onChange={(event) => setStatus(event.target.value as StatusFilter)}
              aria-label="Filter by status"
            >
              <option value="all">Any status</option>
              <option value="running">Running</option>
              <option value="done">Done</option>
              <option value="degraded">Degraded</option>
            </SelectField>
          </Filter>
          {(asset !== 'all' || risk !== 'all' || status !== 'all') && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setAsset('all');
                setRisk('all');
                setStatus('all');
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
      </Card>

      {showRunning && runningRows.length > 0 && (
        <section aria-labelledby="running-investigations">
          <h2 id="running-investigations" className="mb-2 text-lg font-semibold text-fg">
            Running now
          </h2>
          <ul className="space-y-2">
            {runningRows.map((row) => (
              <li key={row.investigationId}>
                <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="flex items-center gap-2">
                    <Loader2 size={16} className="animate-spin text-brand" aria-hidden="true" />
                    <span className="text-sm font-semibold text-fg">{row.summary}</span>
                    <CoinChip symbol={row.symbol} size="sm" />
                  </div>
                  <Link
                    to={`/investigations/${encodeURIComponent(row.investigationId)}`}
                    className="text-sm font-medium text-brand hover:underline"
                  >
                    Watch it
                  </Link>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="case-list">
        <h2 id="case-list" className="mb-2 text-lg font-semibold text-fg">
          Cases
        </h2>
        {investigations.isPending ? (
          <Loading label="Loading the cases…" />
        ) : investigations.isError ? (
          <ErrorNotice message={investigations.error.message} />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No cases match this filter"
            detail="Try a different filter, or clear them to see every investigation."
          />
        ) : (
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.investigationId}>
                <Link
                  to={`/investigations/${encodeURIComponent(row.investigationId)}`}
                  className="block rounded-xl border border-line bg-panel p-4 transition-colors hover:border-brand/50"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <RiskBadge level={row.riskLevel} score={row.riskScore} />
                        <CoinChip symbol={row.symbol} size="sm" />
                        <ProvenanceBadge source={row.source} />
                        {row.degraded && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-warn/40 bg-warn/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warn">
                            <TriangleAlert size={11} aria-hidden="true" />
                            Degraded
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-sm font-semibold text-fg">
                        {humanizeTimestamps(row.headline)}
                      </p>
                      <p className="mt-0.5 text-xs text-muted">
                        {formatTimestamp(row.createdAt)} · {formatRelative(row.createdAt)} ·{' '}
                        {row.agentCount} agent{row.agentCount === 1 ? '' : 's'} reported
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-brand">
                      <Search size={13} aria-hidden="true" />
                      Open case file
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}

        {investigations.data && investigations.data.total > limit && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => setLimit((value) => value + PAGE_SIZE)}>
              Load more
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
    </div>
  );
}
