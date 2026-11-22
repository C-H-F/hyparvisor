import { trpc } from '../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession, requireAdministrator } from '../trpcUtils.js';
import { db } from '../database/drizzle.js';
import { sessions, users } from '../database/schema.js';
import { and, gt, lte, sql } from 'drizzle-orm';
import {
  getHostAbout,
  getRecoverySummary,
  hostAbout,
  recoverySummary,
} from '../system/hostOverview.js';

const userSummary = z.object({
  email: z.string(),
  role: z.enum(['Administrator', 'User']),
  // The user asking.
  current: z.boolean(),
  // Sessions that have not ended, newest first.
  sessions: z.object({ begin: z.number(), agent: z.string() }).array(),
  // Begin of the latest session, null if the user never logged in.
  lastLogin: z.number().nullable(),
});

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
  //#region listUsers
  listUsers: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/host/listUsers',
        tags: ['host'],
        summary:
          'All users with their open sessions and last login. Only for administrators.',
        protect: true,
      },
    })
    .input(z.void())
    .output(userSummary.array())
    .query(async function ({ ctx }) {
      const me = await requireAdministrator(ctx.session);
      const now = new Date();
      const all = db
        .select({ id: users.id, email: users.email, role: users.role })
        .from(users)
        .all();
      const open = db
        .select({
          user: sessions.user,
          begin: sessions.begin,
          agent: sessions.agent,
        })
        .from(sessions)
        .where(and(gt(sessions.end, now), lte(sessions.begin, now)))
        .all();
      // Sessions keep their begin in seconds.
      const latest = new Map(
        db
          .select({
            user: sessions.user,
            begin: sql<number>`max(${sessions.begin})`,
          })
          .from(sessions)
          .groupBy(sessions.user)
          .all()
          .map((x) => [x.user, x.begin * 1000])
      );
      return all.map((user) => ({
        email: user.email,
        role: user.role,
        current: user.id === me,
        sessions: open
          .filter((x) => x.user === user.id)
          .sort((a, b) => +b.begin - +a.begin)
          .map((x) => ({ begin: x.begin.getTime(), agent: x.agent })),
        lastLogin: latest.get(user.id) ?? null,
      }));
    }),
  //#endregion listUsers
});
