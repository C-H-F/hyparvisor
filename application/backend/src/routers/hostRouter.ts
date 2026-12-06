import { trpc } from '../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession, requireAdministrator } from '../trpcUtils.js';
import { db } from '../database/drizzle.js';
import { keyValues, sessions, users } from '../database/schema.js';
import { getSessionTimeout } from './userRouter.js';
import { TRPCError } from '@trpc/server';
import {
  getTimeSettings,
  hostname,
  listTimezones,
  setHostname,
  setNtp,
  setTimezone,
  timeSettings,
} from '../system/hostSettings.js';
import { vncSettings } from '../system/vncListen.js';
import { getHostMetrics, hostMetrics } from '../system/hostMetrics.js';
import { getVncSettings, setVncListen } from '../system/vncSettings.js';
import { and, gt, lte, sql } from 'drizzle-orm';
import {
  getHostAbout,
  getRecoverySummary,
  hostAbout,
  recoverySummary,
} from '../system/hostOverview.js';
import {
  deleteSavedServer,
  getUpdateServer,
  markUpdateServerDecided,
  savedServer,
  saveServer,
  serverUrl,
  setUpdateServer,
  updateServer,
} from '../system/updateServer.js';
import { isUpdating } from './system/common.js';

// A failed change is reported with the reason of host-settings.sh.
async function change(action: () => Promise<void>) {
  try {
    await action();
  } catch (exc) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: exc instanceof Error ? exc.message : String(exc),
    });
  }
}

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
  //#region setHostname
  setHostname: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/host/setHostname',
        tags: ['host'],
        summary: 'Renames the host.',
        protect: true,
      },
    })
    .input(z.object({ hostname }))
    .output(z.void())
    .mutation(async function ({ ctx, input }) {
      await requireAdministrator(ctx.session);
      await change(() => setHostname(input.hostname));
    }),
  //#endregion setHostname
  //#region getTimeSettings
  getTimeSettings: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/host/getTimeSettings',
        tags: ['host'],
        summary:
          'The clock, the time zone and the time synchronization of the host.',
        protect: true,
      },
    })
    .input(z.void())
    .output(timeSettings)
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return getTimeSettings();
    }),
  //#endregion getTimeSettings
  //#region listTimezones
  listTimezones: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/host/listTimezones',
        tags: ['host'],
        summary: 'The time zones the host knows, like "Europe/Vienna".',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.string().array())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return listTimezones();
    }),
  //#endregion listTimezones
  //#region setTimeSettings
  setTimeSettings: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/host/setTimeSettings',
        tags: ['host'],
        summary:
          'Sets the time zone and turns the time synchronization on or off.',
        protect: true,
      },
    })
    .input(
      z.object({
        timezone: z.string().optional(),
        ntp: z.boolean().optional(),
      })
    )
    .output(timeSettings)
    .mutation(async function ({ ctx, input }) {
      await requireAdministrator(ctx.session);
      if (input.timezone !== undefined)
        await change(() => setTimezone(input.timezone!));
      if (input.ntp !== undefined) await change(() => setNtp(input.ntp!));
      return getTimeSettings();
    }),
  //#endregion setTimeSettings
  //#region getVncSettings
  getVncSettings: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/host/getVncSettings',
        tags: ['host'],
        summary:
          'Where the VNC displays of the VMs listen, the addresses to choose from and the VMs that listen elsewhere.',
        protect: true,
      },
    })
    .input(z.void())
    .output(vncSettings)
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return getVncSettings();
    }),
  //#endregion getVncSettings
  //#region setVncListen
  setVncListen: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/host/setVncListen',
        tags: ['host'],
        summary:
          'Sets where the VNC displays listen and writes it into every VM.',
        description:
          '127.0.0.1: only through the console of Hyparvisor. 0.0.0.0: on every network adapter. Running VMs keep their display until they are started again; they are returned in `restart`.',
        protect: true,
      },
    })
    .input(z.object({ address: z.string() }))
    .output(
      z.object({
        restart: z.string().array(),
        failed: z.object({ vm: z.string(), reason: z.string() }).array(),
      })
    )
    .mutation(async function ({ ctx, input }) {
      await requireAdministrator(ctx.session);
      let result: Awaited<ReturnType<typeof setVncListen>> | undefined;
      await change(async () => {
        result = await setVncListen(input.address);
      });
      return result!;
    }),
  //#endregion setVncListen
  //#region getUpdateServer
  getUpdateServer: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/host/getUpdateServer',
        tags: ['host'],
        summary:
          'The server the system update gets new versions of Hyparvisor from, if any.',
        protect: true,
      },
    })
    .input(z.void())
    .output(updateServer)
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return getUpdateServer();
    }),
  //#endregion getUpdateServer
  //#region setUpdateServer
  setUpdateServer: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/host/setUpdateServer',
        tags: ['host'],
        summary:
          'Sets the server the system update gets new versions of Hyparvisor from.',
        description:
          'A pacman repository [hyparvisor], such as the latest GitHub release or `bun run serve`. `server: null` turns it off. `signed: false` installs packages without checking their signature, for test builds only. Every change, also turning it off, counts as the decision of an administrator: the dashboard stops asking.',
        protect: true,
      },
    })
    .input(z.object({ server: serverUrl.nullable(), signed: z.boolean() }))
    .output(updateServer)
    .mutation(async function ({ ctx, input }) {
      await requireAdministrator(ctx.session);
      if (await isUpdating())
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'An update is running. Change the server when it is done.',
        });
      await change(() => setUpdateServer(input.server, input.signed));
      // Also "off" is a choice, the dashboard stops asking.
      markUpdateServerDecided();
      return getUpdateServer();
    }),
  //#endregion setUpdateServer
  //#region saveUpdateServer
  saveUpdateServer: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/host/saveUpdateServer',
        tags: ['host'],
        summary:
          'Saves an update server under a name, to choose it again later.',
        description:
          'Only kept on this host, it does not change the server in use. A saved server of the same name is replaced.',
        protect: true,
      },
    })
    .input(savedServer)
    .output(updateServer)
    .mutation(async function ({ ctx, input }) {
      await requireAdministrator(ctx.session);
      saveServer(input);
      return getUpdateServer();
    }),
  //#endregion saveUpdateServer
  //#region deleteSavedUpdateServer
  deleteSavedUpdateServer: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/host/deleteSavedUpdateServer',
        tags: ['host'],
        summary: 'Deletes a saved update server.',
        description: 'The server in use stays as it is.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(updateServer)
    .mutation(async function ({ ctx, input }) {
      await requireAdministrator(ctx.session);
      deleteSavedServer(input.name);
      return getUpdateServer();
    }),
  //#endregion deleteSavedUpdateServer
  //#region getMetrics
  getMetrics: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/host/getMetrics',
        tags: ['host'],
        summary:
          'CPU, memory, network and disks of the host, sampled every 5 seconds for the last hour.',
        description:
          'Pass the time of the last sample you have as `since` to get only newer ones.',
        protect: true,
      },
    })
    .input(z.object({ since: z.number().optional() }))
    .output(hostMetrics)
    .query(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      return getHostMetrics(input.since);
    }),
  //#endregion getMetrics
});
