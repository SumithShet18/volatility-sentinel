import type { ReactNode } from 'react';
import { WhatIsThis } from './WhatIsThis';
import { cn } from './ui/utils';

/**
 * One measured number, with a plain label, its unit and a "What is this?"
 * explanation. Numbers always carry their unit.
 */
export function MetricTile({
  label,
  value,
  unit,
  help,
  className,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  help: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('surface-flat p-3', className)}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-muted">{label}</span>
        <WhatIsThis>{help}</WhatIsThis>
      </div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span className="text-xl font-semibold text-fg">{value}</span>
        {unit && <span className="text-xs text-muted">{unit}</span>}
      </div>
    </div>
  );
}
