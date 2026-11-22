import { promisify } from 'util';
import { execFile } from 'child_process';
import { TRPCError } from '@trpc/server';
import { isRunningFromSnapshot } from '../../system/recovery.js';

// Helpers shared by the routers of the system namespace.

export const execFileAsync = promisify(execFile);

// Updates and features change the snapshot the host runs from, and a new
// kernel would replace the one of the main system on /boot.
export async function refuseInSnapshot() {
  if (await isRunningFromSnapshot())
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message:
        'The host runs from a snapshot. Repair the main system on the Recovery page first.',
    });
}

export async function isUpdating() {
  try {
    const response = await execFileAsync('pgrep', ['-x', 'pacman']);
    return response.stdout.trim() !== '';
  } catch {
    return false;
  }
}
