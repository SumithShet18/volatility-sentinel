import type { ReactNode } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 p-8 text-xs font-mono text-slate-400">
      <Loader2 size={14} className="animate-spin" />
      {label}
    </div>
  );
}

export function ErrorNotice({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-xs text-rose-200">
      <AlertCircle size={15} className="mt-0.5 shrink-0 text-rose-400" />
      <div>
        <div className="font-semibold">Request failed</div>
        <div className="font-mono text-rose-300/90">{message}</div>
      </div>
    </div>
  );
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-8 text-center">
      <div className="text-sm font-semibold text-slate-300">{title}</div>
      <div className="mx-auto mt-1 max-w-xl text-xs leading-relaxed text-slate-500">{detail}</div>
    </div>
  );
}

export function Panel({
  title,
  subtitle,
  icon,
  actions,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-slate-800 bg-slate-900/70 shadow-xl ${className}`}
    >
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-5 py-3">
          <div className="flex items-center gap-2">
            {icon && <span className="text-cyan-400">{icon}</span>}
            <div>
              {title && (
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  {title}
                </h3>
              )}
              {subtitle && <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p>}
            </div>
          </div>
          {actions}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}
