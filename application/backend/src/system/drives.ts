import { z } from 'zod';
import { access, readFile, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  parseMountinfo,
  space,
  spaceOf,
  STORAGE,
  storageMountPoint,
} from './storage.js';
import { readVmDefinition } from '../models/vm.js';

const execFileAsync = promisify(execFile);

// Drives of the host, to mount them into the storage or to pass them
// through to a VM. Mounting is done by drives.sh as root.

const SCRIPT = '/usr/lib/hyparvisor/scripts/drives.sh';
const CONFIG = '/etc/hyparvisor/drives.conf';
export const DRIVES = `${STORAGE}/drives`;
const BY_ID = '/dev/disk/by-id';

export const volume = z.object({
  path: z.string(),
  size: z.number(),
  fileSystem: z.string().nullable(),
  label: z.string().nullable(),
  uuid: z.string().nullable(),
  // Where Hyparvisor mounted it, null if not.
  mountedAt: z.string().nullable(),
  // Size and free space while mounted.
  space: space.nullable(),
});
export type Volume = z.infer<typeof volume>;

export const drive = z.object({
  path: z.string(),
  model: z.string().nullable(),
  serial: z.string().nullable(),
  size: z.number(),
  transport: z.string().nullable(),
  removable: z.boolean(),
  // A stable path for passing the drive through to a VM, /dev/sdb may change.
  byId: z.string().nullable(),
  // Mounted outside of the storage or used as swap: Hyparvisor keeps out.
  system: z.boolean(),
  // The file systems on the drive, a single one if it has no partitions.
  volumes: volume.array(),
  // The VMs the drive is passed through to.
  usedBy: z.string().array(),
  // The storage of Hyparvisor is on this drive.
  holdsStorage: z.boolean(),
});
export type Drive = z.infer<typeof drive>;

type BlockDevice = {
  path: string;
  size: number;
  type: string;
  fstype: string | null;
  label: string | null;
  uuid: string | null;
  mountpoints: (string | null)[];
  model: string | null;
  serial: string | null;
  tran: string | null;
  rm: boolean;
  children?: BlockDevice[];
};

function* descendants(device: BlockDevice): Generator<BlockDevice> {
  yield device;
  for (const x of device.children ?? []) yield* descendants(x);
}

// "uuid name" lines of drives.sh.
export function parseDrivesConfig(text: string) {
  const names = new Map<string, string>();
  for (const line of text.split('\n')) {
    const [uuid, name] = line.trim().split(/\s+/);
    if (uuid && name) names.set(uuid, name);
  }
  return names;
}

// Prefers names like ata-... or nvme-... over wwn-... and eui identifiers,
// which say nothing to a user.
function preferredId(ids: string[]) {
  const rank = (x: string) =>
    /^(wwn-|nvme-eui\.|nvme-nvme\.)/.test(x) ? 1 : 0;
  return [...ids].sort((a, b) => rank(a) - rank(b) || a.length - b.length)[0];
}

export function drivesFrom(
  devices: BlockDevice[],
  names: Map<string, string>,
  byId: Map<string, string>,
  usedBy: Map<string, string[]>,
  // Mount point of the file system the storage is on, e.g. "/".
  storageMount: string | null = null
): Drive[] {
  // Partitions next to their disk would make a system disk look unused.
  if (devices.some((x) => x.type === 'part'))
    throw new Error('lsblk did not list the partitions below their disks.');
  return (
    devices
      // zram is compressed swap in memory, not a drive.
      .filter(
        (x) =>
          x.type === 'disk' && x.size > 0 && !x.path.startsWith('/dev/zram')
      )
      .map((disk) => {
        const all = [...descendants(disk)];
        const system = all.some((x) =>
          x.mountpoints.some(
            (m) => m !== null && m !== '' && !m.startsWith(DRIVES + '/')
          )
        );
        const volumes = all
          .filter((x) => x.fstype && x.fstype !== 'swap')
          .map((x) => {
            const name = x.uuid ? names.get(x.uuid) : undefined;
            const target = name ? `${DRIVES}/${name}` : null;
            return {
              path: x.path,
              size: x.size,
              fileSystem: x.fstype,
              label: x.label,
              uuid: x.uuid,
              mountedAt:
                target && x.mountpoints.includes(target) ? target : null,
              space: null,
            };
          });
        return {
          path: disk.path,
          model: disk.model?.trim() || null,
          serial: disk.serial,
          size: disk.size,
          transport: disk.tran,
          removable: disk.rm,
          byId: byId.get(disk.path) ?? null,
          system,
          volumes,
          // A partition passed through counts for its drive.
          usedBy: [...new Set(all.flatMap((x) => usedBy.get(x.path) ?? []))],
          holdsStorage:
            storageMount !== null &&
            all.some((x) => x.mountpoints.includes(storageMount)),
        };
      })
  );
}

async function readById() {
  const ids = new Map<string, string[]>();
  for (const name of await readdir(BY_ID).catch(() => [])) {
    if (/-part\d+$/.test(name)) continue;
    const target = await realpath(join(BY_ID, name)).catch(() => null);
    if (target) ids.set(target, [...(ids.get(target) ?? []), name]);
  }
  const result = new Map<string, string>();
  for (const [device, names] of ids)
    result.set(device, join(BY_ID, preferredId(names)));
  return result;
}

// The block devices passed through to VMs, by device path, with the VMs.
async function passedThrough() {
  const result = new Map<string, string[]>();
  const { stdout } = await execFileAsync('virsh', [
    'list',
    '--all',
    '--name',
  ]).catch(() => ({ stdout: '' }));
  for (const name of stdout
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)) {
    const xml = await execFileAsync('virsh', [
      'dumpxml',
      '--inactive',
      '--domain',
      name,
    ]).then(
      (x) => x.stdout,
      () => null
    );
    if (!xml) continue;
    for (const device of readVmDefinition(xml).devices) {
      if (device.deviceType !== 'disk' || device.source?.type !== 'block')
        continue;
      const path = await realpath(device.source.value).catch(() => null);
      if (path) result.set(path, [...(result.get(path) ?? []), name]);
    }
  }
  return result;
}

export async function listDrives(): Promise<Drive[]> {
  const { stdout } = await execFileAsync('lsblk', [
    '-J',
    '-b',
    // Without NAME, lsblk lists partitions next to their disk, not below.
    '--tree',
    '-o',
    'NAME,PATH,SIZE,TYPE,FSTYPE,LABEL,UUID,MOUNTPOINTS,MODEL,SERIAL,TRAN,RM',
  ]);
  const names = parseDrivesConfig(
    await readFile(CONFIG, 'utf8').catch(() => '')
  );
  const drives = drivesFrom(
    JSON.parse(stdout).blockdevices,
    names,
    await readById(),
    await passedThrough(),
    storageMountPoint(
      parseMountinfo(await readFile('/proc/self/mountinfo', 'utf8'))
    )
  );
  for (const drive of drives)
    for (const volume of drive.volumes)
      if (volume.mountedAt) volume.space = await spaceOf(volume.mountedAt);
  return drives;
}

// A name for the folder of a drive: its label, or the start of its UUID.
export function folderName(volume: Volume, taken: Set<string>) {
  const base =
    (volume.label ?? '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[^A-Za-z0-9]+/, '')
      .slice(0, 48) || `drive-${(volume.uuid ?? 'x').slice(0, 8)}`;
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
  return name;
}

export async function mountedNames() {
  return new Set(
    parseDrivesConfig(await readFile(CONFIG, 'utf8').catch(() => '')).values()
  );
}

async function runScript(args: string[]) {
  try {
    await execFileAsync('sudo', [SCRIPT, ...args]);
  } catch (exc) {
    const stderr = (exc as { stderr?: unknown })?.stderr;
    throw new Error(
      typeof stderr === 'string' && stderr.trim()
        ? stderr.trim().replace(/^drives: /, '')
        : `drives.sh ${args[0]} failed.`
    );
  }
}

// File systems drives.sh can create. ext4 and btrfs work on every
// installation, each of the others needs its own feature, see
// hyparvisor-feature-filesystems.
const formats = [
  {
    id: 'ext4',
    feature: null,
    name: 'ext4',
    tool: 'mkfs.ext4',
    maxLabel: 16,
    description: 'Linux. The usual choice for a drive only this host uses.',
  },
  {
    id: 'btrfs',
    feature: null,
    name: 'Btrfs',
    tool: 'mkfs.btrfs',
    maxLabel: 32,
    description: 'Linux, with checksums and snapshots.',
  },
  {
    id: 'xfs',
    feature: 'filesystem-xfsprogs',
    name: 'XFS',
    tool: 'mkfs.xfs',
    maxLabel: 12,
    description: 'Linux, fast with large files like disk images.',
  },
  {
    id: 'f2fs',
    feature: 'filesystem-f2fs-tools',
    name: 'F2FS',
    tool: 'mkfs.f2fs',
    maxLabel: 32,
    description: 'Linux, made for flash memory like SSDs and SD cards.',
  },
  {
    id: 'exfat',
    feature: 'filesystem-exfatprogs',
    name: 'exFAT',
    tool: 'mkfs.exfat',
    maxLabel: 15,
    description:
      'Windows, macOS and Linux, files of any size. Good for USB drives.',
  },
  {
    id: 'fat32',
    feature: 'filesystem-dosfstools',
    name: 'FAT32',
    tool: 'mkfs.fat',
    maxLabel: 11,
    description: 'Every system, but files of at most 4 GiB.',
  },
  {
    id: 'ntfs',
    feature: 'filesystem-ntfs-3g',
    name: 'NTFS',
    tool: 'mkfs.ntfs',
    maxLabel: 32,
    description: 'Windows, readable by most other systems.',
  },
] as const;

export const formatId = z.enum([
  'ext4',
  'btrfs',
  'xfs',
  'f2fs',
  'exfat',
  'fat32',
  'ntfs',
]);

export const format = z.object({
  id: formatId,
  name: z.string(),
  description: z.string(),
  maxLabel: z.number(),
  // Whether the tool is installed.
  available: z.boolean(),
  // The feature that installs the tool, without hyparvisor-feature-.
  feature: z.string().nullable(),
});

export async function listFormats() {
  return Promise.all(
    formats.map(async ({ tool, ...x }) => ({
      ...x,
      available: await access(`/usr/bin/${tool}`).then(
        () => true,
        () => false
      ),
    }))
  );
}

// Erases the drive, creates one file system on it and returns its UUID.
export async function formatDrive(
  path: string,
  id: z.infer<typeof formatId>,
  label: string
) {
  try {
    const { stdout } = await execFileAsync('sudo', [
      SCRIPT,
      'format',
      path,
      id,
      label,
    ]);
    const uuid = stdout.trim().split('\n').pop() ?? '';
    if (!uuid) throw new Error('The new file system has no UUID.');
    return uuid;
  } catch (exc) {
    const stderr = (exc as { stderr?: unknown })?.stderr;
    throw new Error(
      typeof stderr === 'string' && stderr.trim()
        ? stderr.trim().replace(/^drives: /, '')
        : (exc as Error).message
    );
  }
}

export function mountVolume(uuid: string, name: string) {
  return runScript(['mount', uuid, name]);
}

export function unmountVolume(uuid: string) {
  return runScript(['unmount', uuid]);
}
