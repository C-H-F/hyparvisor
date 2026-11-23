import { z } from 'zod';
import { readFile, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getBootState, logTime, snapshotTime } from './recovery.js';
import { parseMountinfo } from './storage.js';
import { isCommandAvailable } from '../utils.js';
import { pkgname } from '../common.js';

const execFileAsync = promisify(execFile);

// What the system page shows about the installation of the host.

// Kernels of the boot snapshots of boot-snapshot.sh, one folder per id.
const SNAPSHOT_DIR = '/boot/snapshots';
const PACMAN_LOG = '/var/log/pacman.log';

export const recoverySummary = z.object({
  // The snapshot the host runs from, null on the main system.
  snapshot: z.string().nullable(),
  snapshotTime: z.number().nullable(),
  // The boot snapshots kept, null if there are none because the root file
  // system is not btrfs.
  snapshots: z
    .object({ count: z.number(), latest: z.number().nullable() })
    .nullable(),
  // When pacman last started a full system upgrade, in milliseconds.
  lastUpgrade: z.number().nullable(),
});
export type RecoverySummary = z.infer<typeof recoverySummary>;

// The last "[PACMAN] starting full system upgrade" of a pacman.log.
export function lastSystemUpgrade(log: string) {
  const line = /^\[([^\]]+)\] \[PACMAN\] starting full system upgrade\s*$/;
  let last: number | null = null;
  for (const entry of log.split('\n')) {
    const match = line.exec(entry);
    if (!match) continue;
    const time = logTime(match[1]);
    if (!isNaN(time)) last = time;
  }
  return last;
}

// Snapshot ids of boot-snapshot.sh, newest first.
export function snapshotIds(names: string[]) {
  return names
    .filter((x) => snapshotTime(x) !== null)
    .sort()
    .reverse();
}

export async function getRecoverySummary(): Promise<RecoverySummary> {
  const state = await getBootState();
  const root = parseMountinfo(
    await readFile('/proc/self/mountinfo', 'utf8')
  ).get('/');
  let snapshots: RecoverySummary['snapshots'] = null;
  if (root?.fileSystem === 'btrfs') {
    const ids = snapshotIds(await readdir(SNAPSHOT_DIR).catch(() => []));
    snapshots = {
      count: ids.length,
      latest: ids.length ? snapshotTime(ids[0]) : null,
    };
  }
  const log = await readFile(PACMAN_LOG, 'utf8').catch(() => '');
  return { ...state, snapshots, lastUpgrade: lastSystemUpgrade(log) };
}

export const program = z.object({
  command: z.string(),
  available: z.boolean(),
  // The feature that installs it, as on the features page.
  feature: z.string(),
  // What does not work without it.
  without: z.string(),
});

export const osRelease = z.object({
  // "arch", "debian", … as in /etc/os-release.
  id: z.string(),
  name: z.string(),
});
export type OsRelease = z.infer<typeof osRelease>;

// ID and PRETTY_NAME (else NAME) of /etc/os-release.
export function parseOsRelease(text: string): OsRelease {
  const values = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match) values.set(match[1], match[2].replace(/^(["'])(.*)\1$/, '$2'));
  }
  return {
    id: values.get('ID') || 'linux',
    name: values.get('PRETTY_NAME') || values.get('NAME') || 'Linux',
  };
}

export const hostAbout = z.object({
  // Version of the Hyparvisor package, null if it is not installed as one.
  version: z.string().nullable(),
  kernel: z.string(),
  os: osRelease,
  // In milliseconds.
  bootTime: z.number(),
  cpuModel: z.string(),
  cpuCount: z.number(),
  totalMemory: z.number(),
  // Hardware virtualization; without it VMs are emulated by QEMU.
  kvm: z.boolean(),
  programs: program.array(),
});
export type HostAbout = z.infer<typeof hostAbout>;

const PROGRAMS = [
  {
    command: 'virsh',
    feature: 'libvirt',
    without: 'VMs cannot be managed.',
  },
  {
    command: 'qemu-img',
    feature: 'qemu-base',
    without: 'New disk images cannot be created.',
  },
  {
    command: 'ovs-vsctl',
    feature: 'openvswitch',
    without: 'Virtual switches are not available.',
  },
  {
    command: 'curl',
    feature: 'curl',
    without: 'Downloads into the storage are off.',
  },
  {
    command: 'osinfo-query',
    feature: 'osinfo-query',
    without: 'New VMs get no operating system presets.',
  },
];

// "hyparvisor 0.1.r42.g1234567-1" of pacman -Q.
export function packageVersion(output: string): string | null {
  return output.trim().split(/\s+/)[1] ?? null;
}

export async function getHostAbout(): Promise<HostAbout> {
  const version = await execFileAsync('pacman', ['-Q', pkgname]).then(
    (x) => packageVersion(x.stdout),
    () => null
  );
  const kvm = await stat('/dev/kvm').then(
    (x) => x.isCharacterDevice(),
    () => false
  );
  const cpus = os.cpus();
  return {
    version,
    kernel: os.release(),
    os: parseOsRelease(
      await readFile('/etc/os-release', 'utf8').catch(() =>
        readFile('/usr/lib/os-release', 'utf8').catch(() => '')
      )
    ),
    bootTime: Date.now() - os.uptime() * 1000,
    cpuModel: cpus[0]?.model.trim() ?? 'Unknown',
    cpuCount: cpus.length,
    totalMemory: os.totalmem(),
    kvm,
    programs: await Promise.all(
      PROGRAMS.map(async (x) => ({
        ...x,
        available: await isCommandAvailable(x.command),
      }))
    ),
  };
}
