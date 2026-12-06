import { trpc } from '../../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession } from '../../trpcUtils.js';
import { TRPCError } from '@trpc/server';
import { isRebootRequired } from '../../system/networkManager.js';
import { type UpdateSummary } from '../../system/messages.js';
import { execFileAsync, refuseInSnapshot, isUpdating } from './common.js';
import { readUpdateLog } from '../../system/updateLog.js';
import { existsSync } from 'node:fs';

const SYSTEM_UPDATE = '/usr/lib/hyparvisor/scripts/system-update.sh';

// System updates and whether a restart is due.

const UPDATE_SUMMARY_MAX_AGE = 15 * 60 * 1000;

async function getUpdatesImpl() {
  type RepositoryName = 'core' | 'extra' | 'other';
  const packages: {
    name: string;
    currentVersion: string;
    latestVersion: string;
    repository: RepositoryName;
  }[] = [];
  const packageRepositories: Record<string, RepositoryName> = {};
  const repositories = ['core', 'extra'] as const;
  for (const repository of repositories)
    try {
      const paclistProc = Bun.spawn(['paclist', repository]);
      await paclistProc.exited;
      if (paclistProc.exitCode !== 0) {
        console.error(
          `Error getting paclist for ${JSON.stringify(repository)}.`
        );
        continue;
      }
      const response = await new Response(paclistProc.stdout).text();
      const regex = /(.*)\s([^\s\n]+)$/gm;
      while (true) {
        const match = regex.exec(response);
        if (!match) break;
        packageRepositories[match[1]] = repository;
      }
    } catch {}
  // system-update.sh checks like checkupdates, but without [hyparvisor]
  // while its server cannot be reached. Without it, as in development:
  // checkupdates itself.
  const command = existsSync(SYSTEM_UPDATE)
    ? [SYSTEM_UPDATE, 'check']
    : ['checkupdates', '--nocolor'];
  let unreachable: string[] = [];
  try {
    // stderr must be a pipe: inherited, its message would only reach the
    // journal and the error would say nothing.
    const proc = Bun.spawn(command, { stderr: 'pipe' });
    const stdoutText = new Response(proc.stdout).text();
    const stderrText = new Response(proc.stderr).text();
    await proc.exited;
    const stderr = await stderrText;
    unreachable = [...stderr.matchAll(/^unreachable (\S+)$/gm)].map(
      (x) => x[1]
    );

    if (proc.exitCode === 2) {
      return { packages: [], unreachable };
    }
    if (proc.exitCode !== 0) {
      const message = stderr.replace(/^unreachable .*\n?/gm, '').trim();
      throw new Error(`Checkupdates failed: ${message}`);
    }
    const response = await stdoutText;
    const regex = /(.*)\s([^\s]+)\s->\s([^\s\n]+)$/gm;
    while (true) {
      const match = regex.exec(response);
      if (!match) break;
      const name = match[1];
      const currentVersion = match[2];
      const latestVersion = match[3];
      const repository = packageRepositories[name] ?? 'other';
      packages.push({
        name,
        currentVersion,
        latestVersion,
        repository,
      });
    }
  } catch (ex) {
    throw new Error('Error getting updates! ' + ex);
  }
  return { packages, unreachable };
}
let getUpdatesPromise: ReturnType<typeof getUpdatesImpl> | null = null;
// Result of the last successful check, reused by getUpdateSummary.
let lastUpdateCheck: {
  at: number;
  result: Awaited<ReturnType<typeof getUpdatesImpl>>;
} | null = null;
const getUpdates = () => {
  if (getUpdatesPromise) return getUpdatesPromise;
  getUpdatesPromise = getUpdatesImpl();
  getUpdatesPromise
    .then((result) => {
      lastUpdateCheck = { at: Date.now(), result };
    })
    .catch(() => {})
    .finally(() => {
      getUpdatesPromise = null;
    });
  return getUpdatesPromise;
};

// Number of available updates, checked at most every UPDATE_SUMMARY_MAX_AGE.
export async function getUpdateSummary(): Promise<UpdateSummary> {
  if (!lastUpdateCheck || Date.now() - lastUpdateCheck.at > UPDATE_SUMMARY_MAX_AGE)
    await getUpdates().catch(() => {});
  if (!lastUpdateCheck)
    return { count: 0, packages: [], checkedAt: null, unreachable: [] };
  const names = lastUpdateCheck.result.packages.map((x) => x.name);
  return {
    count: names.length,
    packages: names.slice(0, 5),
    checkedAt: lastUpdateCheck.at,
    unreachable: lastUpdateCheck.result.unreachable,
  };
}


export const updateRouter = trpc.router({
  //#region getUpdates
  getUpdates: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getUpdates',
        tags: ['system'],
        summary: 'Check for updates.',
        description:
          'Checks for updates without messing with pacman. Uses `checkupdates` and `paclist` to gather information. While the update server of Hyparvisor cannot be reached, the check goes on without it: `unreachable` lists its addresses, and the update of Hyparvisor itself is missing.',
        protect: true,
      },
    })
    .input(z.void())
    .output(
      z.object({
        packages: z
          .object({
            name: z.string(),
            currentVersion: z.string(),
            latestVersion: z.string(),
            repository: z.union([
              z.literal('core'),
              z.literal('extra'),
              z.literal('other'),
            ]),
          })
          .array(),
        unreachable: z.string().array(),
      })
    )
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await getUpdates();
    }),
  //#endregion getUpdates
  //#region getUpdateSummary
  getUpdateSummary: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getUpdateSummary',
        tags: ['system'],
        summary: 'Number of available updates, checked at most every 15 minutes.',
        description:
          'Uses the result of the last update check if it is younger than 15 minutes, so that it can be called on every page load. `checkedAt` is null if the check failed.',
        protect: true,
      },
    })
    .input(z.void())
    .output(
      z.object({
        count: z.number(),
        packages: z.string().array(),
        checkedAt: z.number().nullable(),
        unreachable: z.string().array(),
      })
    )
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await getUpdateSummary();
    }),
  //#endregion getUpdateSummary
  //#region update
  update: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/update',
        tags: ['system'],
        summary:
          'Update the system and all of its packages to the latest version.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.void())
    .mutation(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      await refuseInSnapshot();
      if (await isUpdating())
        throw new TRPCError({
          message: 'Running updates...',
          code: 'TOO_MANY_REQUESTS',
        });
      // The packages change, so the next summary has to check again.
      lastUpdateCheck = null;
      // Returns once systemd has the update queued, so it shows as running
      // right away; the update itself takes minutes.
      try {
        await execFileAsync('sudo', [
          '-n',
          'systemctl',
          'start',
          '--no-block',
          'hyparvisor-update',
        ]);
      } catch (exc) {
        const stderr = (exc as { stderr?: unknown })?.stderr;
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message:
            typeof stderr === 'string' && stderr.trim()
              ? stderr.trim()
              : 'Could not start the update.',
        });
      }
    }),
  //#endregion update
  //#region isUpdating
  isUpdating: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/isUpdating',
        tags: ['system'],
        summary: 'Returns true if the system is already performing an update.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.boolean())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await isUpdating();
    }),
  //#endregion isUpdating
  //#region getUpdateStatus
  getUpdateStatus: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getUpdateStatus',
        tags: ['system'],
        summary: 'Gets the console output of the last or current update.',
        description:
          'From byte `start` on. Continue with `next`. While an update runs, nothing of the log before it is returned. `reset`: the log was emptied since `start`, `log` is the whole new one.',
        protect: true,
      },
    })
    .input(z.object({ start: z.number().int().min(0) }))
    .output(z.object({ log: z.string(), next: z.number(), reset: z.boolean() }))
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return readUpdateLog(input.start);
    }),
  //#endregion getUpdateStatus
  //#region rebootRequired
  rebootRequired: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/reboorRequired',
        tags: ['system'],
        summary:
          'Checks if the system is using the latest kernel. Checks if a reboot is required.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.boolean())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await isRebootRequired();
    }),
  //#endregion rebootRequired
});
