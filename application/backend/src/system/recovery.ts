import { z } from 'zod';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Boot snapshots of boot-snapshot.sh, seen from the web interface.

const SCRIPT = '/usr/lib/hyparvisor/scripts/boot-snapshot.sh';
const SNAPSHOT_SUBVOLUMES = '@snapshots';

// Subvolume mounted at /, e.g. "@" or "@snapshots/20261104-120000".
export async function rootSubvolume() {
  const mountinfo = await readFile('/proc/self/mountinfo', 'utf8');
  for (const line of mountinfo.split('\n')) {
    const fields = line.split(' ');
    if (fields[4] === '/') return fields[3].replace(/^\//, '');
  }
  return null;
}

// "20261104-120000" (id of boot-snapshot.sh) as a local time.
export function snapshotTime(id: string) {
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(id);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

export const bootState = z.object({
  // The id of the snapshot the host runs from, null on the main system.
  snapshot: z.string().nullable(),
  // When the snapshot was taken, in milliseconds.
  snapshotTime: z.number().nullable(),
});
export type BootState = z.infer<typeof bootState>;

export async function getBootState(): Promise<BootState> {
  const subvolume = await rootSubvolume();
  if (!subvolume?.startsWith(SNAPSHOT_SUBVOLUMES + '/'))
    return { snapshot: null, snapshotTime: null };
  const id = subvolume.substring(SNAPSHOT_SUBVOLUMES.length + 1);
  return { snapshot: id, snapshotTime: snapshotTime(id) };
}

export async function isRunningFromSnapshot() {
  return (await getBootState()).snapshot !== null;
}

// What the script reports on failure, instead of the command line.
async function runScript(command: 'retry' | 'restore' | 'mount-main') {
  try {
    const { stdout } = await execFileAsync('sudo', [SCRIPT, command]);
    return stdout.trim();
  } catch (exc) {
    const stderr = (exc as { stderr?: unknown })?.stderr;
    throw new Error(
      typeof stderr === 'string' && stderr.trim()
        ? stderr.trim().replace(/^boot-snapshot: /, '')
        : `boot-snapshot.sh ${command} failed.`
    );
  }
}

// Takes a boot snapshot before the system changes, like the update service
// does: only if there is none since the boot. Fails while running from a
// snapshot.
export async function snapshotBeforeChange(onOutput: (chunk: string) => void) {
  const proc = Bun.spawn(['sudo', SCRIPT, 'pre-update'], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const forward = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) onOutput(decoder.decode(chunk));
  };
  await Promise.all([forward(proc.stdout), forward(proc.stderr)]);
  if ((await proc.exited) !== 0)
    throw new Error('Could not take a boot snapshot, nothing was changed.');
}

// Mounts the main system read-only and returns where.
export function mountMainSystem() {
  return runScript('mount-main');
}

// Prepares the next boot: "retry" starts the main system again, "restore"
// replaces it by the running snapshot first.
export async function prepareRecovery(action: 'retry' | 'restore') {
  await runScript(action);
}

export const packageChange = z.object({
  action: z.enum(['installed', 'upgraded', 'downgraded', 'reinstalled', 'removed']),
  name: z.string(),
  // "6.12.1-1 -> 6.12.2-1" for upgrades, the version otherwise.
  version: z.string(),
  time: z.number(),
});
export type PackageChange = z.infer<typeof packageChange>;

// "2026-11-20T10:00:00+0100" or, in older logs, "2026-11-20 10:00".
function logTime(text: string) {
  const iso = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})([+-]\d{2})(\d{2})$/.exec(
    text
  );
  if (iso) return Date.parse(`${iso[1]}T${iso[2]}${iso[3]}:${iso[4]}`);
  const old = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(text);
  if (!old) return NaN;
  const [year, month, day, hour, minute] = old.slice(1).map(Number);
  return new Date(year, month - 1, day, hour, minute).getTime();
}

// The package changes in pacman.log of a system since the given time.
export function parsePacmanLog(log: string, since: number): PackageChange[] {
  const result: PackageChange[] = [];
  const line =
    /^\[([^\]]+)\] \[ALPM\] (installed|upgraded|downgraded|reinstalled|removed) (\S+) \((.*)\)$/;
  for (const entry of log.split('\n')) {
    const match = line.exec(entry);
    if (!match) continue;
    const time = logTime(match[1]);
    if (!(time >= since)) continue;
    result.push({
      action: match[2] as PackageChange['action'],
      name: match[3],
      version: match[4],
      time,
    });
  }
  return result;
}

// What changed in the main system since the running snapshot was taken,
// usually the update that broke it.
export async function mainSystemChanges(mainSystem: string, since: number) {
  const log = await readFile(join(mainSystem, 'var/log/pacman.log'), 'utf8');
  return parsePacmanLog(log, since);
}
