import { open, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// The log of hyparvisor-update.service. The service empties it in its first
// step and every step appends to it.

export const UPDATE_LOG = '/var/log/hyparvisor-update.log';
const RUNNING = ['activating', 'active', 'deactivating', 'reloading'];

// Bytes of buffer that end with a whole UTF-8 character: a character cut
// at the end waits for the next read.
export function completeUtf8Length(buffer: Uint8Array) {
  let i = buffer.length - 1;
  // Back to the first byte of the last character.
  while (i >= 0 && i > buffer.length - 4 && (buffer[i] & 0xc0) === 0x80) i--;
  if (i < 0) return buffer.length;
  const first = buffer[i];
  const size =
    first < 0x80 ? 1 : first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1;
  return i + size <= buffer.length ? buffer.length : i;
}

// When the running update started, in milliseconds; null if none runs.
async function runningSince() {
  const { stdout } = await execFileAsync('systemctl', [
    'show',
    '--timestamp=unix',
    '--property=ActiveState',
    '--property=InactiveExitTimestamp',
    'hyparvisor-update',
  ]).catch(() => ({ stdout: '' }));
  const values = new Map(
    stdout
      .split('\n')
      .filter((x) => x.includes('='))
      .map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)])
  );
  if (!RUNNING.includes(values.get('ActiveState') ?? '')) return null;
  const at = /^@(\d+)$/.exec(values.get('InactiveExitTimestamp') ?? '');
  return at ? Number(at[1]) * 1000 : null;
}

export type UpdateLogPart = {
  // The text from start on.
  log: string;
  // Where to continue, in bytes.
  next: number;
  // The log was emptied since start: log is the whole new one.
  reset: boolean;
};

// The log from byte start on. While an update runs, the file holds the log
// of the one before until the update empties it: nothing of it is returned.
export async function readUpdateLog(start: number): Promise<UpdateLogPart> {
  const file = await stat(UPDATE_LOG).catch(() => null);
  if (!file) return { log: '', next: 0, reset: start > 0 };
  const since = await runningSince();
  // Seconds of the start against the time of the file: older is the old log.
  if (since !== null && file.mtimeMs < since)
    return { log: '', next: 0, reset: start > 0 };
  const reset = file.size < start;
  const from = reset ? 0 : start;
  const handle = await open(UPDATE_LOG, 'r');
  try {
    const buffer = Buffer.alloc(Math.max(0, file.size - from));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
    const length = completeUtf8Length(buffer.subarray(0, bytesRead));
    return {
      log: buffer.subarray(0, length).toString('utf8'),
      next: from + length,
      reset,
    };
  } finally {
    await handle.close();
  }
}
