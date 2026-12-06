import { z } from 'zod';
import { readFile, readdir, stat, statfs } from 'node:fs/promises';
import { release, uptime } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../database/drizzle.js';
import { domainActions } from '../database/schema.js';
import { vmState } from '../models/vm.js';
import { getBootState } from './recovery.js';
import {
  getStorageInfo,
  STORAGE,
  storageHasFiles,
  storageSetupFailed,
} from './storage.js';
import { isUpdateServerDecided } from './updateServer.js';

const execFileAsync = promisify(execFile);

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
  // Servers of [hyparvisor] the last check could not reach.
  unreachable: string[];
};

export function updateMessages(updates: UpdateSummary): Message[] {
  const unreachable: Message[] = updates.unreachable.length
    ? [
        {
          id: 'update-server-unreachable',
          kind: 'app-updates',
          severity: 'warning',
          title: 'Update server of Hyparvisor not reachable',
          text: `${updates.unreachable.join(', ')} cannot be reached. The system is updated without it; Hyparvisor stays at its version until the server is back.`,
          link: '/system/update',
          time: updates.checkedAt,
        },
      ]
    : [];
  if (updates.count === 0) return unreachable;
  const more = updates.count > updates.packages.length ? ', …' : '';
  return [
    ...unreachable,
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

// Until an administrator chose where new versions of Hyparvisor come from,
// or chose to keep it off.
export async function updateServerMessages(): Promise<Message[]> {
  if (await isUpdateServerDecided()) return [];
  return [
    {
      id: 'app-updates',
      kind: 'app-updates',
      severity: 'info',
      title: 'Hyparvisor is not updated',
      text: 'Choose whether the system update also installs new versions of Hyparvisor, for example from the GitHub releases.',
      link: '/system#update-server',
      time: null,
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

const LOADER_ENTRY_SELECTED =
  '/sys/firmware/efi/efivars/LoaderEntrySelected-4a67b082-0a4c-41cf-b6c7-440b29bb8c4f';

// Boot entry chosen by systemd-boot. The EFI variable starts with 4 bytes of
// attributes, followed by the id as UTF-16.
async function selectedLoaderEntry() {
  const data = await readFile(LOADER_ENTRY_SELECTED).catch(() => null);
  if (!data || data.length <= 4) return null;
  return data.subarray(4).toString('utf16le').replace(/\0+$/, '');
}

// The host was started from a boot snapshot or the fallback entry, usually
// because the normal system failed to boot.
export async function bootMessages(): Promise<Message[]> {
  const bootTime = Date.now() - uptime() * 1000;
  const { snapshot: id, snapshotTime: time } = await getBootState();
  if (id) {
    const from = time
      ? new Date(time).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })
      : id;
    return [
      {
        id: `boot-snapshot:${id}`,
        kind: 'boot-fallback',
        severity: 'warning',
        title: 'Running from a snapshot',
        text: `The host was started from the snapshot of ${from}, maybe because the main system did not boot. Updates are paused until the main system is repaired.`,
        link: '/system/recovery',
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

const UPDATE_SERVICE = 'hyparvisor-update.service';
const UPDATE_LOG = '/var/log/hyparvisor-update.log';

// The last run of the system update failed. systemd keeps the result until the
// service runs again or the host reboots.
export async function updateFailedMessages(): Promise<Message[]> {
  const { stdout } = await execFileAsync('systemctl', [
    'show',
    UPDATE_SERVICE,
    '--timestamp=unix',
    '--property=LoadState,Result,ExecMainStatus,ExecMainExitTimestamp',
  ]);
  const properties = Object.fromEntries(
    stdout
      .split('\n')
      .filter((x) => x.includes('='))
      .map((x) => [x.substring(0, x.indexOf('=')), x.substring(x.indexOf('=') + 1)])
  );
  if (properties.LoadState !== 'loaded' || properties.Result === 'success')
    return [];
  const exit = /^@(\d+)$/.exec(properties.ExecMainExitTimestamp ?? '');
  // ExecMainStatus belongs to "pacman -Syu" only, not to the steps around it.
  const reason =
    properties.Result !== 'exit-code'
      ? `result: ${properties.Result}`
      : properties.ExecMainStatus && properties.ExecMainStatus !== '0'
        ? `pacman exited with code ${properties.ExecMainStatus}`
        : 'a step before or after pacman failed';
  return [
    {
      id: 'update-failed',
      kind: 'update-failed',
      severity: 'error',
      title: 'System update failed',
      text: `The last system update did not complete (${reason}). See ${UPDATE_LOG} for details and run the update again.`,
      link: '/system/update',
      time: exit ? Number(exit[1]) * 1000 : null,
    },
  ];
}

// File systems to watch. Subvolumes of the same Btrfs report the same numbers
// and are combined. /boot is small and also holds the kernels of the boot
// snapshots.
const WATCHED_PATHS = [
  { path: '/', label: 'System' },
  { path: '/var/lib/libvirt/images', label: 'VM images' },
  { path: '/boot', label: 'Boot partition' },
];
const DISK_WARNING = 0.9;
const DISK_ERROR = 0.95;

function formatBytes(value: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit > 2 ? 1 : 0)} ${units[unit]}`;
}

// A watched file system is nearly full.
export async function diskMessages(): Promise<Message[]> {
  const systems = new Map<
    string,
    { labels: string[]; path: string; used: number; free: number }
  >();
  for (const { path, label } of WATCHED_PATHS) {
    const info = await statfs(path).catch(() => null);
    if (!info || info.blocks === 0) continue;
    const key = `${info.bsize}:${info.blocks}:${info.bfree}`;
    const existing = systems.get(key);
    if (existing) {
      existing.labels.push(label);
      continue;
    }
    systems.set(key, {
      labels: [label],
      path,
      used: (info.blocks - info.bfree) * info.bsize,
      free: info.bavail * info.bsize,
    });
  }
  const messages: Message[] = [];
  for (const { labels, path, used, free } of systems.values()) {
    // Same calculation as df.
    const usage = used / (used + free);
    if (usage < DISK_WARNING) continue;
    const name = labels.join(' and ');
    messages.push({
      id: `disk:${path}`,
      kind: 'disk',
      severity: usage >= DISK_ERROR ? 'error' : 'warning',
      title: `${name}: disk space low`,
      text: `${Math.floor(usage * 100)} % used, ${formatBytes(free)} free on ${path}.`,
      link: null,
      time: null,
    });
  }
  return messages;
}

// libvirt's virDomainState and the reasons that mean that a VM stopped
// without being asked to.
const DOMAIN_CRASHED = 6;
const UNEXPECTED_REASONS: Record<number, Record<number, string>> = {
  // Shut off: crashed, failed to start.
  5: { 3: 'The guest crashed and was shut off.', 6: 'The VM failed to start.' },
  // Paused: I/O error (e.g. a full disk), guest crashed.
  3: {
    5: 'The VM was paused because of an I/O error, maybe the disk is full.',
    10: 'The guest crashed and was paused.',
  },
};

// Time of the last state change, recorded by updateDomainActions.
function lastStateChange(name: string) {
  const row = db
    .select({ timestamp: domainActions.timestamp })
    .from(domainActions)
    .where(
      and(
        eq(domainActions.domain, name),
        inArray(domainActions.action, Object.values(vmState.Values))
      )
    )
    .orderBy(desc(domainActions.timestamp))
    .limit(1)
    .get();
  return row?.timestamp?.getTime() ?? null;
}

// VMs that crashed or stopped because of an error. The message disappears
// when the VM is started again.
export async function vmMessages(): Promise<Message[]> {
  const { stdout } = await execFileAsync('virsh', ['domstats', '--state']);
  const domains: { name: string; state: number; reason: number }[] = [];
  for (const line of stdout.split('\n')) {
    const domain = /^Domain: '(.*)'$/.exec(line);
    if (domain) domains.push({ name: domain[1], state: -1, reason: -1 });
    const value = /^\s*state\.(state|reason)=(\d+)$/.exec(line);
    if (value && domains.length) domains.at(-1)![value[1] as 'state'] = Number(value[2]);
  }
  const messages: Message[] = [];
  for (const { name, state, reason } of domains) {
    const text =
      state === DOMAIN_CRASHED
        ? 'The guest crashed.'
        : UNEXPECTED_REASONS[state]?.[reason];
    if (!text) continue;
    messages.push({
      id: `vm-crashed:${name}`,
      kind: 'vm-crashed',
      severity: 'error',
      title: `${name} stopped unexpectedly`,
      text,
      link: `/vm/show/${encodeURIComponent(name)}`,
      time: lastStateChange(name),
    });
  }
  return messages;
}

const severityOrder = { error: 0, warning: 1, info: 2 } as const;

// Collects the messages of all sources. A failing source is skipped, so that
// one broken check does not hide the other messages.
// The storage could not be prepared, or it stayed a plain folder in the boot
// snapshots because it already contained files.
export async function storageMessages(): Promise<Message[]> {
  if (await storageSetupFailed())
    return [
      {
        id: 'storage-failed',
        kind: 'storage',
        severity: 'error',
        title: 'Storage could not be prepared',
        text: `Preparing ${STORAGE} for disk images, ISOs and backups failed. See journalctl -u hyparvisor-storage on the host.`,
        link: '/storage',
        time: null,
      },
    ];
  const info = await getStorageInfo();
  if (info.inSnapshots && (await storageHasFiles()))
    return [
      {
        id: 'storage-in-snapshots',
        kind: 'storage',
        severity: 'warning',
        title: 'Storage is part of the boot snapshots',
        text: `${STORAGE} already contained files, so it was not turned into a subvolume of its own. Restoring a snapshot would roll back these files. Move them away and reboot to get a subvolume of its own.`,
        link: '/storage',
        time: null,
      },
    ];
  return [];
}

export async function collectMessages(
  sources: (() => Promise<Message[]> | Message[])[]
) {
  const results = await Promise.allSettled(sources.map((x) => x()));
  return results
    .flatMap((x) => (x.status === 'fulfilled' ? x.value : []))
    .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
}
