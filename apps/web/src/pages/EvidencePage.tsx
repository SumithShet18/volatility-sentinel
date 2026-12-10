import { useQuery } from '@tanstack/react-query';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { evaluationSummarySchema, type EvaluationSummary } from '@volsentry/schemas';
import { EmptyState, ErrorNotice, Loading } from '../components/AsyncState';
import { Card } from '../components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { getJson } from '../lib/api';
import { useConfigQuery, useLimitationsQuery } from '../lib/queries';
import { formatTimestamp } from '../lib/format';

/**
 * The Evidence page. It shows the committed evaluation results and nothing
 * else: every number carries the run date, the commit and the model.
 */
export default function EvidencePage() {
  const config = useConfigQuery();
  const limitations = useLimitationsQuery();

  const summary = useQuery({
    queryKey: ['evaluation-summary'],
    queryFn: ({ signal }) => getJson('/api/evaluation/summary', evaluationSummarySchema, signal),
    retry: false,
    enabled: config.data?.features.evaluation === true,
  });

  const enabled = config.data?.features.evaluation === true;

  if (!enabled) {
    return (
      <div className="space-y-4">
        <header className="max-w-3xl">
          <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">Evidence</h1>
          <p className="mt-2 text-base leading-relaxed text-muted sm:text-lg">
            This page shows measured results: does the detector work, and do the agents add value?
          </p>
        </header>
        <EmptyState
          title="No committed evaluation results are available"
          detail="The evaluation runner has not published its results in this build, so this page stays hidden rather than showing an empty table."
        />
      </div>
    );
  }

  if (summary.isPending) return <Loading label="Loading the evaluation results…" />;
  if (summary.isError) return <ErrorNotice message={summary.error.message} />;

  const data: EvaluationSummary | undefined = summary.data;
  if (!data) {
    return (
      <EmptyState
        title="No committed evaluation results are available"
        detail="Run the evaluation command to produce the results this page reads."
      />
    );
  }

  return (
    <div className="space-y-6">
      <header className="max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">Evidence</h1>
        <p className="mt-2 text-base leading-relaxed text-muted sm:text-lg">
          This page shows measured results: does the detector work, and do the agents add value?
        </p>
        <p className="mt-2 text-xs text-muted">
          Run on {formatTimestamp(data.runDate)} · commit{' '}
          <span className="font-mono">{data.commit}</span> · model{' '}
          <span className="font-mono">{data.model}</span>
        </p>
      </header>

      <section aria-labelledby="detection-evidence">
        <h2 id="detection-evidence" className="mb-1 text-lg font-semibold text-fg">
          Does detection work?
        </h2>
        <p className="mb-2 text-sm text-muted">{detectionConclusion(data)}</p>
        <Card className="p-3 sm:p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Measure</TableHead>
                <TableHead>Value</TableHead>
                <TableHead>Held-out events</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell>Precision</TableCell>
                <TableCell>{data.detector.precision.toFixed(3)}</TableCell>
                <TableCell>{data.detector.events}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Recall</TableCell>
                <TableCell>{data.detector.recall.toFixed(3)}</TableCell>
                <TableCell>{data.detector.events}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Detection delay</TableCell>
                <TableCell>
                  {data.detector.detectionDelayMinutes === null
                    ? 'not available'
                    : `${data.detector.detectionDelayMinutes} minutes`}
                </TableCell>
                <TableCell>{data.detector.events}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>False alerts per week</TableCell>
                <TableCell>
                  {data.detector.falseAlertsPerWeek === null
                    ? 'not available'
                    : data.detector.falseAlertsPerWeek.toFixed(2)}
                </TableCell>
                <TableCell>{data.detector.events}</TableCell>
              </TableRow>
            </TableBody>
          </Table>

          <h3 className="mt-5 text-sm font-semibold text-fg">Precision against recall</h3>
          <div className="mt-2 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={data.detector.points}
                margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
              >
                <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: 'var(--muted)' }}
                  label={{ value: 'Recall', position: 'insideBottom', fontSize: 11 }}
                />
                <YAxis
                  domain={[0, 1]}
                  tick={{ fontSize: 11, fill: 'var(--muted)' }}
                  width={40}
                  label={{ value: 'Precision', angle: -90, position: 'insideLeft', fontSize: 11 }}
                />
                <Tooltip
                  contentStyle={{
                    background: 'var(--panel)',
                    border: '1px solid var(--line)',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="precision"
                  stroke="var(--brand)"
                  strokeWidth={2}
                  dot
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </section>

      <section aria-labelledby="agent-evidence">
        <h2 id="agent-evidence" className="mb-1 text-lg font-semibold text-fg">
          Do the agents add value?
        </h2>
        <p className="mb-2 text-sm text-muted">{agentConclusion(data)}</p>
        <Card className="p-3 sm:p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Measure</TableHead>
                <TableHead>Agent team</TableHead>
                <TableHead>Single prompt</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell>Fact-check score</TableCell>
                <TableCell>{valueOrMissing(data.agents.factCheckScore)}</TableCell>
                <TableCell>{valueOrMissing(data.agents.baseline.factCheckScore)}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Source validity</TableCell>
                <TableCell>{valueOrMissing(data.agents.sourceValidity)}</TableCell>
                <TableCell>{valueOrMissing(data.agents.baseline.sourceValidity)}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Route accuracy</TableCell>
                <TableCell>{valueOrMissing(data.agents.routeAccuracy)}</TableCell>
                <TableCell>{valueOrMissing(data.agents.baseline.routeAccuracy)}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Degraded rate</TableCell>
                <TableCell>{valueOrMissing(data.agents.degradedRate)}</TableCell>
                <TableCell>not measured</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Latency</TableCell>
                <TableCell>
                  {data.agents.latencyMs === null ? 'not available' : `${data.agents.latencyMs} ms`}
                </TableCell>
                <TableCell>
                  {data.agents.baseline.latencyMs === null
                    ? 'not available'
                    : `${data.agents.baseline.latencyMs} ms`}
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Tokens</TableCell>
                <TableCell>{data.agents.tokens ?? 'not available'}</TableCell>
                <TableCell>{data.agents.baseline.tokens ?? 'not available'}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Cost</TableCell>
                <TableCell>
                  {data.agents.costUsd === null
                    ? 'not available'
                    : `$${data.agents.costUsd.toFixed(4)}`}
                </TableCell>
                <TableCell>
                  {data.agents.baseline.costUsd === null
                    ? 'not available'
                    : `$${data.agents.baseline.costUsd.toFixed(4)}`}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </Card>
      </section>

      <section aria-labelledby="evidence-limits">
        <h2 id="evidence-limits" className="mb-2 text-lg font-semibold text-fg">
          Limits
        </h2>
        {limitations.data?.limitations.length ? (
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
            {limitations.data.limitations.flatMap((section) =>
              section.items.map((item) => <li key={item.slice(0, 60)}>{item}</li>),
            )}
          </ul>
        ) : (
          <p className="text-sm text-muted">The limitations file is not available in this build.</p>
        )}
      </section>

      <section aria-labelledby="reproduce">
        <h2 id="reproduce" className="mb-2 text-lg font-semibold text-fg">
          Reproduce
        </h2>
        <p className="text-sm text-muted">Run this command to reproduce the numbers above:</p>
        <pre className="mt-1 overflow-auto rounded-lg bg-panel-muted p-3 font-mono text-sm text-fg">
          {data.command}
        </pre>
      </section>
    </div>
  );
}

function valueOrMissing(value: number | null): string {
  return value === null ? 'not available' : value.toFixed(3);
}

function detectionConclusion(data: EvaluationSummary): string {
  return `On ${data.detector.events} held-out events the detector reached a precision of ${data.detector.precision.toFixed(
    2,
  )} and a recall of ${data.detector.recall.toFixed(2)}.`;
}

function agentConclusion(data: EvaluationSummary): string {
  const factCheck = data.agents.factCheckScore;
  const baseline = data.agents.baseline.factCheckScore;
  if (factCheck === null) return 'The fact-check score was not measured for this run.';
  if (baseline === null) {
    return `The agent team reached a fact-check score of ${factCheck.toFixed(2)}; no single-prompt baseline was measured.`;
  }
  return `The agent team reached a fact-check score of ${factCheck.toFixed(
    2,
  )} against ${baseline.toFixed(2)} for the single-prompt baseline.`;
}
