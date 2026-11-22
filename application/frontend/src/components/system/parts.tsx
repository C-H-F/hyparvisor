import { cn } from '@/lib/shadcn-utils';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

// Small building blocks of the system page.

export type Tone = 'ok' | 'attention' | 'critical' | 'neutral';

const toneStyles: Record<Tone, string> = {
  ok: 'bg-cyan-50 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-300',
  attention:
    'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/15 dark:text-yellow-300',
  critical:
    'bg-fuchsia-100 text-fuchsia-900 dark:bg-fuchsia-500/15 dark:text-fuchsia-300',
  neutral: 'bg-secondary text-secondary-foreground',
};

// A short state like "Main system" or "12 available".
export function Pill({
  tone,
  dot,
  title,
  children,
}: {
  tone: Tone;
  dot?: boolean;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium',
        toneStyles[tone]
      )}
      title={title}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

// One sub page of the system: its state and the next step.
export function StatusCard({
  icon: Icon,
  title,
  state,
  highlight,
  children,
  actions,
}: {
  icon: LucideIcon;
  title: string;
  state?: ReactNode;
  // Something to do here.
  highlight?: boolean;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <article
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-card p-5',
        highlight && 'border-yellow-300 dark:border-yellow-500/40'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Icon className="h-4 w-4 text-muted-foreground" />
          {title}
        </h3>
        {state}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 text-sm">{children}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </article>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}
