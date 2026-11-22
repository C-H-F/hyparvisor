import { trpc } from '../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession } from '../trpcUtils.js';
import {
  getHostAbout,
  getRecoverySummary,
  hostAbout,
  recoverySummary,
} from '../system/hostOverview.js';

// The installation of the host and its basic settings, for the system page.
export const hostRouter = trpc.router({
  //#region getRecoverySummary
  getRecoverySummary: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/host/getRecoverySummary',
        tags: ['host'],
        summary:
          'Whether the host runs from a boot snapshot, the snapshots kept and the last system upgrade.',
        protect: true,
      },
    })
    .input(z.void())
    .output(recoverySummary)
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return getRecoverySummary();
    }),
  //#endregion getRecoverySummary
  //#region getAbout
  getAbout: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/host/getAbout',
        tags: ['host'],
        summary:
          'Versions, hardware, hardware virtualization and the programs Hyparvisor uses.',
        protect: true,
      },
    })
    .input(z.void())
    .output(hostAbout)
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return getHostAbout();
    }),
  //#endregion getAbout
});
