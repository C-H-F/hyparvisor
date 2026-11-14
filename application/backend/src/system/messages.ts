import { z } from 'zod';
import { readdir, stat } from 'node:fs/promises';
import { release } from 'node:os';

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

// Arch removes the modules of the previous kernel when it is updated, so a
// missing module directory of the running kernel means a reboot is due.
export async function rebootMessages(): Promise<Message[]> {
  const modules = '/usr/lib/modules';
  const running = release();
  if (await stat(`${modules}/${running}`).then(() => true, () => false))
    return [];
  const installed = await readdir(modules);
  const times = await Promise.all(
    installed.map((x) => stat(`${modules}/${x}`).then((s) => s.mtimeMs, () => 0))
  );
  const newest = Math.max(0, ...times);
  return [
    {
      id: 'reboot',
      kind: 'reboot',
      severity: 'warning',
      title: 'Reboot required',
      text: `The kernel was updated, but ${running} is still running. Reboot the host to use the new kernel and its modules.`,
      link: null,
      time: newest || null,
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
