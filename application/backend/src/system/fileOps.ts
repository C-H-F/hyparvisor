import { lstat, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Copying and moving files for the file browser.

// Whether target is folder itself or lies below it, after normalizing.
export function isInside(target: string, folder: string) {
  const relative = path.relative(path.resolve(folder), path.resolve(target));
  return (
    relative === '' ||
    (!relative.startsWith('..' + path.sep) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
}

async function exists(file: string) {
  return lstat(file).then(
    () => true,
    () => false
  );
}

// The checks before a copy or a move: the source exists, nothing is
// overwritten and no folder ends up inside itself.
async function checkTransfer(source: string, destination: string) {
  if (!(await exists(source))) throw new Error(`${source} does not exist.`);
  if (await exists(destination))
    throw new Error(`${path.basename(destination)} already exists there.`);
  if ((await stat(source)).isDirectory() && isInside(destination, source))
    throw new Error('A folder cannot be put into itself.');
}

// The message of a failed command, instead of the command line.
function commandError(exc: unknown, fallback: string) {
  const stderr = (exc as { stderr?: unknown })?.stderr;
  return new Error(
    typeof stderr === 'string' && stderr.trim() ? stderr.trim() : fallback
  );
}

// Copies a file or a folder with its permissions and times. On btrfs the
// copy shares the data with the original until one of them changes, so even
// a large disk image is copied at once.
export async function copyEntry(source: string, destination: string) {
  await checkTransfer(source, destination);
  try {
    await execFileAsync('cp', [
      '-a',
      '--reflink=auto',
      '--no-target-directory',
      '--',
      source,
      destination,
    ]);
  } catch (exc) {
    throw commandError(exc, `Could not copy ${path.basename(source)}.`);
  }
}

// Moves a file or a folder. Between file systems, e.g. from the storage to a
// mounted drive, rename does not work and mv copies and deletes instead.
export async function moveEntry(source: string, destination: string) {
  if (path.resolve(source) === path.resolve(destination)) return;
  await checkTransfer(source, destination);
  try {
    await rename(source, destination);
    return;
  } catch (exc) {
    if ((exc as NodeJS.ErrnoException)?.code !== 'EXDEV') throw exc;
  }
  try {
    await execFileAsync('mv', [
      '--no-clobber',
      '--no-target-directory',
      '--',
      source,
      destination,
    ]);
  } catch (exc) {
    throw commandError(exc, `Could not move ${path.basename(source)}.`);
  }
}
