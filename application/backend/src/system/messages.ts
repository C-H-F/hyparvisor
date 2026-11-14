import { z } from 'zod';

// A message in the header of the web interface. Each source below checks the
// current state of the host, so a message disappears once its cause is gone.
export const message = z.object({
  // Stable per cause, e.g. "updates" or "vm-crashed:win-sandbox".
  id: z.string(),
  // Selects the icon in the frontend.
  kind: z.string(),
  severity: z.enum(['info', 'warning', 'error']),
  title: z.string(),
  text: z.string(),
  // Page of the web interface that helps with the message.
  link: z.string().nullable(),
  // When the cause occurred, in milliseconds, if known.
  time: z.number().nullable(),
});
export type Message = z.infer<typeof message>;

export type UpdateSummary = {
  count: number;
  packages: string[];
  checkedAt: number | null;
};

export function updateMessages(updates: UpdateSummary): Message[] {
  if (updates.count === 0) return [];
  const more = updates.count > updates.packages.length ? ', …' : '';
  return [
    {
      id: 'updates',
      kind: 'updates',
      severity: 'info',
      title:
        updates.count === 1
          ? '1 update available'
          : `${updates.count} updates available`,
      text: updates.packages.join(', ') + more,
      link: '/system/update',
      time: updates.checkedAt,
    },
  ];
}

const severityOrder = { error: 0, warning: 1, info: 2 } as const;

// Collects the messages of all sources. A failing source is skipped, so that
// one broken check does not hide the other messages.
export async function collectMessages(
  sources: (() => Promise<Message[]> | Message[])[]
) {
  const results = await Promise.allSettled(sources.map((x) => x()));
  return results
    .flatMap((x) => (x.status === 'fulfilled' ? x.value : []))
    .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
}
