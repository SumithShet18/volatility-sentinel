import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  CircleSlash,
  History,
  Info,
  Radio,
  Siren,
  XCircle,
} from 'lucide-react';
import type { AgentTraceStatus, RiskLevel, Source } from '@volsentry/schemas';
import { cn } from './ui/utils';

const RISK_STYLE: Record<
  RiskLevel,
  { icon: typeof CheckCircle2; className: string; label: string }
> = {
  Low: { icon: CheckCircle2, className: 'border-line bg-panel-muted text-muted', label: 'Low' },
  Medium: { icon: Info, className: 'border-info/40 bg-info/15 text-info', label: 'Medium' },
  High: { icon: AlertTriangle, className: 'border-warn/40 bg-warn/15 text-warn', label: 'High' },
  Critical: {
    icon: Siren,
    className: 'border-danger/40 bg-danger/15 text-danger',
    label: 'Critical',
  },
};

/** How serious the investigation judged the move to be. */
export function RiskBadge({
  level,
  score,
  className,
}: {
  level: RiskLevel;
  score?: number;
  className?: string;
}) {
  const { icon: Icon, className: tone, label } = RISK_STYLE[level];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide',
        tone,
        className,
      )}
    >
      <Icon size={13} aria-hidden="true" />
      {label}
      {typeof score === 'number' && <span className="font-mono">{score}</span>}
    </span>
  );
}

const AGENT_STATE: Record<
  AgentTraceStatus,
  { icon: typeof CheckCircle2; className: string; label: string }
> = {
  completed: {
    icon: CheckCircle2,
    className: 'border-ok/40 bg-ok/15 text-ok',
    label: 'Ran',
  },
  skipped: {
    icon: CircleSlash,
    className: 'border-line bg-panel-muted text-muted',
    label: 'Skipped',
  },
  degraded: {
    icon: AlertTriangle,
    className: 'border-warn/40 bg-warn/15 text-warn',
    label: 'Degraded',
  },
  failed: {
    icon: XCircle,
    className: 'border-danger/40 bg-danger/15 text-danger',
    label: 'Failed',
  },
};

/** What an agent did, or why it did not run. */
export function AgentStateBadge({
  status,
  reason,
  className,
}: {
  status: AgentTraceStatus;
  reason?: string | null;
  className?: string;
}) {
  const { icon: Icon, className: tone, label } = AGENT_STATE[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
        tone,
        className,
      )}
      title={reason ?? undefined}
    >
      <Icon size={11} aria-hidden="true" />
      {label}
    </span>
  );
}

const PROVENANCE: Record<Source, { icon: typeof Radio; className: string; label: string }> = {
  live: { icon: Radio, className: 'border-ok/40 bg-ok/15 text-ok', label: 'Live' },
  replay: { icon: History, className: 'border-info/40 bg-info/15 text-info', label: 'Replay' },
  archive: {
    icon: Archive,
    className: 'border-warn/40 bg-warn/15 text-warn',
    label: 'Archive',
  },
};

/** Where the data on screen came from. Shown everywhere data appears. */
export function ProvenanceBadge({
  source,
  className,
}: {
  source: Source | null | undefined;
  className?: string;
}) {
  if (!source) return null;
  const { icon: Icon, className: tone, label } = PROVENANCE[source];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
        tone,
        className,
      )}
    >
      <Icon size={11} aria-hidden="true" />
      {label}
    </span>
  );
}

export { PROVENANCE };
