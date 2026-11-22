import { trpc } from '../../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession } from '../../trpcUtils.js';
import { TRPCError } from '@trpc/server';
import { getStorageInfo, storageInfo } from '../../system/storage.js';
import {
  drive,
  DRIVES,
  folderName,
  format,
  formatDrive,
  formatId,
  listDrives,
  listFormats,
  mountedNames,
  mountVolume,
  unmountVolume,
} from '../../system/drives.js';

// The storage and the drives of the host.

export const storageRouter = trpc.router({
  //#region getStorageInfo
  getStorageInfo: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getStorageInfo',
        tags: ['system'],
        summary:
          'Tells where disk images, ISOs and backups are stored and whether this is a btrfs subvolume of its own.',
        protect: true,
      },
    })
    .input(z.void())
    .output(storageInfo)
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return getStorageInfo();
    }),
  //#endregion getStorageInfo
  //#region drives
  listDrives: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/listDrives',
        tags: ['system'],
        summary:
          'Lists the drives of the host with their file systems, and whether they are mounted into the storage or passed through to VMs.',
        protect: true,
      },
    })
    .input(z.void())
    .output(drive.array())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return listDrives();
    }),
  mountDrive: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/mountDrive',
        tags: ['system'],
        summary:
          'Mounts a file system into the storage, also on every boot, and returns where.',
        protect: true,
      },
    })
    .input(z.object({ uuid: z.string() }))
    .output(z.string())
    .mutation(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      const drives = await listDrives();
      const drive = drives.find((x) =>
        x.volumes.some((v) => v.uuid === input.uuid)
      );
      const volume = drive?.volumes.find((v) => v.uuid === input.uuid);
      if (!drive || !volume)
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'There is no file system with this UUID.',
        });
      if (drive.system)
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `${drive.path} is used by the system.`,
        });
      if (drive.usedBy.length > 0)
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `${drive.path} is passed through to ${drive.usedBy.join(', ')}.`,
        });
      if (volume.mountedAt) return volume.mountedAt;
      const name = folderName(volume, await mountedNames());
      try {
        await mountVolume(input.uuid, name);
      } catch (exc) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: (exc as Error).message,
        });
      }
      return `${DRIVES}/${name}`;
    }),
  unmountDrive: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/unmountDrive',
        tags: ['system'],
        summary:
          'Unmounts a file system from the storage, it is no longer mounted on boot.',
        protect: true,
      },
    })
    .input(z.object({ uuid: z.string() }))
    .output(z.void())
    .mutation(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      try {
        await unmountVolume(input.uuid);
      } catch (exc) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: (exc as Error).message,
        });
      }
    }),
  listFormats: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/listFormats',
        tags: ['system'],
        summary:
          'Lists the file systems drives can be formatted with, and whether their tools are installed.',
        protect: true,
      },
    })
    .input(z.void())
    .output(format.array())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return listFormats();
    }),
  formatDrive: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/formatDrive',
        tags: ['system'],
        summary:
          'Erases a drive, creates one file system on it, mounts it into the storage and returns where.',
        protect: true,
      },
    })
    .input(
      z.object({
        path: z.string(),
        format: formatId,
        label: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/),
      })
    )
    .output(z.string())
    .mutation(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      const drive = (await listDrives()).find((x) => x.path === input.path);
      if (!drive)
        throw new TRPCError({ code: 'NOT_FOUND', message: 'There is no such drive.' });
      const refuse = (message: string) => {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message });
      };
      if (drive.system) refuse(`${drive.path} is used by the system.`);
      if (drive.usedBy.length > 0)
        refuse(`${drive.path} is passed through to ${drive.usedBy.join(', ')}.`);
      if (drive.volumes.some((x) => x.mountedAt))
        refuse(`${drive.path} is mounted. Unmount it first.`);
      const chosen = (await listFormats()).find((x) => x.id === input.format);
      if (!chosen?.available)
        refuse(
          `Formatting with ${chosen?.name ?? input.format} needs the feature ${chosen?.feature ?? 'filesystems'}.`
        );
      if (input.label.length > chosen!.maxLabel)
        refuse(`The name may have at most ${chosen!.maxLabel} characters for ${chosen!.name}.`);
      try {
        const uuid = await formatDrive(input.path, input.format, input.label);
        const name = folderName(
          {
            path: '',
            size: 0,
            fileSystem: input.format,
            label: input.label,
            uuid,
            mountedAt: null,
            space: null,
          },
          await mountedNames()
        );
        await mountVolume(uuid, name);
        return `${DRIVES}/${name}`;
      } catch (exc) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: (exc as Error).message,
        });
      }
    }),
  //#endregion drives
});
