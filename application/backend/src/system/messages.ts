import { z } from 'zod';
import { readFile, readdir, stat } from 'node:fs/promises';
import { release, uptime } from 'node:os';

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

const SNAPSHOT_SUBVOLUMES = '@snapshots';
const LOADER_ENTRY_SELECTED =
  '/sys/firmware/efi/efivars/LoaderEntrySelected-4a67b082-0a4c-41cf-b6c7-440b29bb8c4f';

// Subvolume mounted at /, e.g. "@" or "@snapshots/20261104-120000".
async function rootSubvolume() {
  const mountinfo = await readFile('/proc/self/mountinfo', 'utf8');
  for (const line of mountinfo.split('\n')) {
    const fields = line.split(' ');
    if (fields[4] === '/') return fields[3].replace(/^\//, '');
  }
  return null;
}

// Boot entry chosen by systemd-boot. The EFI variable starts with 4 bytes of
// attributes, followed by the id as UTF-16.
async function selectedLoaderEntry() {
  const data = await readFile(LOADER_ENTRY_SELECTED).catch(() => null);
  if (!data || data.length <= 4) return null;
  return data.subarray(4).toString('utf16le').replace(/\0+$/, '');
}

// "20261104-120000" (id of boot-snapshot.sh) as a local time.
function snapshotTime(id: string) {
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(id);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

// The host was started from a boot snapshot or the fallback entry, usually
// because the normal system failed to boot.
export async function bootMessages(): Promise<Message[]> {
  const bootTime = Date.now() - uptime() * 1000;
  const subvolume = await rootSubvolume();
  if (subvolume?.startsWith(SNAPSHOT_SUBVOLUMES + '/')) {
    const id = subvolume.substring(SNAPSHOT_SUBVOLUMES.length + 1);
    const time = snapshotTime(id);
    const from = time
      ? new Date(time).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })
      : id;
    return [
      {
        id: `boot-snapshot:${id}`,
        kind: 'boot-fallback',
        severity: 'warning',
        title: 'Running from a snapshot',
        text: `The host was started from the snapshot of ${from}, maybe because the normal system did not boot. Changes are stored in the snapshot, not in the normal system.`,
        link: null,
        time: bootTime,
      },
    ];
  }
  // systemd-boot names the entry, syslinux passes the initramfs it loaded.
  const entry = await selectedLoaderEntry();
  const cmdline = await readFile('/proc/cmdline', 'utf8').catch(() => '');
  if (entry?.includes('fallback') || /\binitrd=\S*fallback/.test(cmdline))
    return [
      {
        id: 'boot-fallback',
        kind: 'boot-fallback',
        severity: 'warning',
        title: 'Started with the fallback entry',
        text: 'The host was started with the fallback initramfs, maybe because the normal entry failed to boot. Check the last update before rebooting.',
        link: null,
        time: bootTime,
      },
    ];
  return [];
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
