import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  FileJson,
  History,
  Loader2,
  RotateCcw,
  TriangleAlert,
  XCircle,
} from 'lucide-react';
import type {
  AgentId,
  InvestigationEvent,
  InvestigationReport,
  ThresholdProposal,
} from '@volsentry/schemas';
import { AgentGraph, type AgentNode, type NodeState } from '../components/AgentGraph';
import { EmptyState, ErrorNotice, Loading } from '../components/AsyncState';
import { CoinChip } from '../components/CoinChip';
import { ProvenanceBadge, RiskBadge } from '../components/StatusBadges';
import { AgentStateBadge } from '../components/StatusBadges';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '../components/ui/accordion';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { useOperator } from '../lib/operator';
import {
  useDecideProposalMutation,
  useInvestigationEventsQuery,
  useInvestigationQuery,
  useManualInvestigationMutation,
} from '../lib/queries';
import { formatTimestamp, humanizeTimestamps } from '../lib/format';
import { cn } from '../components/ui/utils';

const SECTIONS = [
  { id: 'verdict', label: 'Verdict' },
  { id: 'agents', label: 'How the agents worked' },
  { id: 'findings', label: 'What each agent found' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'trust', label: 'Trust checks' },
  { id: 'proposal', label: 'Proposed detector change' },
  { id: 'technical', label: 'Technical details' },
] as const;

const AGENT_LABELS: Record<AgentId, string> = {
  supervisor: 'Supervisor',
  anomaly_investigator: 'Anomaly investigator',
  market_analyst: 'Market analyst',
  historical_analogue: 'History specialist',
  news_intelligence: 'News specialist',
  risk_assessor: 'Risk assessor',
  reporter: 'Reporter',
  verifier: 'Verifier',
};

const SKIP_KEYWORDS: Record<AgentId, string[]> = {
  supervisor: ['supervisor', 'route'],
  anomaly_investigator: ['anomaly', 'significant'],
  market_analyst: ['market', 'volume'],
  historical_analogue: ['analogue', 'archive'],
  news_intelligence: ['news'],
  risk_assessor: ['risk'],
  reporter: ['report'],
  verifier: ['verifier', 'grounding'],
};

export default function CaseFilePage() {
  const { id } = useParams<{ id: string }>();
  const investigation = useInvestigationQuery(id);
  const events = useInvestigationEventsQuery(id);
  const { isOperator, token } = useOperator();
  const decide = useDecideProposalMutation();
  const rerun = useManualInvestigationMutation();
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const detail = investigation.data;
  const report = detail?.report ?? null;

  const nodes = useMemo<AgentNode[]>(() => {
    if (!report) return [];
    const selected = new Set(report.route.selected);
    const traceStatus = new Map(report.trace.map((entry) => [entry.node, entry.status]));
    const order: Array<AgentId | 'join'> = [
      'supervisor',
      'anomaly_investigator',
      'market_analyst',
      'historical_analogue',
      'news_intelligence',
      'join',
      'risk_assessor',
      'verifier',
      'reporter',
    ];
    return order.map((nodeId) => {
      if (nodeId === 'join') {
        return { id: 'join', label: 'Join findings', state: 'ran' as NodeState };
      }
      const status = traceStatus.get(nodeId);
      let state: NodeState = 'skipped';
      let reason: string | null = null;
      if (status === 'completed') {
        state = 'ran';
      } else if (status === 'degraded') {
        state = 'degraded';
        reason = 'This agent fell back to a rule-based answer.';
      } else if (status === 'failed') {
        state = 'failed';
        reason = 'This agent failed.';
      } else if (!selected.has(nodeId)) {
        reason = skipReason(report, nodeId, detail?.plan?.rationale);
      } else {
        reason = 'This agent did not record a trace entry.';
      }
      return { id: nodeId, label: AGENT_LABELS[nodeId], state, reason };
    });
  }, [detail, report]);

  if (investigation.isPending && events.isPending) {
    return <Loading label="Loading the case file…" />;
  }

  const liveEvents = events.data?.events ?? [];

  // An investigation that is still running has no report yet. The live
  // timeline is the case file at that point, so the page shows it instead of
  // an empty state.
  if (!detail || !report) {
    if (liveEvents.length > 0) {
      return (
        <div className="space-y-4">
          <header className="max-w-3xl">
            <Link
              to="/investigations"
              className="inline-flex items-center gap-1 text-sm text-muted hover:text-brand"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              All investigations
            </Link>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-fg sm:text-3xl">
              This investigation is running
            </h1>
            <p className="mt-2 text-base leading-relaxed text-muted">
              The agents are working now. This page updates itself as each step is recorded.
            </p>
          </header>
          <Card className="p-4 sm:p-5">
            <div className="flex items-center gap-2">
              <Loader2 size={16} className="animate-spin text-brand" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-fg">What has happened so far</h2>
            </div>
            <Timeline events={liveEvents} />
          </Card>
        </div>
      );
    }
    if (investigation.isError) {
      return (
        <div className="space-y-4">
          <ErrorNotice message={investigation.error.message} />
          <Link to="/investigations" className="text-sm text-brand hover:underline">
            Back to the investigations
          </Link>
        </div>
      );
    }
    return (
      <EmptyState
        title="This case file is not available"
        detail="The investigation id may be wrong, or the report may not have been stored yet."
      />
    );
  }

  const proposal = detail.proposal ?? report.thresholdProposal;

  return (
    <div className="space-y-6">
      <header className="max-w-3xl">
        <Link
          to="/investigations"
          className="inline-flex items-center gap-1 text-sm text-muted hover:text-brand"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          All investigations
        </Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-fg sm:text-3xl">
          {humanizeTimestamps(report.headline)}
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <RiskBadge level={report.risk.level} score={report.risk.score} />
          <CoinChip symbol={report.symbol} />
          <ProvenanceBadge source={detail.source} />
          <span className="text-xs text-muted">
            {formatTimestamp(report.createdAt)} · took {Math.round(report.durationMs / 100) / 10}s
          </span>
        </div>
        <p className="mt-3 text-sm text-muted">Monitoring only. Not financial or trading advice.</p>
      </header>

      <div className="lg:grid lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-8">
        <nav aria-label="Case file sections" className="lg:sticky lg:top-20 lg:self-start">
          <ul className="mb-4 flex gap-2 overflow-x-auto pb-1 lg:mb-0 lg:flex-col lg:overflow-visible">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className="block whitespace-nowrap rounded-md px-2 py-1 text-xs text-muted hover:bg-panel-muted hover:text-brand lg:text-sm"
                >
                  {section.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="space-y-6">
          <CaseSection id="verdict" title="Verdict">
            <Card className="p-4 sm:p-5">
              <p className="text-base leading-relaxed text-fg">{report.executiveSummary}</p>
              <h3 className="mt-4 text-sm font-semibold text-fg">
                Suggested monitoring actions (not trading advice)
              </h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
                {report.recommendedActions.map((action) => (
                  <li key={action}>{action}</li>
                ))}
              </ul>
            </Card>
          </CaseSection>

          <CaseSection id="agents" title="How the agents worked">
            <Card className="p-4 sm:p-5">
              <AgentGraph
                nodes={nodes}
                handoffs={detail.handoffs}
                selected={selectedNode}
                onSelect={setSelectedNode}
              />
              {selectedNode && (
                <NodePanel
                  nodeId={selectedNode}
                  report={report}
                  detail={detail}
                  handoffs={detail.handoffs}
                />
              )}

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <div>
                  <h3 className="text-sm font-semibold text-fg">The plan</h3>
                  {detail.plan ? (
                    <ol className="mt-2 space-y-1.5">
                      {detail.plan.goals.map((goal) => (
                        <li key={goal.id} className="flex items-start gap-2 text-sm">
                          <span className="mt-0.5">
                            {goal.status === 'completed' ? (
                              <CheckCircle2 size={14} className="text-ok" aria-hidden="true" />
                            ) : goal.status === 'degraded' ? (
                              <TriangleAlert size={14} className="text-warn" aria-hidden="true" />
                            ) : goal.status === 'skipped' ? (
                              <XCircle size={14} className="text-muted" aria-hidden="true" />
                            ) : (
                              <Loader2 size={14} className="text-muted" aria-hidden="true" />
                            )}
                          </span>
                          <span className="text-muted">
                            {goal.description}{' '}
                            <span className="text-xs text-muted">({goal.status})</span>
                          </span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="mt-1 text-sm text-muted">No plan was stored for this run.</p>
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-fg">The route</h3>
                  <p className="mt-1 text-sm text-muted">
                    {routeSentence(report, detail.plan?.rationale)}
                  </p>
                  {detail.handoffs.length > 0 && (
                    <ul className="mt-2 space-y-1 text-sm text-muted">
                      {detail.handoffs.map((handoff) => (
                        <li key={handoff.handoffId}>
                          <span className="font-medium text-fg">
                            {AGENT_LABELS[handoff.fromAgent]} asked {AGENT_LABELS[handoff.toAgent]}{' '}
                            for help
                          </span>{' '}
                          — {handoff.reason} ({handoff.status})
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </Card>
          </CaseSection>

          <CaseSection id="findings" title="What each agent found">
            {report.findings.length === 0 ? (
              <EmptyState
                title="No findings were recorded"
                detail="Every agent in this route failed before it could report anything."
              />
            ) : (
              <ul className="space-y-3">
                {report.findings.map((finding) => (
                  <li key={finding.agent}>
                    <Card className="p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-fg">
                          {AGENT_LABELS[finding.agent]}
                        </h3>
                        <span className="text-xs text-muted">
                          confidence {Math.round(finding.confidence * 100)}%
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted">{finding.summary}</p>
                      {finding.toolCalls.length > 0 && (
                        <Accordion type="single" className="mt-2">
                          <AccordionItem value="tools">
                            <AccordionTrigger>
                              Show the {finding.toolCalls.length} tool call
                              {finding.toolCalls.length === 1 ? '' : 's'} this agent made
                            </AccordionTrigger>
                            <AccordionContent>
                              <ul className="space-y-1">
                                {finding.toolCalls.map((call) => (
                                  <li key={call.name} className="text-xs">
                                    <span className="font-mono text-fg">{call.name}</span>{' '}
                                    <span className="text-muted">
                                      · {call.ok ? 'worked' : 'failed'} · {call.latencyMs} ms
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </AccordionContent>
                          </AccordionItem>
                        </Accordion>
                      )}
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </CaseSection>

          <CaseSection id="evidence" title="Evidence">
            <Card className="p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-fg">Similar past episodes</h3>
              {report.analogues.length === 0 ? (
                <p className="mt-1 text-sm text-muted">
                  No similar past episode was found for this move.
                </p>
              ) : (
                <Table className="mt-2">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Asset</TableHead>
                      <TableHead>Similarity</TableHead>
                      <TableHead>After 1 hour</TableHead>
                      <TableHead>After 4 hours</TableHead>
                      <TableHead>After 24 hours</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.analogues.map((analogue) => (
                      <TableRow key={analogue.episodeId}>
                        <TableCell>{formatTimestamp(analogue.start, false)}</TableCell>
                        <TableCell className="font-mono text-xs">
                          {analogue.symbol ?? report.symbol}
                        </TableCell>
                        <TableCell>{analogue.distance.toFixed(3)}</TableCell>
                        <TableCell>{forwardReturn(analogue.forwardReturns.h1)}</TableCell>
                        <TableCell>{forwardReturn(analogue.forwardReturns.h4)}</TableCell>
                        <TableCell>{forwardReturn(analogue.forwardReturns.h24)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}

              <h3 className="mt-5 text-sm font-semibold text-fg">News sources</h3>
              {report.sources.length === 0 ? (
                <p className="mt-1 text-sm text-muted">
                  No news evidence found. The report does not guess a cause.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {report.sources.map((source) => (
                    <li key={source.url} className="text-sm">
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
                      >
                        {source.title}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                      <div className="text-xs text-muted">
                        {domainOf(source.url)} · {source.publishedAt ?? 'date not recorded'} ·
                        provider not recorded in this report
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </CaseSection>

          <CaseSection id="trust" title="Trust checks">
            <Card className="space-y-4 p-4 sm:p-5">
              <div>
                <h3 className="text-sm font-semibold text-fg">Fact check</h3>
                <p className="mt-1 text-sm text-muted">
                  {Math.round(report.groundedness.score * 100)}% of the numbers in the report were
                  traced back to tool data ({report.groundedness.checkedNumbers} checked).
                </p>
                {report.groundedness.ungroundedNumbers.length > 0 && (
                  <p className="mt-1 text-sm text-warn">
                    These numbers could not be traced:{' '}
                    <span className="font-mono">
                      {report.groundedness.ungroundedNumbers.join(', ')}
                    </span>
                  </p>
                )}
              </div>

              <div>
                <h3 className="text-sm font-semibold text-fg">Source check</h3>
                <p className="mt-1 text-sm text-muted">
                  {report.sources.length === 0
                    ? 'No source was cited, so there was nothing to check.'
                    : `Every one of the ${report.sources.length} cited sources came from the news tool.`}
                </p>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-fg">Risk breakdown</h3>
                <RiskBar
                  deterministic={report.risk.deterministic}
                  adjustment={report.risk.adjustment}
                  score={report.risk.score}
                />
                <p className="mt-1 text-sm text-muted">{report.risk.justification}</p>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-fg">Degraded flags</h3>
                {report.degradedFlags.length === 0 ? (
                  <p className="mt-1 text-sm text-muted">
                    Nothing degraded: every agent answered with its own tools.
                  </p>
                ) : (
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
                    {report.degradedFlags.map((flag) => (
                      <li key={flag}>{degradedExplanation(flag)}</li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>
          </CaseSection>

          {proposal && (
            <CaseSection id="proposal" title="Proposed detector change">
              <Card className="p-4 sm:p-5">
                <ProposalBlock proposal={proposal} />
                {isOperator && token && proposal.status === 'pending' && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      disabled={decide.isPending}
                      onClick={() =>
                        decide.mutate(
                          {
                            id: proposal.id,
                            decision: 'approved',
                            decidedBy: 'operator',
                            token,
                          },
                          { onError: (error) => setActionError(error.message) },
                        )
                      }
                    >
                      Approve this proposal
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={decide.isPending}
                      onClick={() =>
                        decide.mutate(
                          {
                            id: proposal.id,
                            decision: 'rejected',
                            decidedBy: 'operator',
                            token,
                          },
                          { onError: (error) => setActionError(error.message) },
                        )
                      }
                    >
                      Reject this proposal
                    </Button>
                  </div>
                )}
                {actionError && <ErrorNotice message={actionError} />}
                {!isOperator && (
                  <p className="mt-3 text-xs text-muted">
                    Approving a proposal records the decision only. Applying it stays a manual edit
                    of the configuration file.
                  </p>
                )}
              </Card>
            </CaseSection>
          )}

          <CaseSection id="technical" title="Technical details">
            <Accordion type="multiple">
              <AccordionItem value="trace">
                <AccordionTrigger>Trace</AccordionTrigger>
                <AccordionContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Node</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Duration</TableHead>
                        <TableHead>Tool calls</TableHead>
                        <TableHead>Tokens</TableHead>
                        <TableHead>Cost</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.trace.map((entry) => (
                        <TableRow key={`${entry.node}-${entry.startedAt}`}>
                          <TableCell className="text-xs">{entry.node}</TableCell>
                          <TableCell>
                            <AgentStateBadge status={entry.status} />
                          </TableCell>
                          <TableCell>{entry.durationMs} ms</TableCell>
                          <TableCell>{entry.toolCalls}</TableCell>
                          <TableCell>{entry.tokens}</TableCell>
                          <TableCell>${entry.costUsd.toFixed(6)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="tools">
                <AccordionTrigger>Tool calls with their inputs and outputs</AccordionTrigger>
                <AccordionContent>
                  <ul className="space-y-3">
                    {detail.traces.flatMap((trace) =>
                      trace.toolCalls.map((call) => (
                        <li key={`${trace.traceId}-${call.toolCallId}`} className="text-xs">
                          <div className="font-mono text-fg">{call.name}</div>
                          <div className="text-muted">
                            {call.ok ? 'worked' : `failed: ${call.error ?? 'unknown error'}`} ·{' '}
                            {call.latencyMs} ms
                          </div>
                          <pre className="mt-1 max-h-40 overflow-auto rounded bg-panel-muted p-2 font-mono">
                            {JSON.stringify({ args: call.args, output: call.output }, null, 2)}
                          </pre>
                          <div className="font-mono text-muted">hash {call.outputHash}</div>
                        </li>
                      )),
                    )}
                  </ul>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="plan-json">
                <AccordionTrigger>Stored plan</AccordionTrigger>
                <AccordionContent>
                  <pre className="max-h-60 overflow-auto rounded bg-panel-muted p-2 font-mono text-xs">
                    {JSON.stringify(detail.plans, null, 2)}
                  </pre>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="report-json">
                <AccordionTrigger>Raw report</AccordionTrigger>
                <AccordionContent>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => downloadJson(report, `${report.investigationId}.json`)}
                    >
                      <Download size={14} aria-hidden="true" />
                      Download the report JSON
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => downloadJson(detail, `${report.investigationId}-detail.json`)}
                    >
                      <FileJson size={14} aria-hidden="true" />
                      Download the full case file
                    </Button>
                  </div>
                  <pre className="mt-2 max-h-60 overflow-auto rounded bg-panel-muted p-2 font-mono text-xs">
                    {JSON.stringify(report, null, 2)}
                  </pre>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </CaseSection>

          {isOperator && token && (
            <Card className="p-4">
              <h3 className="text-sm font-semibold text-fg">Operator actions</h3>
              <p className="mt-1 text-sm text-muted">
                Re-running queues a new investigation for the same alert. The original report is
                kept.
              </p>
              <Button
                variant="secondary"
                className="mt-2"
                disabled={rerun.isPending}
                onClick={() =>
                  rerun.mutate(
                    { alertId: report.alertId, requestedBy: 'operator', token },
                    { onError: (error) => setActionError(error.message) },
                  )
                }
              >
                <RotateCcw size={14} aria-hidden="true" />
                Re-run this investigation
              </Button>
              {rerun.isSuccess && <p className="mt-2 text-sm text-ok">The re-run was queued.</p>}
              {actionError && <ErrorNotice message={actionError} />}
            </Card>
          )}

          {events.data && events.data.events.length > 0 && (
            <Card className="p-4 sm:p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-fg">
                <History size={15} aria-hidden="true" />
                What happened while it ran
              </h3>
              <Timeline events={events.data.events} />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

/** The recorded steps of one investigation, oldest first. */
function Timeline({ events }: { events: InvestigationEvent[] }) {
  return (
    <ol className="mt-2 space-y-1">
      {events.map((event) => (
        <li key={event.seq} className="flex gap-2 text-sm text-muted">
          <span className="font-mono text-xs text-muted">{formatTimestamp(event.ts, false)}</span>
          <span>
            {event.summary}
            {event.degraded && (
              <span className="ml-1 inline-flex items-center gap-1 text-xs text-warn">
                <TriangleAlert size={11} aria-hidden="true" />
                degraded
              </span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

function CaseSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-24">
      <h2 id={`${id}-heading`} className="mb-2 text-lg font-semibold text-fg">
        {title}
      </h2>
      {children}
    </section>
  );
}

function NodePanel({
  nodeId,
  report,
  detail,
  handoffs,
}: {
  nodeId: string;
  report: InvestigationReport;
  detail: {
    traces: Array<{ agent: string; status: string; toolCalls: unknown[]; error?: string }>;
  };
  handoffs: Array<{
    handoffId: string;
    fromAgent: string;
    toAgent: string;
    reason: string;
    status: string;
  }>;
}) {
  const finding = report.findings.find((item) => item.agent === nodeId);
  const trace = detail.traces.find((item) => item.agent === nodeId);
  const related = handoffs.filter(
    (handoff) => handoff.fromAgent === nodeId || handoff.toAgent === nodeId,
  );

  return (
    <div className="mt-3 rounded-lg border border-line bg-panel-muted/50 p-3">
      <h3 className="text-sm font-semibold text-fg">{AGENT_LABELS[nodeId as AgentId] ?? nodeId}</h3>
      {finding ? (
        <>
          <p className="mt-1 text-sm text-muted">{finding.summary}</p>
          <p className="mt-1 text-xs text-muted">
            confidence {Math.round(finding.confidence * 100)}% · {finding.toolCalls.length} tool
            call
            {finding.toolCalls.length === 1 ? '' : 's'}
          </p>
        </>
      ) : (
        <p className="mt-1 text-sm text-muted">
          This agent did not produce a finding for this investigation.
        </p>
      )}
      {trace?.error && <p className="mt-1 text-xs text-warn">{trace.error}</p>}
      {related.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-muted">
          {related.map((handoff) => (
            <li key={handoff.handoffId}>
              {handoff.fromAgent} asked {handoff.toAgent} for help: {handoff.reason} (
              {handoff.status})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RiskBar({
  deterministic,
  adjustment,
  score,
}: {
  deterministic: number;
  adjustment: number;
  score: number;
}) {
  const ruleWidth = Math.max(0, Math.min(100, deterministic));
  const adjustStart = Math.max(0, Math.min(100, deterministic));
  const adjustWidth = Math.max(0, Math.min(100 - adjustStart, adjustment));
  return (
    <div className="mt-2">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-panel-muted">
        <span
          className="h-full bg-brand"
          style={{ width: `${ruleWidth}%` }}
          title={`Rule-based score ${deterministic}`}
        />
        {adjustWidth > 0 && (
          <span
            className={cn('h-full', adjustment > 0 ? 'bg-warn' : 'bg-info')}
            style={{ marginLeft: `${adjustStart}%`, width: `${adjustWidth}%` }}
            title={`Model adjustment ${adjustment}`}
          />
        )}
      </div>
      <p className="mt-1 text-xs text-muted">
        Rule-based score {deterministic} · model adjustment {adjustment >= 0 ? '+' : ''}
        {adjustment} · final score {score}
      </p>
    </div>
  );
}

function ProposalBlock({ proposal }: { proposal: ThresholdProposal }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-fg">Status</span>
        <span className="text-sm text-muted">{proposal.status}</span>
        {proposal.decidedAt && (
          <span className="text-xs text-muted">
            decided {formatTimestamp(proposal.decidedAt)} by {proposal.decidedBy}
          </span>
        )}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Setting</TableHead>
            <TableHead>Now</TableHead>
            <TableHead>Proposed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(
            [
              ['elevatedZ', 'Unusual threshold'],
              ['highZ', 'Very unusual threshold'],
              ['exitZ', 'Settled threshold'],
              ['cooldownMinutes', 'Cool-down (minutes)'],
            ] as const
          ).map(([key, label]) => (
            <TableRow key={key}>
              <TableCell>{label}</TableCell>
              <TableCell>current value</TableCell>
              <TableCell>{proposal.proposed[key]}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-sm text-muted">{proposal.rationale}</p>
      {proposal.evidence.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          {proposal.evidence.map((item) => (
            <li key={item.slice(0, 60)}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function forwardReturn(value: number | null): string {
  if (value === null) return 'not yet known at alert time';
  return `${(value * 100).toFixed(2)}%`;
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'domain not available';
  }
}

function degradedExplanation(flag: string): string {
  const known: Record<string, string> = {
    supervisor_degraded: 'The supervisor could not answer, so the fixed routing rules were used.',
    risk_assessor_degraded: 'The risk assessor could not answer, so the rule-based score was used.',
    reporter_degraded: 'The reporter could not answer, so the deterministic summary was used.',
    reporter_trading_advice: 'The draft contained trading advice, so it was replaced.',
    reporter_ungrounded: 'The draft contained a number no tool produced, so it was replaced.',
    risk_adjustment_rejected:
      'The model asked for an adjustment outside the allowed range, so the rule-based score was kept.',
  };
  if (known[flag]) return known[flag];
  if (flag.startsWith('ungrounded_numbers:')) {
    return `The ${flag.split(':')[1]} agent wrote a number no tool produced, so its answer was replaced.`;
  }
  if (flag.startsWith('handoff_rejected:')) {
    return `The ${flag.split(':')[1]} agent asked another agent for help in a way the rules do not allow, so the request was recorded and refused.`;
  }
  return `Flag recorded by the run: ${flag}`;
}

/**
 * The reason a specialist was not run. It comes from the stored route and the
 * stored plan rationale; nothing is invented here.
 */
function skipReason(report: InvestigationReport, agent: AgentId, rationale?: string): string {
  if (report.route.shortCircuited) {
    return 'The investigation ended early, so this specialist was not needed.';
  }
  if (rationale) {
    const clause = rationale
      .split(';')
      .map((part) => part.trim())
      .find((part) =>
        SKIP_KEYWORDS[agent].some((keyword) => part.toLowerCase().includes(keyword.toLowerCase())),
      );
    if (clause) return `The stored route says: ${clause}.`;
  }
  return 'This specialist was not part of the stored route.';
}

/** Builds the route sentence from the stored route and the stored rationale only. */
function routeSentence(report: InvestigationReport, rationale?: string): string {
  const names = report.route.selected.map((agent) => AGENT_LABELS[agent]);
  const parts: string[] = [];
  if (report.route.shortCircuited) {
    parts.push(
      'The anomaly investigator judged the move not significant, so the investigation ended early.',
    );
  }
  parts.push(`The stored route ran ${names.join(', ')}.`);
  if (report.route.llmAdditions.length > 0) {
    parts.push(
      `The supervisor added ${report.route.llmAdditions
        .map((agent) => AGENT_LABELS[agent])
        .join(', ')}.`,
    );
  }
  if (rationale) {
    parts.push(`The stored reasons were: ${rationale}.`);
  }
  return parts.join(' ');
}

function downloadJson(value: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
