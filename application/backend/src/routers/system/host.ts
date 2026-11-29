import { execSync } from 'child_process';
import { trpc } from '../../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession } from '../../trpcUtils.js';
import { TRPCError } from '@trpc/server';
import { isCommandAvailable } from '../../utils.js';
import fs from 'fs/promises';
import os from 'node:os';
import { getCpuUsage } from '../../system/cpuMonitor.js';
import { getLiveResponse } from '../../liveResponse.js';
import {
  bootMessages,
  collectMessages,
  diskMessages,
  message,
  rebootMessages,
  storageMessages,
  updateFailedMessages,
  updateMessages,
  updateServerMessages,
  vmMessages,
} from '../../system/messages.js';
import { execFileAsync } from './common.js';
import { getUpdateSummary } from './update.js';

// Information about the host, its load and messages, and the terminal.

let webSocketShellRequestToken: ((timeoutMs: number) => string) | null = null;
export function setWebSocketShellRequestTokenFunction(
  fnc: typeof webSocketShellRequestToken
) {
  webSocketShellRequestToken = fnc;
}


export const hostRouter = trpc.router({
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
        updateServerMessages,
        diskMessages,
        storageMessages,
        vmMessages,
      ]);
    }),
  //#endregion getMessages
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
});
