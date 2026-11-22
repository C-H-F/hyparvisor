import { trpc } from '../../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession } from '../../trpcUtils.js';
import { TRPCError } from '@trpc/server';
import {
  bootState,
  getBootState,
  isRunningFromSnapshot,
  mainSystemChanges,
  mountMainSystem,
  packageChange,
  prepareRecovery,
} from '../../system/recovery.js';
import { execFileAsync, isUpdating } from './common.js';

// Boot snapshots and repairing the main system.

export const recoveryRouter = trpc.router({
  //#region recovery
  getBootState: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getBootState',
        tags: ['system'],
        summary:
          'Tells whether the host runs from a boot snapshot instead of the main system.',
        protect: true,
      },
    })
    .input(z.void())
    .output(bootState)
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return getBootState();
    }),
  getRecoveryInfo: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getRecoveryInfo',
        tags: ['system'],
        summary:
          'Mounts the main system read-only and lists the package changes since the running snapshot.',
        description:
          'Only while running from a snapshot. The changes are usually the update that broke the main system.',
        protect: true,
      },
    })
    .input(z.void())
    .output(
      z.object({
        mainSystem: z.string(),
        changes: packageChange.array().nullable(),
      })
    )
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      const state = await getBootState();
      if (!state.snapshot)
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'The host runs from the main system.',
        });
      const mainSystem = await mountMainSystem().catch((exc) => {
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: exc.message });
      });
      // A missing or unreadable log is no reason to fail the page.
      const changes = await mainSystemChanges(
        mainSystem,
        state.snapshotTime ?? 0
      ).catch(() => null);
      return { mainSystem, changes };
    }),
  recover: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/recover',
        tags: ['system'],
        summary:
          'Repairs the main system while running from a snapshot and reboots.',
        description:
          'retry starts the main system again. restore replaces it by a copy of the running snapshot first, the broken one is kept. The reboot starts shortly after the response.',
        protect: true,
      },
    })
    .input(z.object({ action: z.enum(['retry', 'restore']) }))
    .output(z.void())
    .mutation(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      if (!(await isRunningFromSnapshot()))
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'The host runs from the main system.',
        });
      if (await isUpdating())
        throw new TRPCError({
          message: 'pacman is running. Wait until it has finished.',
          code: 'CONFLICT',
        });
      try {
        await prepareRecovery(input.action);
      } catch (exc) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: (exc as Error).message,
        });
      }
      setTimeout(() => {
        execFileAsync('sudo', ['systemctl', 'reboot']).catch((err) =>
          console.error('systemctl reboot failed', err)
        );
      }, 1000);
    }),
  //#endregion recovery
});
