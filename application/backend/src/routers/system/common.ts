import { existsSync } from 'node:fs';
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

// The update service runs from its snapshot to the cleanup of the package
// cache; pacman itself runs only in some of these steps. A pacman started
// by hand counts as well: it holds the lock of the package database, as
// hyparvisor-update.service checks it. checkupdates does not count, it
// syncs a copy of the database of its own.
export async function isUpdating() {
  const service = await execFileAsync('systemctl', [
    'show',
    '--property=ActiveState',
    '--value',
    'hyparvisor-update',
  ]).then(
    (x) => x.stdout.trim(),
    () => ''
  );
  if (['activating', 'active', 'deactivating', 'reloading'].includes(service))
    return true;
  return existsSync('/var/lib/pacman/db.lck');
}
