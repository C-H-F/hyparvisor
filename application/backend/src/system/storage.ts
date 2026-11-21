import { z } from 'zod';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// The place for disk images, ISOs and backups, prepared on every boot by
// hyparvisor-storage.service.
export const STORAGE = '/var/lib/hyparvisor/storage';
const FOLDERS = ['disks', 'iso', 'backups'];
const SERVICE = 'hyparvisor-storage.service';

export const storageInfo = z.object({
  path: z.string(),
  // The btrfs subvolume mounted at the storage, e.g. "@hyparvisor-storage",
  // or null for a plain folder.
  subvolume: z.string().nullable(),
  // The file system the storage is on.
  fileSystem: z.string().nullable(),
  // A plain folder on a btrfs root is part of the boot snapshots: restoring
  // a snapshot would roll back the files in it.
  inSnapshots: z.boolean(),
});
export type StorageInfo = z.infer<typeof storageInfo>;

type Mount = { root: string; mountPoint: string; fileSystem: string };

// "36 35 98:0 /@ / rw,noatime shared:1 - btrfs /dev/sda2 rw,..." from
// /proc/self/mountinfo. Later mounts hide earlier ones at the same place.
export function parseMountinfo(mountinfo: string) {
  const mounts = new Map<string, Mount>();
  for (const line of mountinfo.split('\n')) {
    const [own, other] = line.split(' - ');
    if (!other) continue;
    const fields = own.split(' ');
    const unescape = (x: string) =>
      x.replace(/\\([0-7]{3})/g, (_, octal) =>
        String.fromCharCode(parseInt(octal, 8))
      );
    const mount = {
      root: unescape(fields[3]),
      mountPoint: unescape(fields[4]),
      fileSystem: other.split(' ')[0],
    };
    mounts.set(mount.mountPoint, mount);
  }
  return mounts;
}

export function storageInfoFrom(mounts: Map<string, Mount>): StorageInfo {
  const own = mounts.get(STORAGE);
  if (own)
    return {
      path: STORAGE,
      subvolume:
        own.fileSystem === 'btrfs' ? own.root.replace(/^\//, '') : null,
      fileSystem: own.fileSystem,
      inSnapshots: false,
    };
  const root = mounts.get('/');
  return {
    path: STORAGE,
    subvolume: null,
    fileSystem: root?.fileSystem ?? null,
    inSnapshots: root?.fileSystem === 'btrfs',
  };
}

export async function getStorageInfo() {
  return storageInfoFrom(
    parseMountinfo(await readFile('/proc/self/mountinfo', 'utf8'))
  );
}

export async function storageSetupFailed() {
  return execFileAsync('systemctl', ['is-failed', '--quiet', SERVICE]).then(
    () => true,
    () => false
  );
}

// Whether the storage contains something besides its empty folders.
export async function storageHasFiles() {
  const top = await readdir(STORAGE).catch(() => []);
  if (top.some((x) => !FOLDERS.includes(x))) return true;
  for (const folder of FOLDERS) {
    const entries = await readdir(join(STORAGE, folder)).catch(() => []);
    if (entries.length > 0) return true;
  }
  return false;
}
