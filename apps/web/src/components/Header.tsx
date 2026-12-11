import { useState, type FormEvent } from 'react';
import { NavLink } from 'react-router';
import {
  Activity,
  BookOpen,
  Bot,
  ExternalLink,
  FlaskConical,
  GitBranch,
  KeyRound,
  Menu,
  Monitor,
  Moon,
  Radio,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { useHealthQuery, usePipelineQuery, useConfigQuery } from '../lib/queries';
import { useOperator } from '../lib/operator';
import { useTheme } from '../lib/theme';
import { AiModeBadge } from './ModeBadges';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet';
import { cn } from './ui/utils';

interface NavItem {
  to: string;
  label: string;
  icon: typeof Activity;
  end?: boolean;
}

const NAV: NavItem[] = [
  { to: '/', label: 'Overview', icon: Activity, end: true },
  { to: '/investigations', label: 'Investigations', icon: Bot },
  { to: '/market', label: 'Live Market', icon: Radio },
  { to: '/replay', label: 'Replay Lab', icon: FlaskConical },
  { to: '/evidence', label: 'Evidence', icon: Search },
  { to: '/how-it-works', label: 'How it works', icon: BookOpen },
];

function DataModeChip({ replay }: { replay: boolean | null | undefined }) {
  if (replay === null || replay === undefined) return null;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide',
        replay ? 'border-info/40 bg-info/15 text-info' : 'border-ok/40 bg-ok/15 text-ok',
      )}
    >
      {replay ? 'Replay' : 'Live'}
    </span>
  );
}

function StatusPill({
  state,
  onOpen,
}: {
  state: 'ok' | 'degraded' | 'offline' | 'checking';
  onOpen: () => void;
}) {
  const styles = {
    ok: 'border-ok/40 bg-ok/15 text-ok',
    degraded: 'border-warn/40 bg-warn/15 text-warn',
    offline: 'border-danger/40 bg-danger/15 text-danger',
    checking: 'border-line bg-panel-muted text-muted',
  } as const;
  const labels = {
    ok: 'All systems working',
    degraded: 'Some parts are degraded',
    offline: 'API unreachable',
    checking: 'Checking systems…',
  } as const;

  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold',
        styles[state],
      )}
      aria-label={`${labels[state]}. Open the system status list.`}
    >
      <Activity size={12} aria-hidden="true" />
      <span className="hidden sm:inline">{labels[state]}</span>
    </button>
  );
}

function ThemeToggle() {
  const { preference, resolved, setPreference } = useTheme();
  const [open, setOpen] = useState(false);
  const options = [
    { value: 'system' as const, label: 'Follow the system', icon: Monitor },
    { value: 'light' as const, label: 'Light', icon: Sun },
    { value: 'dark' as const, label: 'Dark', icon: Moon },
  ];
  const Icon = resolved === 'dark' ? Moon : Sun;

  const choose = (value: 'system' | 'light' | 'dark') => {
    setPreference(value);
    // A menu that stays open after a pick hides the page the visitor just themed.
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="rounded-lg border border-line bg-panel p-1.5 text-muted hover:text-brand"
          aria-label={`Theme: ${preference}. Change the theme.`}
        >
          <Icon size={15} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-48">
        <div className="text-xs font-semibold text-muted">Theme</div>
        <ul className="mt-1 space-y-0.5">
          {options.map(({ value, label, icon: OptionIcon }) => (
            <li key={value}>
              <button
                type="button"
                onClick={() => choose(value)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-panel-muted',
                  preference === value && 'bg-panel-muted font-semibold text-brand',
                )}
              >
                <OptionIcon size={14} aria-hidden="true" />
                {label}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function OperatorDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { isOperator, setToken } = useOperator();
  const [value, setValue] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setToken(value);
    setValue('');
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Operator mode</DialogTitle>
          <DialogDescription>
            Operator mode shows the approval and re-run controls. The token is kept in this browser
            tab only: it is never written to storage and never appears in a link.
          </DialogDescription>
        </DialogHeader>
        {isOperator ? (
          <div className="space-y-3">
            <p className="text-sm text-muted">Operator mode is on for this tab.</p>
            <Button variant="secondary" onClick={() => setToken(null)}>
              Turn operator mode off
            </Button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <label className="block text-sm font-medium text-fg" htmlFor="operator-token">
              Admin token
            </label>
            <input
              id="operator-token"
              type="password"
              autoComplete="off"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-fg"
              placeholder="ADMIN_API_TOKEN"
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Turn on operator mode
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SystemStatusSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const pipeline = usePipelineQuery();
  const health = useHealthQuery();

  const services = pipeline.data?.services ?? [];
  const groups = pipeline.data?.groups ?? [];
  const freshness = pipeline.data?.freshness ?? [];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>System status</SheetTitle>
          <SheetDescription>
            Every number here is measured by the API. Nothing on this list is simulated.
          </SheetDescription>
        </SheetHeader>

        <h3 className="mb-2 text-sm font-semibold text-fg">Services</h3>
        <ul className="space-y-1">
          {services.length === 0 && (
            <li className="text-sm text-muted">No service readings yet.</li>
          )}
          {services.map((service) => (
            <li key={service.name} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-fg">{service.name}</span>
              <span
                className={cn(
                  'inline-flex items-center gap-1 text-xs font-semibold',
                  service.status === 'ok' ? 'text-ok' : 'text-danger',
                )}
              >
                <span aria-hidden="true">{service.status === 'ok' ? '✓' : '✕'}</span>
                {service.status === 'ok' ? 'Working' : 'Not reachable'}
                {service.latencyMs !== null && (
                  <span className="font-mono text-muted">{service.latencyMs} ms</span>
                )}
              </span>
            </li>
          ))}
        </ul>

        <h3 className="mb-2 mt-5 text-sm font-semibold text-fg">Data freshness</h3>
        <ul className="space-y-1">
          {freshness.length === 0 && (
            <li className="text-sm text-muted">No freshness readings yet.</li>
          )}
          {freshness.map((row) => (
            <li key={row.symbol} className="flex items-center justify-between gap-2 text-sm">
              <span className="font-mono text-fg">{row.symbol}</span>
              <span className="text-xs text-muted">
                last row {row.latestVolatility ?? 'not available'}
              </span>
            </li>
          ))}
        </ul>

        <h3 className="mb-2 mt-5 text-sm font-semibold text-fg">Message consumers</h3>
        <ul className="space-y-1">
          {groups.map((group) => (
            <li key={group.groupId} className="flex items-center justify-between gap-2 text-sm">
              <span className="font-mono text-fg">{group.groupId}</span>
              <span className="text-xs text-muted">
                {group.state} · lag {group.totalLag ?? 'not available'}
              </span>
            </li>
          ))}
        </ul>

        <h3 className="mb-2 mt-5 text-sm font-semibold text-fg">Storage and broker</h3>
        <ul className="space-y-1 text-sm text-muted">
          <li>
            Database: {pipeline.data?.database.status ?? health.data?.database ?? 'not available'}
          </li>
          <li>
            Message broker: {pipeline.data?.broker.status ?? health.data?.kafka ?? 'not available'}
          </li>
        </ul>
      </SheetContent>
    </Sheet>
  );
}

export function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [operatorOpen, setOperatorOpen] = useState(false);
  const health = useHealthQuery();
  const config = useConfigQuery();

  const status: 'ok' | 'degraded' | 'offline' | 'checking' = health.isError
    ? 'offline'
    : health.isPending
      ? 'checking'
      : health.data?.status === 'ok'
        ? 'ok'
        : 'degraded';

  const features = config.data?.features;
  const visibleNav = NAV.filter((item) => {
    if (item.to === '/replay') return features?.replay === true;
    if (item.to === '/evidence') return features?.evaluation === true;
    return true;
  });

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-panel/90 backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-3 sm:px-6">
        <div className="flex h-16 items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-brand/40 bg-brand-soft">
              <Activity size={19} className="text-brand" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold tracking-tight text-fg">
                  Volatility Sentinel
                </span>
                <DataModeChip replay={health.data?.replay} />
              </div>
              <div className="hidden text-[11px] text-muted sm:block">
                AI agents investigate unusual price swings
              </div>
            </div>
          </div>

          <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
            {visibleNav.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                    isActive
                      ? 'bg-brand-soft text-brand'
                      : 'text-muted hover:bg-panel-muted hover:text-fg',
                  )
                }
              >
                <Icon size={14} aria-hidden="true" />
                {label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <AiModeBadge config={config.data} className="hidden md:inline-flex" />
            <StatusPill state={status} onOpen={() => setStatusOpen(true)} />
            <ThemeToggle />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setOperatorOpen(true)}
              className="hidden sm:inline-flex"
            >
              <KeyRound size={13} aria-hidden="true" />
              Operator
            </Button>
            <a
              href={config.data?.app.repositoryUrl ?? '#'}
              target="_blank"
              rel="noreferrer"
              className="hidden rounded-lg border border-line bg-panel p-1.5 text-muted hover:text-brand sm:block"
              aria-label="Open the project on GitHub"
            >
              <GitBranch size={15} aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => setMenuOpen((value) => !value)}
              className="rounded-lg border border-line bg-panel p-1.5 text-muted lg:hidden"
              aria-label={menuOpen ? 'Close the menu' : 'Open the menu'}
              aria-expanded={menuOpen}
            >
              {menuOpen ? (
                <X size={18} aria-hidden="true" />
              ) : (
                <Menu size={18} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>

      {menuOpen && (
        <nav aria-label="Main" className="border-t border-line bg-panel px-3 py-3 lg:hidden">
          <ul className="space-y-1">
            {visibleNav.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  onClick={() => setMenuOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium',
                      isActive ? 'bg-brand-soft text-brand' : 'text-fg hover:bg-panel-muted',
                    )
                  }
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </NavLink>
              </li>
            ))}
            <li>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setOperatorOpen(true);
                }}
                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium text-fg hover:bg-panel-muted"
              >
                <KeyRound size={16} aria-hidden="true" />
                Operator
              </button>
            </li>
            <li>
              <a
                href={config.data?.app.repositoryUrl ?? '#'}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-fg hover:bg-panel-muted"
              >
                <ExternalLink size={16} aria-hidden="true" />
                Project on GitHub
              </a>
            </li>
          </ul>
        </nav>
      )}

      <SystemStatusSheet open={statusOpen} onOpenChange={setStatusOpen} />
      <OperatorDialog open={operatorOpen} onOpenChange={setOperatorOpen} />
    </header>
  );
}
