import { z } from 'zod';
import { trpc } from '../trpc.js';
import {
  readdir,
  stat,
  readFile,
  rm,
  mkdir,
  rename,
  open,
} from 'node:fs/promises';
import path from 'node:path';
import { fetchUserFromSession } from '../trpcUtils.js';
import { execSync } from 'node:child_process';
import { O_APPEND, O_CREAT } from 'node:constants';
import { db } from '../database/drizzle.js';
import { temporaries } from '../database/schema.js';
import { eq } from 'drizzle-orm';
import { execFileAsync } from '../virshManager.js';
import { isCommandAvailable } from '../utils.js';
import { TRPCError } from '@trpc/server';
import { copyEntry, moveEntry } from '../system/fileOps.js';
import { fileProperties, getProperties } from '../system/fileProperties.js';

// A failed copy or move is reported with its reason.
async function transfer(action: () => Promise<void>) {
  try {
    await action();
  } catch (exc) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: exc instanceof Error ? exc.message : String(exc),
    });
  }
}

async function getFsEntry(dir: string, name: string) {
  const fullPath = path.join(dir, name);
  const stats = await stat(fullPath);

  const type = //stats.isSymbolicLink() ? 'symlink' :
    stats.isDirectory() ? 'dir' : 'file';

  return {
    name,
    dir,
    size: stats.size,
    type,
    user: stats.uid,
    group: stats.gid,
    dateAccess: stats.atime,
    dateModify: stats.mtime,
    dateChange: stats.ctime,
    dateBirth: stats.birthtime,
    permissions: stats.mode,
  };
}

export const zFsEntry = z.object({
  name: z.string(),
  dir: z.string(),
  size: z.number(),
  type: z.string(),
  user: z.number(),
  group: z.number(),
  dateAccess: z.date(),
  dateModify: z.date(),
  dateChange: z.date(),
  dateBirth: z.date(),
  permissions: z.number(),
});

export const fileRouter = trpc.router({
  //#region ls
  ls: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/file/ls',
        tags: ['file'],
        summary: 'List files in a directory.',
        protect: true,
      },
    })
    .input(z.object({ path: z.string() }))
    .output(z.array(zFsEntry))
    .query(async ({ input, ctx }) => {
      await fetchUserFromSession(ctx.session);
      const { path } = input;
      const files = await readdir(path);
      const result = files.map((file) => getFsEntry(path, file));
      return await Promise.all(result);
    }),
  //#endregion ls
  //#region download
  download: trpc.procedure
    .meta({
      openapi: {
        method: 'PUT',
        path: '/file/download',
        tags: ['file'],
        summary:
          'Downloads a file from a web resource to a location on the server.',
        protect: true,
      },
    })
    .input(z.object({ source: z.string(), destination: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      if (!(await isCommandAvailable('curl')))
        throw new Error('curl is not available on the server');
      const fetchResponse = await fetch(input.source, { method: 'HEAD' });
      const length = +(fetchResponse.headers.get('content-length') ?? '0');
      const dst = input.destination + '.' + length + '.hyparvisor_download';
      const key = 'file://' + dst;

      try {
        db.insert(temporaries).values({ key }).run();
      } catch {}
      Bun.spawn(
        ['curl', '-Lso', dst, '--proto', '=http,https', '--url', input.source],
        {
          onExit: async (_, exitCode) => {
            if (exitCode === 0) await rename(dst, input.destination);
            else
              try {
                await rm(dst);
              } catch {}
            db.delete(temporaries).where(eq(temporaries.key, key)).run();
          },
        }
      );
    }),
  //#endregion download
  //#region get
  get: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/file/get',
        tags: ['file'],
        summary: 'Fetches a file from the server.',
        protect: true,
      },
    })
    .input(z.object({ path: z.string() }))
    .output(z.string())
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      const result = await readFile(input.path, { encoding: 'binary' });
      return result;
    }),
  //#endregion get
  //#region rm
  rm: trpc.procedure
    .meta({
      openapi: {
        method: 'DELETE',
        path: '/file/rm',
        tags: ['file'],
        summary: 'Deletes a file from the server.',
        protect: true,
      },
    })
    .input(z.object({ path: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await rm(input.path, { recursive: true });
    }),
  //#endregion rm
  //#region mkdir
  mkdir: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/file/mkdir',
        tags: ['file'],
        summary: 'Creates a directory.',
        protect: true,
      },
    })
    .input(z.object({ path: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await mkdir(input.path);
    }),
  //#endregion mkdir
  //#region mkQcow2
  mkQcow2: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/file/mkQcow2',
        tags: ['file'],
        summary: 'Creates a qcow2 file.',
        protect: true,
      },
    })
    .input(
      z.object({
        path: z.string().refine((value) => path.isAbsolute(value), {
          message: 'Path must be absolute.',
        }),
        size: z.number(),
      })
    )
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('qemu-img', [
        'create',
        '-f',
        'qcow2',
        '-o',
        'preallocation=falloc',
        input.path,
        String(+input.size),
      ]);
    }),
  //#endregion mkQcow2
  //#region mv
  mv: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/file/mv',
        tags: ['file'],
        summary: 'Moves a file or directory.',
        description:
          'Never overwrites the destination. Works between file systems, e.g. from the storage to a mounted drive.',
        protect: true,
      },
    })
    .input(z.object({ source: z.string(), destination: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await transfer(() => moveEntry(input.source, input.destination));
    }),
  //#endregion mv
  //#region cp
  cp: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/file/cp',
        tags: ['file'],
        summary: 'Copies a file or directory.',
        description:
          'Keeps permissions and times and never overwrites the destination. On btrfs the copy shares its data with the original, so large disk images are copied at once.',
        protect: true,
      },
    })
    .input(z.object({ source: z.string(), destination: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await transfer(() => copyEntry(input.source, input.destination));
    }),
  //#endregion cp
  //#region properties
  properties: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/file/properties',
        tags: ['file'],
        summary: 'Details of a file or directory.',
        description:
          'Owner, permissions and times; for a directory the size of everything in it, for a disk image what qemu-img reads from it.',
        protect: true,
      },
    })
    .input(z.object({ path: z.string() }))
    .output(fileProperties)
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return getProperties(input.path);
    }),
  //#endregion properties
  //#region touch
  touch: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/file/touch',
        tags: ['file'],
        summary:
          'Creates an empty file or updates the access and modification time of an existing file.',
        protect: true,
      },
    })
    .input(z.object({ path: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      const now = new Date();
      const fileHandle = await open(input.path, O_APPEND | O_CREAT);
      await fileHandle.utimes(now, now);
      fileHandle.close();
    }),
  //#endregion touch
  //#region df
  df: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/file/df',
        tags: ['file'],
        summary: 'df -h',
        protect: true,
      },
    })
    .input(z.object({}))
    .output(z.string())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return execSync('df -h', { encoding: 'utf8' });
    }),
  //#endregion df
});
