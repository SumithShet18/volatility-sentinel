import type { ReactNode } from 'react';
import { HelpCircle } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';

/**
 * The "What is this?" affordance. Every metric in the product links to one
 * short sentence, so a newcomer never has to guess what a number means.
 */
export function WhatIsThis({
  children,
  triggerLabel = 'What is this?',
}: {
  children: ReactNode;
  triggerLabel?: string;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-full border border-line bg-panel-muted p-0.5 text-muted transition-colors hover:text-brand"
          aria-label={triggerLabel}
        >
          <HelpCircle size={13} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent>
        <div className="text-sm leading-relaxed text-fg">{children}</div>
      </PopoverContent>
    </Popover>
  );
}
