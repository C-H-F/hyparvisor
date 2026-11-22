import { trpc } from '../trpc.js';
import { z } from 'zod';
import { execFile, execSync } from 'child_process';
import { fetchUserFromSession } from '../trpcUtils.js';
import { promisify } from 'util';
import { TRPCError } from '@trpc/server';
import { forwardProc2Fnc, isCommandAvailable } from '../utils.js';
import fs from 'fs/promises';
import nfs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pkgname } from '../common.js';
import { getCpuUsage } from '../system/cpuMonitor.js';
import {
  bootState,
  getBootState,
  isRunningFromSnapshot,
  mainSystemChanges,
  mountMainSystem,
  packageChange,
  prepareRecovery,
  snapshotBeforeChange,
} from '../system/recovery.js';
import { getStorageInfo, storageInfo } from '../system/storage.js';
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
} from '../system/drives.js';
import {
  installPackage,
  isPackageInstalled,
  removePackage,
  syncPackages,
} from '../system/packageManager.js';
import { getLiveResponse, makeLiveResponse } from '../liveResponse.js';
import { stripANSI } from 'bun';
import {
  addInterfaceToSwitch,
  connectSwitches,
  createSwitch,
  createSwitchForInterface,
  disconnectSwitches,
  isRebootRequired,
  listNetworkInterfaces,
  listSwitches,
  persistSwitchForInterface,
  removeInterfaceFromSwitch,
  removeSwitch,
  removeSwitchForInterface,
  setInterfacePower,
  zNetworkInterfaceInfo,
} from '../system/networkManager.js';
import {
  addHostPort,
  ConfirmationRequired,
  keepChange,
  listPendingChanges,
  listSwitchPorts,
  pendingChange,
  removeHostPort,
  removeLink,
  setPortEnabled,
  switchInfo,
} from '../system/switchPorts.js';
import { db } from '../database/drizzle.js';
import { temporaries } from '../database/schema.js';
import { eq } from 'drizzle-orm';
import {
  bootMessages,
  collectMessages,
  diskMessages,
  message,
  rebootMessages,
  storageMessages,
  updateFailedMessages,
  updateMessages,
  vmMessages,
  type UpdateSummary,
} from '../system/messages.js';
const execFileAsync = promisify(execFile);

let webSocketShellRequestToken: ((timeoutMs: number) => string) | null = null;
export function setWebSocketShellRequestTokenFunction(
  fnc: typeof webSocketShellRequestToken
) {
  webSocketShellRequestToken = fnc;
}

// Updates and features change the snapshot the host runs from, and a new
// kernel would replace the one of the main system on /boot.
async function refuseInSnapshot() {
  if (await isRunningFromSnapshot())
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message:
        'The host runs from a snapshot. Repair the main system on the Recovery page first.',
    });
}

async function isUpdating() {
  try {
    const response = await execFileAsync('pgrep', ['-x', 'pacman']);
    return response.stdout.trim() !== '';
  } catch {
    return false;
  }
}

const zNetworkInterface = z.object({
  ifindex: z.number(),
  ifname: z.string(),
  flags: z
    .union([
      z.literal('UP'),
      z.literal('RUNNING'),
      z.literal('LOWER_UP'),
      z.literal('DORMANT'),
      z.literal('BROADCAST'),
      z.literal('MULTICAST'),
      z.literal('ALLMULTI'),
      z.literal('DEBUG'),
      z.literal('LOOPBACK'),
      z.literal('POINTTOPOINT'),
      z.literal('NOARP'),
      z.literal('PROMISC'),
      z.literal('MASTER'),
      z.literal('SLAVE'),
      z.literal('PORTSEL'),
      z.literal('AUTOMEDIA'),
      z.literal('ECHO'),
      z.literal('DYNAMIC'),
      z.literal('NOTRAILERS'),
    ])
    .array(),
  mtu: z.number().optional(),
  qdisc: z.string().optional(),
  operstate: z
    .union([
      z.literal('UNKNOWN'),
      z.literal('NOTPRESENT'),
      z.literal('DOWN'),
      z.literal('LOWERLAXERDOWN'),
      z.literal('TESTING'),
      z.literal('DORMANT'),
      z.literal('UP'),
    ])
    .optional(),
  linkmode: z.string().optional(), //DEFAULT
  group: z.string().optional(),
  linkType: z.string().optional(),
  address: z.string().optional(),
  broadcast: z.string().optional(),
  _raw: z.unknown().optional(),
});

const zFeature = z.object({
  pkgname: z.string(),
  pkgdesc: z.string(),
  depends: z.string().array(),
  installed: z.boolean(),
});

const UPDATE_SUMMARY_MAX_AGE = 30 * 60 * 1000;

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
  try {
    const checkupdatesProc = Bun.spawn(['checkupdates', '--nocolor']);
    await checkupdatesProc.exited;

    if (checkupdatesProc.exitCode === 2) {
      return { packages: [] };
    }
    if (checkupdatesProc.exitCode !== 0) {
      const stderrMsg = await new Response(checkupdatesProc.stderr).text();
      throw new Error(`Checkupdates failed: ${stderrMsg}`);
    }
    const response = await new Response(checkupdatesProc.stdout).text();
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
  return { packages };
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
async function getUpdateSummary(): Promise<UpdateSummary> {
  if (!lastUpdateCheck || Date.now() - lastUpdateCheck.at > UPDATE_SUMMARY_MAX_AGE)
    await getUpdates().catch(() => {});
  if (!lastUpdateCheck) return { count: 0, packages: [], checkedAt: null };
  const names = lastUpdateCheck.result.packages.map((x) => x.name);
  return {
    count: names.length,
    packages: names.slice(0, 5),
    checkedAt: lastUpdateCheck.at,
  };
}

export const systemRouter = trpc.router({
  //#region getHostInfo
  getHostInfo: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getHostInfo',
        tags: ['vm'],
        summary: 'Gets information about the host system.',
        protect: true,
      },
    })
    .input(z.void())
    .output(
      z.object({
        hostname: z.string(),
        cpuModel: z.string(),
        cpuCount: z.number(),
        totalMemory: z.number(),
        ips: z.string().array(),
      })
    )
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);

      const cpus = os.cpus();
      const ips: string[] = [];
      const networkInterfaces = os.networkInterfaces();
      for (const interfaceName in networkInterfaces) {
        const netInterface = networkInterfaces[interfaceName];
        if (!netInterface) continue;
        for (const network of netInterface) {
          if (network.internal) continue;
          if (network.address.toLowerCase().startsWith('fe80:')) continue;
          ips.push(network.address);
        }
      }

      return {
        hostname: os.hostname() || 'Nameless Server',
        cpuModel:
          [...new Set(cpus.map((x) => x.model))].join(', ') ||
          'Unknown CPU Model',
        cpuCount: cpus.length,
        totalMemory: os.totalmem(),
        ips,
      };
    }),
  //#endregion getHostInfo
  //#region uptime
  uptime: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/uptime',
        tags: ['system'],
        summary: 'Request the time period the system is running.',
      },
    })
    .input(z.void())
    .output(
      z.object({
        since: z.date(),
        uptime: z.string(),
        users: z.number(),
        load: z.number().array().length(3),
      })
    )
    .query(async function () {
      let { stdout: since } = await execFileAsync('uptime', ['-s'], {
        encoding: 'utf8',
      });
      since = since.substring(0, since.length - 1);
      const response = execSync('uptime', { encoding: 'utf8' });
      const regex = /.* up (.*),\s*(\d)+ user(?:s)?,\s*load average: (.*)/g;
      const res = regex.exec(response);
      if (!res) throw new Error('Invalid response: ' + response);
      const uptime = res[1];
      const users = +res[2];
      const load = res[3].split(', ').map((x) => +x);
      return { since: new Date(since), uptime, users, load };
    }),
  //#endregion uptime
  //#region getUpdates
  getUpdates: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getUpdates',
        tags: ['system'],
        summary: 'Check for updates.',
        description:
          'Checks for updates without messing with pacman. Uses `checkupdates` and `paclist` to gather information.',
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
        summary: 'Number of available updates, checked at most every 30 minutes.',
        description:
          'Uses the result of the last update check if it is younger than 30 minutes, so that it can be called on every page load. `checkedAt` is null if the check failed.',
        protect: true,
      },
    })
    .input(z.void())
    .output(
      z.object({
        count: z.number(),
        packages: z.string().array(),
        checkedAt: z.number().nullable(),
      })
    )
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await getUpdateSummary();
    }),
  //#endregion getUpdateSummary
  //#region getMessages
  getMessages: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getMessages',
        tags: ['system'],
        summary: 'Messages about the state of the host, most severe first.',
        description:
          'Collects messages like available updates. Each message disappears once its cause is gone.',
        protect: true,
      },
    })
    .input(z.void())
    .output(message.array())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await collectMessages([
        async () => updateMessages(await getUpdateSummary()),
        rebootMessages,
        bootMessages,
        updateFailedMessages,
        diskMessages,
        storageMessages,
        vmMessages,
      ]);
    }),
  //#endregion getMessages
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
      execFileAsync('sudo', ['systemctl', 'start', 'hyparvisor-update']).catch(
        (_) => {}
      );
    }),
  //#endregion update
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
        protect: true,
      },
    })
    .input(z.object({ start: z.number() }))
    .output(z.string())
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      const response = await execFileAsync('tail', [
        '-c',
        '+' + (+input.start + 1),
        '/var/log/hyparvisor-update.log',
      ]);
      return response.stdout;
    }),
  //#endregion getUpdateStatus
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
  //#region spawnShell
  spawnShell: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/spawnShell',
        tags: ['system'],
        summary: 'Spawns a system shell accessible through a websocket.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.string())
    .mutation(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      if (!webSocketShellRequestToken)
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'Function was not ready.',
        });
      const token = webSocketShellRequestToken(5 * 60 * 1000);
      return '/api/shell/' + encodeURIComponent(token);
    }),
  //#endregion spawnShell
  //#region getCpuUsage
  getCpuUsage: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getCpuUsage',
        tags: ['system'],
        summary: 'Returns the CPU usage in percent.',
      },
    })
    .input(z.object({ amount: z.number() }).optional())
    .output(
      z
        .object({
          time: z.number(),
          usage: z.number(),
          user: z.number(),
          nice: z.number(),
          system: z.number(),
          idle: z.number(),
          iowait: z.number(),
          irq: z.number(),
          softirq: z.number(),
          steal: z.number(),
        })
        .array()
    )
    .query(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      return getCpuUsage(input?.amount ?? 1);
    }),
  //#endregion getCpuUsage
  //#region getMemoryUsage
  getMemoryUsage: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getMemoryUsage',
        tags: ['system'],
        summary: 'Returns the memory usage',
      },
    })
    .input(z.void())
    .output(
      z.object({
        total: z.number().nullable(),
        free: z.number().nullable(),
        buffers: z.number().nullable(),
        cached: z.number().nullable(),
        available: z.number().nullable(),
      })
    )
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      const data = await fs.readFile('/proc/meminfo', 'utf8');

      // Reads the kB value from the file.
      // Input format example: "MemTotal:       16303032 kB"
      const getKbVal = (key: string) => {
        const match = data.match(new RegExp(`${key}:\\s+(\\d+)`));
        return match ? parseInt(match[1], 10) : 0;
      };

      const total = getKbVal('MemTotal');
      const available = getKbVal('MemAvailable');
      const free = getKbVal('MemFree');
      const buffers = getKbVal('Buffers');
      const cached = getKbVal('Cached');
      const toBytes = (kb: number) => kb * 1024;
      return {
        total: toBytes(total),
        free: toBytes(free),
        buffers: toBytes(buffers),
        cached: toBytes(cached),
        available: toBytes(available),
      };
    }),
  //#endregion getMemoryUsage
  //#region getNetworkInterfaces
  getNetworkInterfaces: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getNetworkInterfaces',
        tags: ['system'],
        summary: 'Returns network interfaces of the host.',
      },
    })
    .input(z.void())
    .output(zNetworkInterface.partial().array())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      const { stdout } = await execFileAsync('ip', ['-j', 'link']);

      const data = JSON.parse(stdout);

      const resultArray = [] as z.infer<typeof zNetworkInterface>[];
      for (const dataEntry of data) {
        const result = {} as z.infer<typeof zNetworkInterface>;
        result._raw = dataEntry;
        if (result._raw && typeof result._raw === 'object') {
          if (
            'ifindex' in result._raw &&
            typeof result._raw.ifindex === 'number'
          ) {
            result.ifindex = result._raw.ifindex;
            delete result._raw.ifindex;
          }
          if (
            'ifname' in result._raw &&
            typeof result._raw.ifname === 'string'
          ) {
            result.ifname = result._raw.ifname;
            delete result._raw.ifname;
          }
          // flags
          if ('mtu' in result._raw && typeof result._raw.mtu === 'number') {
            result.mtu = result._raw.mtu;
            delete result._raw.mtu;
          }
          if ('qdisc' in result._raw && typeof result._raw.qdisc === 'string') {
            result.qdisc = result._raw.qdisc;
            delete result._raw.qdisc;
          }
          // operstate
          if (
            'linkmode' in result._raw &&
            typeof result._raw.linkmode === 'string'
          ) {
            result.linkmode = result._raw.linkmode;
            delete result._raw.linkmode;
          }
          if ('group' in result._raw && typeof result._raw.group === 'string') {
            result.group = result._raw.group;
            delete result._raw.group;
          }
          if (
            'link_type' in result._raw &&
            typeof result._raw.link_type === 'string'
          ) {
            result.linkType = result._raw.link_type;
            delete result._raw.link_type;
          }
          if (
            'address' in result._raw &&
            typeof result._raw.address === 'string'
          ) {
            result.address = result._raw.address;
            delete result._raw.address;
          }
          if (
            'broadcast' in result._raw &&
            typeof result._raw.broadcast === 'string'
          ) {
            result.broadcast = result._raw.broadcast;
            delete result._raw.broadcast;
          }
          resultArray.push(result);
        }
      }
      return resultArray;
    }),
  //#endregion getNetworkInterfaces

  //#region isCommandAvailable
  isCommandAvailable: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/isCommandAvailable',
        tags: ['system'],
        summary:
          'Checks if one or more commands are available. Only commands' +
          ' used by the system are allowed. (virsh)',
      },
    })
    .input(z.object({ command: z.string() }))
    .output(z.boolean().nullable())
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      const x = input.command;
      const allowedCommands = [
        'virsh',
        'curl',
        'qemu-img',
        'osinfo-query',
        'networkctl',
        '/usr/bin/ovs-vsctl',
      ];
      if (allowedCommands.indexOf(x) < 0) return null;
      return isCommandAvailable(x);
    }),
  //#endregion isCommandAvailable

  //#region changeFeatures
  changeFeatures: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/system/changeFeatures',
        tags: ['system'],
        summary: 'Installs or removes hyparvisor features.',
      },
    })
    .input(
      z.object({
        add: z
          .string()
          .min(1)
          .max(50)
          .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Invalid feature name format')
          .array(),
        remove: z
          .string()
          .min(1)
          .max(50)
          .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Invalid feature name format')
          .array(),
      })
    )
    .output(z.string())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await refuseInSnapshot();
      const liveResponse = makeLiveResponse();

      (async () => {
        try {
          const libvirtWasInstalled = await isPackageInstalled('libvirt');
          const ovsWasInstalled = await isPackageInstalled('openvswitch');
          const kernelModulesHookWasInstalled = await isPackageInstalled(
            'kernel-modules-hook'
          );

          // A way back if the new packages break the system.
          if (input.add.length > 0 || input.remove.length > 0) {
            liveResponse.addChunk(`📸 Boot snapshot\n`);
            await snapshotBeforeChange((chunk) =>
              liveResponse.addChunk(chunk)
            );
          }

          for (const feature of input.remove) {
            liveResponse.addChunk(`\n❌️ Removing feature "${feature}."\n`);
            await removePackage(feature, {}, (chunk) =>
              liveResponse.addChunk(stripANSI(chunk))
            );
          }
          for (const feature of input.add) {
            liveResponse.addChunk(`\n📦 Installing feature "${feature}"\n`);
            await installFeature(feature, (chunk) =>
              liveResponse.addChunk(stripANSI(chunk))
            );
          }

          const runCommand = async (cmd: string[]) => {
            const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' });
            await forwardProc2Fnc(proc, (chunk) =>
              liveResponse.addChunk(chunk)
            );
            await proc.exited;
          };

          // Start and stop libvirt service if necessary
          const libvirtIsInstalled = await isPackageInstalled('libvirt');
          const ovsIsInstalled = await isPackageInstalled('openvswitch');
          const kernelModulesHookInstalled = await isPackageInstalled(
            'kernel-modules-hook'
          );

          if (
            libvirtWasInstalled != libvirtIsInstalled ||
            ovsWasInstalled != ovsIsInstalled
          )
            await runCommand(['sudo', 'systemctl', 'daemon-reload']);

          if (!ovsWasInstalled && ovsIsInstalled) {
            liveResponse.addChunk(`\n🚀 Starting ovs-vswitchd service.\n`);
            await runCommand([
              'sudo',
              'systemctl',
              'enable',
              '--now',
              'ovs-vswitchd',
            ]);
          }

          if (ovsWasInstalled && !ovsIsInstalled) {
            liveResponse.addChunk(`\n🔪 Stopping ovs-vswitchd service.\n`);
            await runCommand([
              'sudo',
              'systemctl',
              'disable',
              '--now',
              'ovs-vswitchd',
            ]);
          }

          if (!libvirtWasInstalled && libvirtIsInstalled) {
            liveResponse.addChunk(`\n🚀 Starting libvirtd service.\n`);
            // Start and enable libvirtd
            await runCommand([
              'sudo',
              'systemctl',
              'enable',
              '--now',
              'virtlogd.service',
              'libvirtd.service',
            ]);
          }
          if (libvirtWasInstalled && !libvirtIsInstalled) {
            liveResponse.addChunk(`\n🔪 Stopping libvirtd service.\n`);

            await runCommand([
              'sudo',
              'systemctl',
              'disable',
              '--now',
              'libvirtd.service',
              'libvirtd.socket',
              'libvirtd-ro.socket',
              'libvirtd-admin.socket',
            ]);
          }
          if (!kernelModulesHookWasInstalled && kernelModulesHookInstalled) {
            liveResponse.addChunk(
              `\n🚀 Starting linux-modules-cleanup.service.\n`
            );
            await runCommand([
              'sudo',
              'systemctl',
              'enable',
              '--now',
              'linux-modules-cleanup.service',
            ]);
          }
          if (kernelModulesHookWasInstalled && !kernelModulesHookInstalled) {
            liveResponse.addChunk(
              `\n🔪 Stopping linux-modules-cleanup.service.\n`
            );
            await runCommand([
              'sudo',
              'systemctl',
              'disable',
              '--now',
              'linux-modules-cleanup.service',
            ]);
          }

          liveResponse.addChunk(`\n✅️ Features changed.\n`);
        } catch (ex) {
          liveResponse.addChunk(
            `\n💣️ An exception occurred changing features! ${ex}\n`
          );
        } finally {
          liveResponse.done();
        }
      })();
      return liveResponse.getId();
    }),
  //#endregion installFeature
  //#region getFeatures
  getFeatures: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getFeatures',
        tags: ['system'],
        summary: 'Checks the system for available features.',
      },
    })
    .input(z.void())
    .output(zFeature.array())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);

      if (!(await nfs.exists(FEATURE_DIR))) return [];
      const dirs = await fs.readdir(FEATURE_DIR);
      const result = [] as z.infer<typeof zFeature>[];
      for (const dir of dirs) {
        const featurePath = path.join(FEATURE_DIR, dir);
        result.push(await readPkgbuild(path.join(featurePath, 'PKGBUILD')));
      }
      return result;
    }),
  //#endregion getFeatures
  //#region getLiveResponse
  getLiveResponse: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/system/getLiveResponse',
        tags: ['system'],
        summary: 'Returns the content of a live response',
      },
    })
    .input(z.object({ id: z.string() }))
    .output(z.object({ response: z.string(), done: z.boolean() }))
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return getLiveResponse(input.id);
    }),
  //#endregion getLiveResponse
  //#region listInterfaces
  listInterfaces: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/network/listInterfaces',
        tags: ['network'],
        summary:
          'Lists all available network interfaces and their mapping to OVS switches.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.array(zNetworkInterfaceInfo))
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return listNetworkInterfaces();
    }),
  //#endregion listInterfaces
  //#region createSwitch
  createSwitch: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/createSwitch',
        tags: ['network'],
        summary: 'Creates a new empty Open vSwitch bridge.',
        protect: true,
      },
    })
    .input(z.object({ bridgeName: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await createSwitch(input.bridgeName);
    }),
  //#endregion createSwitch
  //#region addInterfaceToSwitch
  addInterfaceToSwitch: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/addInterfaceToSwitch',
        tags: ['network'],
        summary: 'Adds an existing network interface to an OVS bridge.',
        protect: true,
      },
    })
    .input(z.object({ iface: z.string(), bridgeName: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await addInterfaceToSwitch(input.iface, input.bridgeName);
    }),
  //#endregion addInterfaceToSwitch
  //#region connectSwitches
  connectSwitches: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/connectSwitches',
        tags: ['network'],
        summary: 'Creates a patch link between two OVS bridges.',
        protect: true,
      },
    })
    .input(z.object({ bridgeA: z.string(), bridgeB: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await connectSwitches(input.bridgeA, input.bridgeB);
    }),
  //#endregion connectSwitches
  //#region disconnectSwitches
  disconnectSwitches: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/disconnectSwitches',
        tags: ['network'],
        summary: 'Removes the patch link between two OVS bridges.',
        protect: true,
      },
    })
    .input(z.object({ bridgeA: z.string(), bridgeB: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await disconnectSwitches(input.bridgeA, input.bridgeB);
    }),
  //#endregion disconnectSwitches
  //#region removeInterfaceFromSwitch
  removeInterfaceFromSwitch: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/removeInterfaceFromSwitch',
        tags: ['network'],
        summary: 'Removes a specific interface from an OVS bridge.',
        protect: true,
      },
    })
    .input(z.object({ iface: z.string(), bridgeName: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await removeInterfaceFromSwitch(input.iface, input.bridgeName);
    }),
  //#endregion removeInterfaceFromSwitch
  //#region removeSwitch
  removeSwitch: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/removeSwitch',
        tags: ['network'],
        summary:
          'Deletes an OVS bridge and cleanly removes its associated patch ports.',
        protect: true,
      },
    })
    .input(z.object({ bridgeName: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await removeSwitch(input.bridgeName);
    }),
  //#endregion removeSwitch
  //#region createSwitchForInterface
  createSwitchForInterface: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/createSwitchForInterface',
        tags: ['network'],
        summary:
          'Migrates a physical interface to a new OVS bridge by cloning its network config.',
        protect: true,
      },
    })
    .input(z.object({ iface: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await createSwitchForInterface(input.iface, (iface, action) => {
        const key = 'ovs-switch://' + iface;
        if (action === 'creating') db.insert(temporaries).values({ key }).run();
        if (action === 'persisted')
          db.delete(temporaries).where(eq(temporaries.key, key)).run();
        if (action === 'reverted')
          db.delete(temporaries).where(eq(temporaries.key, key)).run();
      });
    }),
  //#endregion createSwitchForInterface
  //#region removeSwitchForInterface
  removeSwitchForInterface: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/removeSwitchForInterface',
        tags: ['network'],
        summary:
          'Removes an OVS bridge created for a physical interface and restores the original network config.',
        protect: true,
      },
    })
    .input(z.object({ iface: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await removeSwitchForInterface(
        input.iface
        // Ignore right now. Maybe restore switch if no network connection
        // is possible after removal. But it usually worked before.
        // Why restoring?
      );
    }),
  //#endregion removeSwitchForInterface
  //#region persistSwitchForInterface
  persistSwitchForInterface: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/persistSwitchForInterface',
        tags: ['network'],
        summary: '...',
        protect: true,
      },
    })
    .input(z.object({ iface: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await persistSwitchForInterface(input.iface);
    }),
  //#endregion persistSwitchForInterface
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
  //#region listSwitches
  listSwitches: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/network/listSwitches',
        tags: ['network'],
        summary:
          'Returns a detailed list of all OVS bridges, their ports and links.',
        protect: true,
      },
    })
    .input(z.void())
    .output(
      z
        .object({
          name: z.string(),
          ports: z
            .object({
              name: z.string(),
              interfaces: z
                .object({
                  name: z.string(),
                  type: z.string(),
                  peer: z.string().optional(),
                })
                .array(),
            })
            .array(),
        })
        .array()
    )
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await listSwitches();
    }),
  //#endregion listSwitches
  //#region listSwitchPorts
  listSwitchPorts: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/network/listSwitchPorts',
        tags: ['network'],
        summary:
          'Lists the switches with their ports: host, network cards, links and VMs, enabled or disabled.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.array(switchInfo))
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await listSwitchPorts();
    }),
  //#endregion listSwitchPorts
  //#region setSwitchPortEnabled
  setSwitchPortEnabled: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/setSwitchPortEnabled',
        tags: ['network'],
        summary:
          'Enables or disables a port. A port the host depends on needs confirmed, and is enabled again after two minutes unless the change is kept.',
        protect: true,
      },
    })
    .input(
      z.object({
        bridge: z.string(),
        port: z.string(),
        enabled: z.boolean(),
        confirmed: z.boolean().default(false),
      })
    )
    .output(pendingChange.nullable())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return await portChange(() =>
        setPortEnabled(input.bridge, input.port, input.enabled, input.confirmed)
      );
    }),
  //#endregion setSwitchPortEnabled
  //#region addSwitchHostPort
  addSwitchHostPort: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/addSwitchHostPort',
        tags: ['network'],
        summary: 'Connects the host to a switch again.',
        protect: true,
      },
    })
    .input(z.object({ bridge: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await portChange(() => addHostPort(input.bridge));
    }),
  //#endregion addSwitchHostPort
  //#region removeSwitchHostPort
  removeSwitchHostPort: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/removeSwitchHostPort',
        tags: ['network'],
        summary:
          'Disconnects the host from a switch. Like disabling, a port the host depends on needs confirmed.',
        protect: true,
      },
    })
    .input(
      z.object({ bridge: z.string(), confirmed: z.boolean().default(false) })
    )
    .output(pendingChange.nullable())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return await portChange(() =>
        removeHostPort(input.bridge, input.confirmed)
      );
    }),
  //#endregion removeSwitchHostPort
  //#region removeSwitchLink
  removeSwitchLink: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/removeSwitchLink',
        tags: ['network'],
        summary:
          'Removes a link between two switches for good, enabled or disabled.',
        protect: true,
      },
    })
    .input(z.object({ bridge: z.string(), other: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await portChange(() => removeLink(input.bridge, input.other));
    }),
  //#endregion removeSwitchLink
  //#region listPendingSwitchChanges
  listPendingSwitchChanges: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/network/listPendingSwitchChanges',
        tags: ['network'],
        summary: 'Port changes that are taken back unless they are kept.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.array(pendingChange))
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return listPendingChanges();
    }),
  //#endregion listPendingSwitchChanges
  //#region keepSwitchChange
  keepSwitchChange: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/keepSwitchChange',
        tags: ['network'],
        summary: 'Keeps a port change that would be taken back otherwise.',
        protect: true,
      },
    })
    .input(z.object({ id: z.string() }))
    .output(z.boolean())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return keepChange(input.id);
    }),
  //#endregion keepSwitchChange
  //#region setInterfacePower
  setInterfacePower: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/network/setInterfacePower',
        tags: ['network'],
        summary:
          'Sets a network interface up or down. Returns true if the configuration file has been modified.',
        protect: true,
      },
    })
    .input(
      z.object({
        iface: z.string(),
        power: z.enum(['up', 'down']),
      })
    )
    .output(z.boolean())
    .mutation(async ({ input, ctx }) => {
      await fetchUserFromSession(ctx.session);
      return await setInterfacePower(input.iface, input.power);
    }),
  //#endregion setInterfacePower
});

function regexAt(str: string, r: RegExp, index: number = 1) {
  const match = str.match(r);
  if (!match) return null;
  return match.at(index) ?? null;
}

const FEATURE_PREFIX = `${pkgname}-feature-`;
const FEATURE_DIR = `/usr/share/${pkgname}/features`;
async function makeFeaturePackage(
  featureName: string,
  destinationDir: string,
  onData?: (chunk: string) => void
) {
  const featureBaseName = path.basename(featureName);
  if (!featureBaseName.startsWith(FEATURE_PREFIX))
    throw new Error(`Feature has to start with "${FEATURE_PREFIX}"`);

  const featureSourceDir = `${FEATURE_DIR}/${featureBaseName}`;
  const pkgbuildSrc = path.join(featureSourceDir, 'PKGBUILD');

  // Security check
  try {
    const realPath = await fs.realpath(pkgbuildSrc);
    if (!realPath.startsWith(FEATURE_DIR)) {
      throw new Error('Security violation: Path traversal detected!');
    }
  } catch (e) {
    console.error(
      `Feature '${featureName}'@'${pkgbuildSrc}' not found or invalid. ${e}`
    );
    throw new Error(`Feature '${featureName}' not found or invalid.`);
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hyparvisor-build-'));
  try {
    await fs.cp(featureSourceDir, tempDir, { recursive: true });

    const buildProc = Bun.spawn(['makepkg', '-sc', '--noconfirm'], {
      cwd: tempDir,
      env: {
        ...process.env,
        HOME: tempDir,
        PKGDEST: tempDir,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    //onData?.(`\nmakepkg ${featureName}\n`); // TODO. forward output instead
    const { stderr } = await forwardProc2Fnc(buildProc, onData, {
      returnFullStderr: true,
    });
    await buildProc.exited;

    if (buildProc.exitCode !== 0) {
      throw new Error(`Build failed: ${stderr}`);
    }

    const files = await fs.readdir(tempDir);
    const pkgFiles = files.filter((f) => f.endsWith('.pkg.tar.zst'));

    // Move is not ok here since we probably work in tempfs mount
    for (const pkgFile of pkgFiles)
      await fs.copyFile(
        path.join(tempDir, pkgFile),
        path.join(destinationDir, pkgFile)
      );

    return pkgFiles;
  } catch (err) {
    throw err;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function readPkgbuild(path: string) {
  const pkgbuild = await fs.readFile(path, 'utf-8');

  const pkgname =
    regexAt(pkgbuild, /^\s*pkgname\s*=\s*([^\n]+)$/m)?.trim() ?? '';
  const pkgdesc = JSON.parse(
    regexAt(pkgbuild, /^\s*pkgdesc\s*=\s*([^\n]+)$/m)?.trim() ?? '""'
  );
  const depends = (regexAt(pkgbuild, /^\s*depends\s*=\s*\(([^)]+)\)/m) ?? '')
    .split('\n')
    .map((x) => x.trim())
    .filter((x) => x != '')
    .map((x) => JSON.parse(x));

  const installed = await isPackageInstalled(pkgname);
  return { pkgname, pkgdesc, depends, installed };
}

async function makeFeaturePackageWithDependencies(
  featureName: string,
  destinationDir: string,
  onData?: (chunk: string) => void
) {
  let result = [] as string[];
  const pkgbuildSrc = `${FEATURE_DIR}/${featureName}/PKGBUILD`;

  const pkg = await readPkgbuild(pkgbuildSrc);

  for (const dep of pkg.depends.filter((x) => x.startsWith(FEATURE_PREFIX))) {
    result.push(
      ...(await makeFeaturePackageWithDependencies(dep, destinationDir, onData))
    );
  }
  result.push(
    ...(await makeFeaturePackage(featureName, destinationDir, onData))
  );

  for (const pkg of result) {
    const proc = Bun.spawn(
      [
        'repo-add',
        '/var/lib/hyparvisor/repo/hyparvisor-local.db.tar.gz',
        path.join(REPO_DIR, pkg),
      ],
      {
        cwd: REPO_DIR,
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, TERM: 'dumb', NO_COLOR: '1', CLICOLOR: '0' },
      }
    );
    await forwardProc2Fnc(proc, onData);
    await proc.exited;
  }
  await syncPackages({}, onData);

  return result;
}

const REPO_DIR = '/var/lib/hyparvisor/repo';
async function installFeature(
  featureName: string,
  onData?: (chunk: string) => void
) {
  // Ensure hyparvisor-local repository is available for pacman.
  if (!(await Bun.file(`${REPO_DIR}/hyparvisor-local.db`).exists())) {
    // Init database. Otherwise we won't be able to install stuff.
    const pkg = (
      await makeFeaturePackage('hyparvisor-feature-empty', REPO_DIR, onData)
    )[0];
    const proc = Bun.spawn(
      [
        'repo-add',
        `${REPO_DIR}/hyparvisor-local.db.tar.gz`,
        path.join(REPO_DIR, pkg),
      ],
      {
        cwd: REPO_DIR,
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, TERM: 'dumb', NO_COLOR: '1', CLICOLOR: '0' },
      }
    );
    await forwardProc2Fnc(proc, onData);
    await proc.exited;
  }
  await ensureRepoConfigured(onData);
  await syncPackages({}, onData);

  await makeFeaturePackageWithDependencies(featureName, REPO_DIR, onData);

  await installPackage(featureName, {}, onData);
}

export async function ensureRepoConfigured(onData?: (chunk: string) => void) {
  const proc = Bun.spawn(
    ['sudo', '/usr/lib/hyparvisor/scripts/manage-repo.sh', 'install'],
    {
      stdout: 'pipe',
      stderr: 'pipe',
    }
  );
  await forwardProc2Fnc(proc, onData);
  await proc.exited;

  if (proc.exitCode === 0) return true;
  if (proc.exitCode === 2) return false;
  throw new Error(`Failed to configure pacman repository! (${proc.exitCode})`);
}

// Port changes report their reason to the frontend, a needed confirmation
// as PRECONDITION_FAILED.
async function portChange<T>(action: () => Promise<T>) {
  try {
    return await action();
  } catch (exc) {
    if (exc instanceof TRPCError) throw exc;
    throw new TRPCError({
      code:
        exc instanceof ConfirmationRequired
          ? 'PRECONDITION_FAILED'
          : 'BAD_REQUEST',
      message: exc instanceof Error ? exc.message : String(exc),
      cause: exc,
    });
  }
}
