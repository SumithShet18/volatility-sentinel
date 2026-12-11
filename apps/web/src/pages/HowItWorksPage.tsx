import { useState } from 'react';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  Database,
  Gauge,
  Radio,
  Server,
  TriangleAlert,
} from 'lucide-react';
import { AGENT_ROSTER } from '@volsentry/schemas';
import { ErrorNotice, Loading } from '../components/AsyncState';
import { AiModeBadge, NewsModeBadge } from '../components/ModeBadges';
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
import { useConfigQuery, useLimitationsQuery, usePipelineQuery } from '../lib/queries';
import { GLOSSARY } from '../lib/glossary';
import { formatRelative } from '../lib/format';
import { cn } from '../components/ui/utils';

type Health = 'ok' | 'degraded' | 'down' | 'unknown' | 'checking';

interface ArchitectureBox {
  id: string;
  title: string;
  description: string;
  health: Health;
  detail: string;
  icon: typeof Radio;
}

function HealthMark({ health }: { health: Health }) {
  const styles: Record<Health, string> = {
    ok: 'text-ok',
    degraded: 'text-warn',
    down: 'text-danger',
    unknown: 'text-muted',
    checking: 'text-muted',
  };
  const labels: Record<Health, string> = {
    ok: 'Working',
    degraded: 'Partly working',
    down: 'Not working',
    unknown: 'Not available',
    checking: 'Checking…',
  };
  const glyph: Record<Health, string> = {
    ok: '✓',
    degraded: '!',
    down: '✕',
    unknown: '·',
    checking: '…',
  };
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-semibold', styles[health])}>
      <span aria-hidden="true">{glyph[health]}</span>
      {labels[health]}
    </span>
  );
}

export default function HowItWorksPage() {
  const config = useConfigQuery();
  const pipeline = usePipelineQuery();
  const limitations = useLimitationsQuery();
  const [openBox, setOpenBox] = useState<string | null>(null);

  const detector = config.data?.detector ?? {};
  const services = pipeline.data?.services ?? [];
  const freshness = pipeline.data?.freshness ?? [];
  const groups = pipeline.data?.groups ?? [];
  const topics = pipeline.data?.topics ?? [];

  const serviceHealth = (name: string): Health => {
    const service = services.find((item) => item.name === name);
    if (!service) return 'unknown';
    return service.status === 'ok' ? 'ok' : 'down';
  };

  const latestRow = freshness[0]?.latestVolatility ?? null;
  const latestAlert = freshness[0]?.latestAlert ?? null;
  const brokerHealth: Health =
    pipeline.data?.broker.status === 'ok'
      ? 'ok'
      : pipeline.data?.broker.status === 'unavailable'
        ? 'down'
        : 'unknown';

  const measuredBoxes: ArchitectureBox[] = [
    {
      id: 'market',
      title: 'Market data',
      description: 'Live prices arrive from the exchange every second.',
      health: freshness.length > 0 ? 'ok' : 'unknown',
      detail: latestRow
        ? `Latest detector row ${formatRelative(latestRow)} old.`
        : 'No freshness reading yet.',
      icon: Radio,
    },
    {
      id: 'bus',
      title: 'Message bus',
      description: 'Every message is written to a durable log before anything reads it.',
      health: brokerHealth,
      detail: pipeline.data?.broker.error ?? 'The broker is reachable.',
      icon: Server,
    },
    {
      id: 'detector',
      title: 'Detector',
      description: 'Compares each minute with the previous day and raises an alert.',
      health: latestRow ? 'ok' : 'unknown',
      detail: latestRow
        ? `Last comparison ${formatRelative(latestRow)} old.`
        : 'The detector has not published a row yet.',
      icon: Gauge,
    },
    {
      id: 'alert',
      title: 'Alert',
      description: 'An alert opens a turbulent period and asks the agent team to look.',
      health: latestAlert ? 'ok' : 'unknown',
      detail: latestAlert
        ? `Most recent alert ${formatRelative(latestAlert)} old.`
        : 'No alert has been raised yet.',
      icon: TriangleAlert,
    },
    {
      id: 'agents',
      title: 'Agent team',
      description: 'A supervisor plans the work and the specialists investigate.',
      health: serviceHealth('agents'),
      detail:
        serviceHealth('agents') === 'ok'
          ? 'The agent service is running and its consumer is active.'
          : 'The agent service is not reachable, so no investigation can start.',
      icon: Bot,
    },
    {
      id: 'report',
      title: 'Report',
      description: 'The report and every number behind it are stored and can be checked.',
      health: pipeline.data?.database.status === 'ok' ? 'ok' : 'unknown',
      detail:
        pipeline.data?.database.status === 'ok'
          ? 'The database is reachable.'
          : 'The database is not reachable.',
      icon: Database,
    },
  ];

  const boxes: ArchitectureBox[] = measuredBoxes.map((box) =>
    // Until the pipeline answer arrives, "Not available" would be a false
    // claim: the stage has not been measured yet.
    pipeline.isPending ? { ...box, health: 'checking' as Health } : box,
  );

  const risk = config.data?.risk;

  return (
    <div className="space-y-8">
      <section className="max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">How it works</h1>
        <p className="mt-2 text-base leading-relaxed text-muted sm:text-lg">
          This page explains what the system does, what is real, and where the limits are.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <AiModeBadge config={config.data} />
          <NewsModeBadge config={config.data} />
        </div>
      </section>

      <section aria-labelledby="architecture">
        <h2 id="architecture" className="mb-2 text-lg font-semibold text-fg">
          The path a price swing takes
        </h2>
        <p className="mb-3 max-w-3xl text-sm text-muted">
          Each box shows the live health of that stage. Open a box to see the measured detail.
        </p>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {boxes.map((box, index) => (
            <li key={box.id}>
              <Card className="h-full p-4">
                <div className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <box.icon size={17} className="text-brand" aria-hidden="true" />
                    <span className="text-sm font-semibold text-fg">{box.title}</span>
                  </span>
                  <HealthMark health={box.health} />
                </div>
                <p className="mt-1.5 text-sm text-muted">{box.description}</p>
                <button
                  type="button"
                  onClick={() => setOpenBox(openBox === box.id ? null : box.id)}
                  aria-expanded={openBox === box.id}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                >
                  {openBox === box.id ? 'Hide detail' : 'Show detail'}
                  <ChevronDown
                    size={13}
                    className={cn('transition-transform', openBox === box.id && 'rotate-180')}
                    aria-hidden="true"
                  />
                </button>
                {openBox === box.id && (
                  <p className="mt-2 border-t border-line pt-2 text-xs text-muted">{box.detail}</p>
                )}
                {index < boxes.length - 1 && <span className="sr-only">then</span>}
              </Card>
            </li>
          ))}
        </ol>

        <Accordion type="multiple" className="mt-4">
          <AccordionItem value="consumers">
            <AccordionTrigger>Message consumers and their lag</AccordionTrigger>
            <AccordionContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Consumer</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead>Members</TableHead>
                    <TableHead>Lag</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {groups.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4}>No consumer readings yet.</TableCell>
                    </TableRow>
                  )}
                  {groups.map((group) => (
                    <TableRow key={group.groupId}>
                      <TableCell className="font-mono text-xs">{group.groupId}</TableCell>
                      <TableCell>{group.state}</TableCell>
                      <TableCell>{group.members}</TableCell>
                      <TableCell>{group.totalLag ?? 'not available'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="topics">
            <AccordionTrigger>Topics and message counts</AccordionTrigger>
            <AccordionContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Topic</TableHead>
                    <TableHead>Partitions</TableHead>
                    <TableHead>Messages</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {topics.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={3}>No topic readings yet.</TableCell>
                    </TableRow>
                  )}
                  {topics.map((topic) => (
                    <TableRow key={topic.topic}>
                      <TableCell className="font-mono text-xs">{topic.topic}</TableCell>
                      <TableCell>{topic.partitions}</TableCell>
                      <TableCell>{topic.messages}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="freshness">
            <AccordionTrigger>How fresh the stored data is</AccordionTrigger>
            <AccordionContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Asset</TableHead>
                    <TableHead>Latest row</TableHead>
                    <TableHead>Latest alert</TableHead>
                    <TableHead>Stored rows</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {freshness.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4}>No freshness readings yet.</TableCell>
                    </TableRow>
                  )}
                  {freshness.map((row) => (
                    <TableRow key={row.symbol}>
                      <TableCell className="font-mono text-xs">{row.symbol}</TableCell>
                      <TableCell>{row.latestVolatility ?? 'not available'}</TableCell>
                      <TableCell>{row.latestAlert ?? 'not available'}</TableCell>
                      <TableCell>{row.volatilityRows}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </section>

      <section aria-labelledby="agent-team">
        <h2 id="agent-team" className="mb-2 text-lg font-semibold text-fg">
          The agent team
        </h2>
        <p className="mb-3 max-w-3xl text-sm text-muted">
          Each agent has a fixed list of read-only tools. It cannot invent a number: every number it
          writes has to come from one of those tools.
        </p>
        <ul className="grid gap-3 md:grid-cols-2">
          {AGENT_ROSTER.map((agent) => (
            <li key={agent.id}>
              <Card className="h-full p-4">
                <h3 className="text-sm font-semibold text-fg">{agent.label}</h3>
                <p className="mt-1 text-sm text-muted">{agent.purpose}</p>
                <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-muted">
                  Tools it may use
                </p>
                {agent.tools.length === 0 ? (
                  <p className="mt-1 text-xs text-muted">
                    None: it writes from what the others found.
                  </p>
                ) : (
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {agent.tools.map((tool) => (
                      <li
                        key={tool}
                        className="rounded border border-line bg-panel-muted px-1.5 py-0.5 font-mono text-[11px] text-fg"
                      >
                        {tool}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="risk-scoring">
        <h2 id="risk-scoring" className="mb-2 text-lg font-semibold text-fg">
          How risk is scored
        </h2>
        <ol className="max-w-3xl space-y-2 text-sm text-muted">
          <li>
            <span className="font-semibold text-fg">1. Rules first.</span> A fixed formula turns
            four measured inputs into a score from 0 to 100: how unusual the swing was
            {risk ? ` (weight ${risk.weights.z})` : ''}, how unusual the volume was
            {risk ? ` (weight ${risk.weights.volume})` : ''}, how many other assets were also moving
            {risk ? ` (weight ${risk.weights.peers})` : ''}, and how similar past episodes turned
            out
            {risk ? ` (weight ${risk.weights.analogue})` : ''}.
          </li>
          <li>
            <span className="font-semibold text-fg">2. Bands.</span> The score becomes a level:{' '}
            {risk
              ? `Medium from ${risk.bands.medium}, High from ${risk.bands.high}, Critical from ${risk.bands.critical}.`
              : 'the bands are shown once the configuration loads.'}
          </li>
          <li>
            <span className="font-semibold text-fg">3. The model may adjust it slightly.</span> The
            model can add or remove a small amount, but only within the configured bound, and every
            number in its explanation has to appear in the tool data.
          </li>
          <li>
            <span className="font-semibold text-fg">4. The rules always win.</span> If the model's
            answer is out of range or not grounded, the fixed score is kept and the report says the
            agent fell back to a rule-based answer.
          </li>
        </ol>
      </section>

      <section aria-labelledby="methodology">
        <h2 id="methodology" className="mb-2 text-lg font-semibold text-fg">
          Methodology
        </h2>
        <p className="mb-3 max-w-3xl text-sm text-muted">
          The values below are read from the running configuration, so they always match the
          detector that produced the data.
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Setting</TableHead>
              <TableHead>Value</TableHead>
              <TableHead>What it means</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Normal level window</TableCell>
              <TableCell>
                {String(detector.baselineWindowMinutes ?? 'not available')} minutes
              </TableCell>
              <TableCell>How far back the usual behaviour is measured.</TableCell>
            </TableRow>
            <TableRow>
              <TableCell>Baseline grid</TableCell>
              <TableCell>
                {String(detector.baselineGridMinutes ?? 'not available')} minutes
              </TableCell>
              <TableCell>How often a sample is taken for that usual behaviour.</TableCell>
            </TableRow>
            <TableRow>
              <TableCell>Baseline samples</TableCell>
              <TableCell>{String(detector.baselinePoints ?? 'not available')}</TableCell>
              <TableCell>How many samples make up the usual behaviour.</TableCell>
            </TableRow>
            <TableRow>
              <TableCell>Elevated threshold</TableCell>
              <TableCell>{String(detector.elevatedZ ?? 'not available')} standard swings</TableCell>
              <TableCell>How unusual a swing has to be to be called unusual.</TableCell>
            </TableRow>
            <TableRow>
              <TableCell>High threshold</TableCell>
              <TableCell>{String(detector.highZ ?? 'not available')} standard swings</TableCell>
              <TableCell>How unusual a swing has to be to be called very unusual.</TableCell>
            </TableRow>
            <TableRow>
              <TableCell>Cool-down</TableCell>
              <TableCell>{String(detector.cooldownMinutes ?? 'not available')} minutes</TableCell>
              <TableCell>How long the system waits before alerting again.</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </section>

      <section aria-labelledby="what-is-real">
        <h2 id="what-is-real" className="mb-2 text-lg font-semibold text-fg">
          What is real and what is not
        </h2>
        <ul className="max-w-3xl space-y-2 text-sm text-muted">
          <li className="flex items-start gap-2">
            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
            <span>
              <span className="font-semibold text-fg">Live market data is real.</span> Prices come
              from the exchange; nothing is simulated.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
            <span>
              <span className="font-semibold text-fg">Every number in a report is checked.</span>{' '}
              The fact-check score on the case file says how many numbers were traced back to tool
              data.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
            <span>
              <span className="font-semibold text-fg">No synthetic market data exists.</span> The
              archive holds real candles and the replay runs the real detector.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
            <span>
              <span className="font-semibold text-fg">A degraded answer is shown as degraded.</span>{' '}
              When a model or a provider fails, the report says so and keeps the rule-based answer.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
            <span>
              <span className="font-semibold text-fg">Replay uses recorded answers.</span> The
              replay banner says so, so a recorded run is never mistaken for a live one.
            </span>
          </li>
        </ul>
      </section>

      <section aria-labelledby="glossary">
        <h2 id="glossary" className="mb-2 text-lg font-semibold text-fg">
          Glossary
        </h2>
        <Accordion type="multiple" className="max-w-3xl">
          {GLOSSARY.map((entry) => (
            <AccordionItem key={entry.term} value={entry.term}>
              <AccordionTrigger>{entry.term}</AccordionTrigger>
              <AccordionContent>
                <p>{entry.plain}</p>
                <p className="mt-1 text-xs text-muted">{entry.technical}</p>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>

      <section aria-labelledby="limitations">
        <h2 id="limitations" className="mb-2 text-lg font-semibold text-fg">
          Limitations
        </h2>
        {limitations.isPending ? (
          <Loading label="Loading the limitations…" />
        ) : limitations.isError ? (
          <ErrorNotice message={limitations.error.message} />
        ) : limitations.data?.limitations.length ? (
          <div className="space-y-4">
            {limitations.data.limitations.map((section) => (
              <div key={section.heading}>
                <h3 className="text-sm font-semibold text-fg">{section.heading}</h3>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
                  {section.items.map((item) => (
                    <li key={item.slice(0, 60)}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">The limitations file is not available in this build.</p>
        )}
      </section>

      <section aria-labelledby="links">
        <h2 id="links" className="mb-2 text-lg font-semibold text-fg">
          Links
        </h2>
        <ul className="flex flex-wrap gap-3 text-sm">
          <li>
            <a
              href={config.data?.app.repositoryUrl ?? '#'}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-brand hover:underline"
            >
              Project on GitHub
              <ArrowRight size={13} aria-hidden="true" />
            </a>
          </li>
          <li>
            <a href="/docs" target="_blank" rel="noreferrer" className="text-brand hover:underline">
              API documentation
            </a>
          </li>
          <li>
            <a
              href="/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="text-brand hover:underline"
            >
              OpenAPI description
            </a>
          </li>
        </ul>
      </section>
    </div>
  );
}
