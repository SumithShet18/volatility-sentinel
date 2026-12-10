import type { SelectHTMLAttributes } from 'react';
import { cn } from './utils';

/**
 * A native select, styled to match the design tokens. A native control keeps
 * the keyboard and screen-reader behaviour of the platform and needs no extra
 * dependency.
 */
export function SelectField({
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn('h-10 rounded-lg border border-line bg-panel px-3 text-sm text-fg', className)}
      {...props}
    >
      {children}
    </select>
  );
}
