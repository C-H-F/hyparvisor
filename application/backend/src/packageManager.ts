import fs from 'node:fs/promises';
import { escapeRegexString } from './utils.js';

const PACMAN_LOCK_FILE = '/var/lib/pacman/db.lck';
async function isLocked() {
  return await fs.exists(PACMAN_LOCK_FILE);
}

type Options = {
  cwd?: string;
};
async function runPacmanWithRetry(
  args: string[],
  options: Options = {},
  onData?: (text: string) => void
) {
  const MAX_RETRIES = 100;
  const CHECK_INTERVAL_MS = 2000;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt) {
    if (await isLocked()) {
      Bun.sleep(CHECK_INTERVAL_MS);
      continue;
    }
    const proc = Bun.spawn(['sudo', 'pacman', '--noconfirm', ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
      cwd: options?.cwd,
    });

    let fullStdErr = '';
    const decoder = new TextDecoder();
    const readStream = async (stream: ReadableStream, isStderr = false) => {
      const reader = stream.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value);
        if (isStderr) fullStdErr += chunk;
        onData?.(chunk);
      }
    };

    await Promise.all([
      readStream(proc.stdout, false),
      readStream(proc.stderr, true),
    ]);

    await proc.exited;
    if (proc.exitCode === 0) {
      return;
    }

    if (
      fullStdErr.includes('unable to lock database') ||
      fullStdErr.includes('Failed to init transaction')
    ) {
      await Bun.sleep(CHECK_INTERVAL_MS);
      continue;
    }

    throw new Error(`Pacman failed with exit code ${proc.exitCode}`);
  }
  throw new Error(`Timeout: Pacman database locked for too long.`);
}

export async function installPackage(
  packageName: string,
  options: Options = {},
  onData?: (text: string) => void
) {
  await runPacmanWithRetry(['-S', '--needed', packageName], options, onData);
}

export async function installUserPackage(
  packageName: string,
  options: Options = {},
  onData?: (text: string) => void
) {
  await runPacmanWithRetry(['-U', '--needed', packageName], options, onData);
}

export async function removePackage(
  packageName: string,
  options: Options = {},
  onData?: (text: string) => void
) {
  await runPacmanWithRetry(['-Rns', packageName], options, onData);
}

export async function isPackageInstalled(packageName: string) {
  try {
    const dbPath = '/var/lib/pacman/local';
    const entries = await fs.readdir(dbPath);
    // check for ${name}-${version}-${release}
    const regex = new RegExp(`^${escapeRegexString(packageName)}-[^-]+-[^-]+$`);
    return entries.some((entry) => regex.test(entry));
  } catch (error) {
    return false;
  }
}
