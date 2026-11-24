import { z } from 'zod';
import { readFile, readdir, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// The place for disk images, ISOs and backups, prepared on every boot by
// hyparvisor-storage.service.
export const STORAGE = '/var/lib/hyparvisor/storage';
const FOLDERS = ['disks', 'iso', 'backups'];
const SERVICE = 'hyparvisor-storage.service';

export const space = z.object({
  // Bytes.
  total: z.number(),
  // Bytes available to Hyparvisor, without the reserve for root.
  free: z.number(),
});
export type Space = z.infer<typeof space>;

export async function spaceOf(path: string): Promise<Space | null> {
  const info = await statfs(path).catch(() => null);
  if (!info) return null;
  return { total: info.blocks * info.bsize, free: info.bavail * info.bsize };
}

export const storageInfo = z.object({
  path: z.string(),
  space: space.nullable(),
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
    const unescapeOctal = (x: string) =>
      x.replace(/\\([0-7]{3})/g, (_, octal) =>
        String.fromCharCode(parseInt(octal, 8))
      );
    const mount = {
      root: unescapeOctal(fields[3]),
      mountPoint: unescapeOctal(fields[4]),
      fileSystem: other.split(' ')[0],
    };
    mounts.set(mount.mountPoint, mount);
  }
  return mounts;
}

// The mount point the storage is on: its own mount, or the closest one above.
export function storageMountPoint(mounts: Map<string, Mount>) {
  let path = STORAGE;
  while (!mounts.has(path)) {
    if (path === '/') return null;
    path = path.replace(/\/[^/]*$/, '') || '/';
  }
  return path;
}

export function storageInfoFrom(mounts: Map<string, Mount>): StorageInfo {
  const own = mounts.get(STORAGE);
  if (own)
    return {
      path: STORAGE,
      space: null,
      subvolume:
        own.fileSystem === 'btrfs' ? own.root.replace(/^\//, '') : null,
      fileSystem: own.fileSystem,
      inSnapshots: false,
    };
  const root = mounts.get('/');
  return {
    path: STORAGE,
    space: null,
    subvolume: null,
    fileSystem: root?.fileSystem ?? null,
    inSnapshots: root?.fileSystem === 'btrfs',
  };
}

export async function getStorageInfo(): Promise<StorageInfo> {
  const info = storageInfoFrom(
    parseMountinfo(await readFile('/proc/self/mountinfo', 'utf8'))
  );
  return { ...info, space: await spaceOf(STORAGE) };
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
