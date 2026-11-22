import { trpc } from '../../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession } from '../../trpcUtils.js';
import { TRPCError } from '@trpc/server';
import { execFileAsync, isUpdating } from './common.js';

// Restarting and powering off the host.

export const powerRouter = trpc.router({
  //#region power
  power: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/power',
        tags: ['system'],
        summary: 'Reboots or powers off the host.',
        description:
          'Refused while pacman is running, because interrupting an update can leave the system unbootable. The action starts shortly after the response, so that it reaches the client.',
        protect: true,
      },
    })
    .input(z.object({ action: z.enum(['reboot', 'poweroff']) }))
    .output(z.void())
    .mutation(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      if (await isUpdating())
        throw new TRPCError({
          message: 'An update is running. Wait until it has finished.',
          code: 'CONFLICT',
        });
      setTimeout(() => {
        execFileAsync('sudo', ['systemctl', input.action]).catch((err) =>
          console.error(`systemctl ${input.action} failed`, err)
        );
      }, 1000);
    }),
  //#endregion power
  //#region shutdown
  shutdown: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/shutdown',
        tags: ['system'],
        summary: 'Shuts the system down.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.void())
    .mutation(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      execFileAsync('shutdown', ['now'], { encoding: 'utf8' });
    }),
  //#endregion shutdown
  //#region reboot
  reboot: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/reboot',
        tags: ['system'],
        summary: 'Reboots the system.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.void())
    .mutation(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      execFileAsync('shutdown', ['-r', 'now'], { encoding: 'utf8' });
    }),
  //#endregion reboot
});
