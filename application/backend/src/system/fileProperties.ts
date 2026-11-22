import { z } from 'zod';
import { lstat, readFile, readlink, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// The properties of a file or folder for the file browser.

export const imageInfo = z.object({
  format: z.string(),
  // Size the VM sees, in bytes.
  virtualSize: z.number(),
  // Bytes the image takes on the disk.
  actualSize: z.number().nullable(),
  backingFile: z.string().nullable(),
});
export type ImageInfo = z.infer<typeof imageInfo>;

export const fileProperties = z.object({
  path: z.string(),
  type: z.enum(['dir', 'file', 'symlink', 'other']),
  // Where a symbolic link points to.
  target: z.string().nullable(),
  // Bytes; for a folder the size of everything in it.
  size: z.number(),
  // Bytes taken on the disk, less than size for sparse files.
  allocated: z.number(),
  // For a folder: the files and folders in it, all levels.
  contains: z
    .object({ files: z.number(), folders: z.number(), incomplete: z.boolean() })
    .nullable(),
  owner: z.string(),
  group: z.string(),
  // "rwxr-xr-x"
  mode: z.string(),
  modified: z.number(),
  changed: z.number(),
  accessed: z.number(),
  created: z.number().nullable(),
  // For disk images and ISOs, as qemu-img reads them.
  image: imageInfo.nullable(),
});
export type FileProperties = z.infer<typeof fileProperties>;

// "rwxr-x---" of the permission bits, with setuid, setgid and sticky.
export function modeString(mode: number) {
  const bits = 'rwxrwxrwx'
    .split('')
    .map((x, i) => (mode & (1 << (8 - i)) ? x : '-'));
  const special = (index: number, flag: number, letter: string) => {
    if (mode & flag)
      bits[index] = bits[index] === 'x' ? letter : letter.toUpperCase();
  };
  special(2, 0o4000, 's');
  special(5, 0o2000, 's');
  special(8, 0o1000, 't');
  return bits.join('');
}

// Names of users or groups by id, from /etc/passwd or /etc/group.
export function namesById(text: string) {
  const names = new Map<number, string>();
  for (const line of text.split('\n')) {
    const fields = line.split(':');
    if (fields.length >= 3 && fields[2] !== '')
      names.set(+fields[2], fields[0]);
  }
  return names;
}

// The JSON of "qemu-img info --output=json".
export function parseImageInfo(json: string): ImageInfo | null {
  const info = JSON.parse(json);
  if (typeof info?.format !== 'string') return null;
  return {
    format: info.format,
    virtualSize: Number(info['virtual-size'] ?? 0),
    actualSize:
      info['actual-size'] === undefined ? null : Number(info['actual-size']),
    backingFile:
      info['full-backing-filename'] ?? info['backing-filename'] ?? null,
  };
}

const IMAGE_EXTENSIONS = /\.(qcow2|img|raw|iso|vmdk|vdi|vhdx?)$/i;

async function readImageInfo(file: string) {
  // -U: also while a running VM holds the image.
  return execFileAsync('qemu-img', ['info', '-U', '--output=json', '--', file])
    .then((x) => parseImageInfo(x.stdout))
    .catch(() => null);
}

// The output of a command that may fail for some entries only, like du on
// a folder with an unreadable subfolder: what it printed, and whether it
// failed.
async function partial(command: string, args: string[]) {
  try {
    const { stdout } = await execFileAsync(command, args, {
      maxBuffer: 256 * 1024 * 1024,
    });
    return { stdout, failed: false };
  } catch (exc) {
    const stdout = (exc as { stdout?: unknown })?.stdout;
    if (typeof stdout !== 'string' || stdout === '') throw exc;
    return { stdout, failed: true };
  }
}

// Sizes in bytes of "1234\t/path" of du, and the entries below the folder.
async function folderSize(folder: string) {
  const [apparent, allocated, count] = await Promise.all([
    partial('du', ['-s', '--bytes', '--', folder]),
    partial('du', ['-s', '--block-size=1', '--', folder]),
    partial('find', [folder, '-mindepth', '1', '-printf', '%y\n']),
  ]);
  const types = count.stdout.split('\n');
  return {
    size: parseInt(apparent.stdout),
    allocated: parseInt(allocated.stdout),
    contains: {
      folders: types.filter((x) => x === 'd').length,
      files: types.filter((x) => x !== 'd' && x !== '').length,
      // Some subfolders could not be read, the numbers are a lower bound.
      incomplete: apparent.failed || count.failed,
    },
  };
}

export async function getProperties(file: string): Promise<FileProperties> {
  const link = await lstat(file);
  const stats = link.isSymbolicLink()
    ? await stat(file).catch(() => link)
    : link;
  const [users, groups] = await Promise.all([
    readFile('/etc/passwd', 'utf8').then(namesById, () => new Map()),
    readFile('/etc/group', 'utf8').then(namesById, () => new Map()),
  ]);
  const type = link.isSymbolicLink()
    ? 'symlink'
    : stats.isDirectory()
    ? 'dir'
    : stats.isFile()
    ? 'file'
    : 'other';
  const folder = stats.isDirectory()
    ? await folderSize(file).catch(() => null)
    : null;
  return {
    path: file,
    type,
    target: link.isSymbolicLink() ? await readlink(file) : null,
    size: folder?.size ?? stats.size,
    allocated: folder?.allocated ?? stats.blocks * 512,
    contains: folder?.contains ?? null,
    owner: users.get(stats.uid) ?? String(stats.uid),
    group: groups.get(stats.gid) ?? String(stats.gid),
    mode: modeString(stats.mode),
    modified: stats.mtimeMs,
    changed: stats.ctimeMs,
    accessed: stats.atimeMs,
    created: stats.birthtimeMs > 0 ? stats.birthtimeMs : null,
    image:
      stats.isFile() && IMAGE_EXTENSIONS.test(file)
        ? await readImageInfo(file)
        : null,
  };
}
