import { trpc } from '../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession, requireAdministrator } from '../trpcUtils.js';
import { db } from '../database/drizzle.js';
import { keyValues, sessions, users } from '../database/schema.js';
import { getSessionTimeout } from './userRouter.js';
import { and, gt, lte, sql } from 'drizzle-orm';
import {
  getHostAbout,
  getRecoverySummary,
  hostAbout,
  recoverySummary,
} from '../system/hostOverview.js';

// Limits of the session length, in milliseconds.
const MIN_SESSION = 15 * 60 * 1000;
const MAX_SESSION = 30 * 24 * 60 * 60 * 1000;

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
  //#region getSessionLength
  getSessionLength: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/host/getSessionLength',
        tags: ['host'],
        summary: 'How long a session lasts after a login or an extension.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.object({ length: z.number(), min: z.number(), max: z.number() }))
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return {
        length: await getSessionTimeout(),
        min: MIN_SESSION,
        max: MAX_SESSION,
      };
    }),
  //#endregion getSessionLength
  //#region setSessionLength
  setSessionLength: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/host/setSessionLength',
        tags: ['host'],
        summary:
          'Sets how long sessions last, in milliseconds. Applies from the next login or extension.',
        protect: true,
      },
    })
    .input(
      z.object({ length: z.number().int().min(MIN_SESSION).max(MAX_SESSION) })
    )
    .output(z.void())
    .mutation(async function ({ ctx, input }) {
      await requireAdministrator(ctx.session);
      db.insert(keyValues)
        .values({ key: 'session_timeout', value: String(input.length) })
        .onConflictDoUpdate({
          target: keyValues.key,
          set: { value: String(input.length) },
        })
        .run();
    }),
  //#endregion setSessionLength
});
