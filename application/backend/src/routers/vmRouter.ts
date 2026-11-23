import { TRPCError } from '@trpc/server';
import { trpc } from '../trpc.js';
import { string, z } from 'zod';
import { fetchUserFromSession } from '../trpcUtils.js';
import { parseXml } from '../xml/xml.js';
import bytes from 'bytes-iec';
import { withFile } from 'tmp-promise';
import { writeFile, readFile, stat } from 'fs/promises';
import {
  readVmDefinition,
  vmDefinition,
  vmState,
  writeVmDefinition,
} from '../models/vm.js';
import { hrtime } from 'node:process';
import {
  execFileAsync,
  instance,
  listAllVirtualMachines,
  parseTable,
} from '../virshManager.js';
import { db } from '../database/drizzle.js';
import { domainActions } from '../database/schema.js';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { convert } from '../utils.js';
import {
  networkDefinition,
  readNetworkDefinition,
  writeNetworkDefinition,
} from '../models/network.js';
import { allowedJwtAlgorithms, getJwtRuntimeSecret } from '../common.js';
import jwt from 'jsonwebtoken';
import { vncTarget, withVncListen } from '../system/vncListen.js';
import { getVncListen } from '../system/vncSettings.js';
import {
  allocation,
  getAllocation,
  listEvents,
  listPinnedVms,
  pin,
  pinnedVm,
  setPin,
  vmEvent,
} from '../system/vmOverview.js';
import { getVmMetrics, vmSample } from '../system/vmMetrics.js';
import { backupInfo, backupToken, getBackupInfo } from '../system/vmBackup.js';
import {
  checkRestore,
  getRestoreStatus,
  prepareRestore,
  restorePlan,
  restoreStatus,
} from '../system/vmRestore.js';

const vmInformation = z.object({
  id: z.number(),
  uuid: z.string(),
  osType: z.string(),
  state: vmState,
  cpus: z.number(),
  cpuTime: z.string(),
  maxMemory: z.number(),
  usedMemory: z.number(),
  persistent: z.boolean(),
  autostart: z.boolean(),
  managedSave: z.boolean(),
  securityModel: z.string(),
  securityDoi: z.string(),
});

const getMetricsResult = z.record(
  z.string(),
  z.object({
    state: vmState,
    stateSince: z.number(),
  })
);

export const vmRouter = trpc.router({
  //#region start
  start: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/start',
        tags: ['vm'],
        summary: 'Starts an instance of a virtual machine.',
        protect: true,
      },
    })
    .input(z.object({ name: string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('virsh', ['start', '--domain', input.name]);
    }),
  //#endregion
  //#region stop
  stop: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/stop',
        tags: ['vm'],
        summary:
          'Stops an instance of a virtual machine by shutting it down or destroying it.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string(), force: z.boolean().default(false) }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('virsh', [
        input.force ? 'destroy' : 'shutdown',
        '--domain',
        input.name,
      ]);
    }),
  //#endregion
  //#region pause
  pause: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/pause',
        tags: ['vm'],
        summary: 'Pauses an instance of a virtual machine.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('virsh', ['suspend', '--domain', input.name]);
    }),
  //#endregion
  //#region resume
  resume: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/resume',
        tags: ['vm'],
        summary: 'Resumes a paused instance of a virtual machine.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('virsh', ['resume', '--domain', input.name]);
    }),
  //#endregion
  //#region list
  list: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/list',
        tags: ['vm'],
        summary: 'Lists all instances of virtual machines.',
        protect: true,
      },
    })
    .input(z.void())
    .output(instance.array())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await listAllVirtualMachines();
    }),
  //#endregion
  //#region remove
  remove: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/remove',
        tags: ['vm'],
        summary: 'Removes a stopped virtual machine definition.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('virsh', ['undefine', '--domain', input.name]);
    }),
  //#endregion
  //#region rename
  rename: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/rename',
        tags: ['vm'],
        summary: 'Renames a virtual machine.',
        protect: true,
      },
    })
    .input(z.object({ oldName: z.string(), newName: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('virsh', [
        'domrename',
        '--domain',
        input.oldName,
        '--new-name',
        input.newName,
      ]);
    }),
  //#endregion
  //#region getInfo
  getInfo: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getInfo',
        tags: ['vm'],
        summary: 'Gets information about a virtual machine.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(vmInformation.partial())
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      const { stdout: response } = await execFileAsync('virsh', [
        'dominfo',
        '--domain',
        input.name,
      ]);

      const id = z
        .number()
        .optional()
        .catch(undefined)
        .parse(/Id:\s+(.*)\n/i.exec(response)?.[1] ?? ''); //<-- TODO: incorrect
      const uuid = /UUID:\s+(.*)\n/i.exec(response)?.[1] ?? '';
      const osType = /OS Type:\s+(.*)\n/i.exec(response)?.[1] ?? '';
      const state = /State:\s+(.*)\n/i.exec(response)?.[1] ?? '';
      const cpus = +(/CPU\(s\):\s+(.*)\n/i.exec(response)?.[1] ?? '');
      const cpuTime = /CPU time:\s+(.*)\n/i.exec(response)?.[1] ?? '';
      const maxMemory = (
        /Max memory:\s+(.*)\n/i.exec(response)?.[1] ?? ''
      ).trim();
      const usedMemory = (
        /Used memory:\s+(.*)\n/i.exec(response)?.[1] ?? ''
      ).trim();
      const persistent =
        (/Persistent:\s+(.*)\n/i.exec(response)?.[1] ?? '') === 'yes';
      const autostart =
        (/Autostart:\s+(.*)\n/i.exec(response)?.[1] ?? '') === 'enable';
      const managedSave =
        (/Managed save:\s+(.*)\n/i.exec(response)?.[1] ?? '') === 'yes';
      const securityModel =
        /Security model:\s+(.*)\n/i.exec(response)?.[1] ?? '';
      const securityDoi = /Security DOI:\s+(.*)\n/i.exec(response)?.[1] ?? '';
      return {
        id,
        name: input.name,
        uuid,
        osType,
        state: vmState.catch('undefined').parse(state),
        cpus,
        cpuTime,
        maxMemory: bytes.parse(maxMemory) ?? 0,
        usedMemory: bytes.parse(usedMemory) ?? 0,
        persistent,
        autostart,
        managedSave,
        securityModel,
        securityDoi,
      };
    }),
  //#endregion
  //#region getXml
  getXml: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getXml',
        tags: ['vm'],
        summary: 'Get the raw domain xml of the virtual machine.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(z.string())
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return await getDomainXml(input.name);
    }),
  //#endregion
  //#region setXml
  setXml: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/setXml',
        tags: ['vm'],
        summary: 'Sets the raw domain xml of the virtual machine.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string(), xml: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);

      const name = parseXml(input.xml, 'domain').name;
      if (name !== input.name)
        throw new TRPCError({
          code: 'METHOD_NOT_SUPPORTED',
          message: 'Renaming a VM this way is not allowed!',
        });

      await setDomainXml(input.xml);
    }),
  //#endregion
  //#region getDefinition
  getDefinition: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getDefinition',
        tags: ['vm'],
        summary:
          "Get the definition of the virtual machine. (As a JSON variant of libvirt's domain xml.)",
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(vmDefinition)
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return readVmDefinition(await getDomainXml(input.name));
    }),
  //#endregion
  //#region setDefinition
  setDefinition: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/setDefinition',
        tags: ['vm'],
        summary: 'Sets the definition of the virtual machine.',
        description:
          'Creates a VM without uuid, otherwise changes the VM with this uuid. Only the fields of the definition are changed, the rest of the domain XML is kept. Fields left out are removed. Devices are matched by their key, devices without key are added.',
        protect: true,
      },
    })
    .input(vmDefinition)
    .output(z.void())
    .mutation(async function ({ input: definition, ctx }) {
      await fetchUserFromSession(ctx.session);
      const existingXml = definition.uuid
        ? await getDomainXml(definition.uuid)
        : undefined;
      const xml = writeVmDefinition(definition, existingXml);
      // A new VM gets the VNC address of the host.
      await setDomainXml(
        existingXml ? xml : (withVncListen(xml, getVncListen()) ?? xml)
      );
    }),
  //#endregion
  //#region listOperatingSystems
  listOperatingSystems: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/listOperatingSystems',
        tags: ['vm'],
        summary: 'Lists all operating systems known to libosinfo.',
        protect: true,
      },
    })
    .input(z.void())
    .output(
      z
        .object({
          name: z.string(),
          version: z.string(),
          family: z.string(),
          releaseDate: z.string(),
          eolDate: z.string(),
          id: z.string(),
        })
        .array()
    )
    .query(async function () {
      const { stdout } = await execFileAsync('osinfo-query', [
        'os',
        '--fields=name,version,family,release-date,eol-date,id',
      ]);
      const result = [] as {
        name: string;
        version: string;
        family: string;
        releaseDate: string;
        eolDate: string;
        id: string;
      }[];
      const table = parseTable(stdout, /\s+\|\s/g);
      for (const row of table)
        result.push({
          name: row['Name'],
          version: row['Version'],
          family: row['Family'],
          releaseDate: row['Release date'],
          eolDate: row['End of life'],
          id: row['ID'],
        });
      return result;
    }),
  //#endregion
  //#region screenshot
  screenshot: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/screenshot',
        tags: ['vm'],
        summary: 'Gets a screenshot of the virtual machine.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(z.string())
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return await withFile(async function ({ path }) {
        await execFileAsync('virsh', [
          'screenshot',
          '--domain',
          input.name,
          '--file',
          path,
        ]);
        const content = await readFile(path);
        return 'data:image/png;base64,' + content.toString('base64');
      });
    }),
  //#endregion
  //#region getNetworks
  getNetworks: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getNetworks',
        tags: ['vm'],
        summary: 'Lists all networks known to libvirt.',
        protect: true,
      },
    })
    .input(z.void())
    .output(
      z
        .object({
          name: z.string(),
          uuid: z.string(),
          active: z.boolean(),
          autostart: z.boolean(),
          persistent: z.boolean(),
          bridge: z.string(),
        })
        .array()
    )
    .query(async function () {
      const { stdout } = await execFileAsync('virsh', [
        'net-list',
        '--all',
        '--uuid',
      ]);
      const uuids = stdout.split('\n').filter((x) => x.trim().length > 0);
      const result = uuids.map(async (uuid) => {
        const result = {
          uuid,
          name: '',
          active: false,
          autostart: false,
          persistent: false,
          bridge: '',
        };
        const { stdout } = await execFileAsync('virsh', [
          'net-info',
          '--network',
          uuid,
        ]);
        result.name = /^Name:\s+(.*)\n/im.exec(stdout)?.[1] ?? '';
        result.uuid = /^UUID:\s+(.*)\n/im.exec(stdout)?.[1] ?? '';
        result.active =
          (/^Active:\s+(.*)\n/im.exec(stdout)?.[1] ?? '') === 'yes';
        result.persistent =
          (/^Persistent:\s+(.*)\n/im.exec(stdout)?.[1] ?? '') === 'yes';
        result.autostart =
          (/^Autostart:\s+(.*)\n/im.exec(stdout)?.[1] ?? '') === 'yes';
        result.bridge = /^Bridge:\s+(.*)\n/im.exec(stdout)?.[1] ?? '';
        return result;
      });
      return await Promise.all(result);
    }),
  //#endregion
  //#region getStats
  getStats: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getStats',
        tags: ['vm'],
        summary: 'Gets statistics about the virtual machine.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(
      z.object({
        cpu: z.object({
          cpu: z.number(),
          user: z.number(),
          system: z.number(),
        }),
        memory: z.object({
          actual: z.number().nullable(),
          swapIn: z.number().nullable(),
          swapOut: z.number().nullable(),
          majorFault: z.number().nullable(),
          minorFault: z.number().nullable(),
          unused: z.number().nullable(),
          available: z.number().nullable(),
          usable: z.number().nullable(),
          lastUpdate: z.number().nullable(),
          diskCaches: z.number().nullable(),
          hugetlbPgalloc: z.number().nullable(),
          hugetlbpgfail: z.number().nullable(),
          rss: z.number().nullable(),
        }),
      })
    )
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      const memStat = await readMemStat(input.name);
      const cpuStat = await readCpuUsage(input.name);
      return {
        memory: {
          actual: memStat.actual ?? null,
          swapIn: memStat.swap_in ?? null,
          swapOut: memStat.swap_out ?? null,
          majorFault: memStat.major_fault ?? null,
          minorFault: memStat.minor_fault ?? null,
          unused: memStat.unused ?? null,
          available: memStat.available ?? null,
          usable: memStat.usable ?? null,
          lastUpdate: memStat.last_update ?? null,
          diskCaches: memStat.disk_caches ?? null,
          hugetlbPgalloc: memStat.hugetlb_pgalloc ?? null,
          hugetlbpgfail: memStat.hugetlb_pgfail ?? null,
          rss: memStat.rss ?? null,
        },
        cpu: {
          cpu: cpuStat.cpu ?? null,
          user: cpuStat.user ?? null,
          system: cpuStat.system ?? null,
        },
      };
    }),
  //#endregion
  //#region getMetrics
  getMetrics: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getMetrics',
        tags: ['vm'],
        summary: 'Gets the actions of the virtual machine.',
        protect: true,
      },
    })
    .input(
      z.object({
        names: z.string().optional(),
        name: z.string().optional(),
        _cpuHistory: z.number().optional(),
        _memoryHistory: z.number().optional(),
      })
    )
    .output(getMetricsResult)
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      const names = convert(
        input.names,
        (x) => z.string().array().parse(JSON.parse(x!)),
        (x) => x !== '' && x !== null && x !== undefined
      ) ?? [input.name ?? ''];
      const result = {} as z.infer<typeof getMetricsResult>;
      for (const name of names) {
        const lastStateAction = db
          .select()
          .from(domainActions)
          .where(
            and(
              eq(domainActions.domain, name),
              inArray(domainActions.action, ['shut off', 'running', 'paused'])
            )
          )
          .orderBy(desc(domainActions.timestamp))
          .limit(1)
          .all()?.[0];
        result[name] = {
          state: vmState.parse(lastStateAction?.action ?? 'undefined'),
          stateSince: lastStateAction?.timestamp?.getTime() ?? 0,
        };
        //TODO: Get CPU usage for the requested time period.
        //TODO: get Memory usage for the requested time period.
      }
      return result;
    }),
  //#endregion getMetrics
  //#region getNetworkDefinition
  getNetworkDefinition: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getNetworkDefinition',
        tags: ['vm'],
        summary: 'Gets a defined virtual network.',
        protect: true,
      },
    })
    .input(
      z.object({ name: z.string().optional(), uuid: z.string().optional() })
    )
    .output(networkDefinition)
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return readNetworkDefinition(
        await getNetworkXml(input.uuid ?? input.name ?? '')
      );
    }),
  //#endregion getNetworkDefinition
  //#region setNetworkDefinition
  setNetworkDefinition: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/setNetworkDefinition',
        tags: ['vm'],
        summary: 'Sets a virtual network.',
        description:
          'Creates a network without uuid, otherwise changes the network with this uuid. Only the fields of the definition are changed, the rest of the network XML is kept. Fields left out are removed.',
        protect: true,
      },
    })
    .input(networkDefinition)
    .output(z.string())
    .mutation(async function ({ input: definition, ctx }) {
      await fetchUserFromSession(ctx.session);
      const existingXml = definition.uuid
        ? await getNetworkXml(definition.uuid)
        : undefined;
      await setNetworkXml(writeNetworkDefinition(definition, existingXml));

      if (definition.uuid) return definition.uuid;
      const { stdout } = await execFileAsync('virsh', [
        'net-uuid',
        '--network',
        definition.name ?? '',
      ]);
      return stdout.trim();
    }),
  //#endregion setNetworkDefinition
  //#region removeNetwork
  removeNetwork: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/setNetwork',
        tags: ['vm'],
        summary: 'Removes virtual network.',
        protect: true,
      },
    })
    .input(z.object({ uuid: z.string() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('virsh', ['net-undefine', '--network', input.uuid]);
    }),
  //#endregion setNetworkDefinition
  //#region setNetworkAutostart
  setNetworkAutostart: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/setNetworkAutostart',
        tags: ['vm'],
        summary: 'Changes autostart of a network',
        protect: true,
      },
    })
    .input(z.object({ uuid: z.string(), autostart: z.boolean() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('virsh', [
        'net-autostart',
        '--network',
        input.uuid,
        ...(input.autostart ? [] : ['--disable']),
      ]);
    }),
  //#endregion setNetworkAutostart
  //#region startNetwork
  startNetwork: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/startNetwork',
        tags: ['vm'],
        summary: 'Changes autostart of a network',
        protect: true,
      },
    })
    .input(z.object({ uuid: z.string(), start: z.boolean().optional() }))
    .output(z.void())
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      await execFileAsync('virsh', [
        input.start ?? true ? 'net-start' : 'net-destroy',
        '--network',
        input.uuid,
      ]);
    }),
  //#endregion startNetwork
  //#region getVncToken
  getVncToken: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getVncToken',
        tags: ['vm'],
        summary: 'Generates a JWT to access the VNC display of a running VM.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(z.string())
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      // The port is only known while the VM runs, with autoport it changes
      // on every start.
      const { stdout } = await execFileAsync('virsh', [
        'vncdisplay',
        '--domain',
        input.name,
      ]);
      // Where the display listens, see the VNC setting of the host.
      const target = vncTarget(stdout);
      if (!target)
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `${input.name} has no VNC display.`,
        });
      return jwt.sign(target, getJwtRuntimeSecret(), {
        algorithm: allowedJwtAlgorithms[0],
        expiresIn: '60s',
      });
    }),
  //#endregion getVncToken
  //#region listPinned
  listPinned: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/listPinned',
        tags: ['vm'],
        summary:
          'The VMs pinned to the dashboard, important ones first, with state, system, size, addresses and last backup.',
        protect: true,
      },
    })
    .input(z.void())
    .output(pinnedVm.array())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return listPinnedVms();
    }),
  //#endregion listPinned
  //#region setPin
  setPin: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/setPin',
        tags: ['vm'],
        summary:
          'Pins a VM to the dashboard ("pinned" in the list, "important" in full) or unpins it (null).',
        protect: true,
      },
    })
    .input(z.object({ name: z.string(), pin: pin.nullable() }))
    .output(z.void())
    .mutation(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      await setPin(input.name, input.pin);
    }),
  //#endregion setPin
  //#region getMetricsHistory
  getMetricsHistory: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getMetricsHistory',
        tags: ['vm'],
        summary:
          'CPU, memory, disk and network of running VMs, sampled every 5 seconds for the last hour.',
        description:
          'Pass the time of the last sample you have as `since` to get only newer ones.',
        protect: true,
      },
    })
    .input(
      z.object({
        // A JSON list of names, as a GET parameter cannot be a list.
        names: z.string(),
        since: z.number().optional(),
      })
    )
    .output(z.record(z.string(), vmSample.array()))
    .query(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      let names: string[];
      try {
        names = z.string().array().parse(JSON.parse(input.names));
      } catch {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'names must be a JSON list of VM names.',
        });
      }
      return getVmMetrics(names, input.since);
    }),
  //#endregion getMetricsHistory
  //#region getAllocation
  getAllocation: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getAllocation',
        tags: ['vm'],
        summary: 'The vCPUs and memory given to the running and paused VMs.',
        protect: true,
      },
    })
    .input(z.void())
    .output(allocation)
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return getAllocation();
    }),
  //#endregion getAllocation
  //#region listEvents
  listEvents: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/listEvents',
        tags: ['vm'],
        summary:
          'What happened to the VMs since a time: started, stopped, paused and backed up. Newest first, at most 50.',
        protect: true,
      },
    })
    .input(z.object({ since: z.number() }))
    .output(vmEvent.array())
    .query(async function ({ ctx, input }) {
      await fetchUserFromSession(ctx.session);
      return listEvents(input.since);
    }),
  //#endregion listEvents
  //#region isKvmAvailable
  isKvmAvailable: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/isKvmAvailable',
        tags: ['vm'],
        summary:
          'Whether the host has hardware virtualization (/dev/kvm). Without it, VMs can only be emulated by QEMU.',
        protect: true,
      },
    })
    .input(z.void())
    .output(z.boolean())
    .query(async function ({ ctx }) {
      await fetchUserFromSession(ctx.session);
      return await stat('/dev/kvm').then(
        (x) => x.isCharacterDevice(),
        () => false
      );
    }),
  //#endregion isKvmAvailable
  //#region getBackupInfo
  getBackupInfo: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getBackupInfo',
        tags: ['vm'],
        summary: 'Lists the files a backup of the VM would contain.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string() }))
    .output(backupInfo)
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return await getBackupInfo(input.name);
    }),
  //#endregion getBackupInfo
  //#region getBackupUrl
  getBackupUrl: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getBackupUrl',
        tags: ['vm'],
        summary:
          'Returns a link to download a backup of a shut off VM as ZIP file, valid for a minute.',
        protect: true,
      },
    })
    .input(z.object({ name: z.string(), includeIsos: z.boolean() }))
    .output(z.string())
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      const info = await getBackupInfo(input.name);
      if (info.state !== 'shut off')
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `${input.name} has to be shut off for a backup.`,
        });
      return (
        '/api/vm/backup/' +
        encodeURIComponent(backupToken(input.name, input.includeIsos))
      );
    }),
  //#endregion getBackupUrl
  //#region checkRestore
  checkRestore: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/checkRestore',
        tags: ['vm'],
        summary:
          'Says what restoring a backup would do, from its manifest.json and domain.xml.',
        protect: true,
      },
    })
    .input(z.object({ manifest: z.string(), xml: z.string() }))
    .output(restorePlan)
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return await badRequestOnError(() =>
        checkRestore(input.manifest, input.xml)
      );
    }),
  //#endregion checkRestore
  //#region prepareRestore
  prepareRestore: trpc.procedure
    .meta({
      openapi: {
        method: 'POST',
        path: '/vm/prepareRestore',
        tags: ['vm'],
        summary:
          'Checks a restore again and returns the URL to upload the ZIP file to, with POST.',
        protect: true,
      },
    })
    .input(z.object({ manifest: z.string(), xml: z.string() }))
    .output(z.object({ id: z.string(), url: z.string() }))
    .mutation(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      const id = await badRequestOnError(() =>
        prepareRestore(input.manifest, input.xml)
      );
      return { id, url: '/api/vm/restore/' + encodeURIComponent(id) };
    }),
  //#endregion prepareRestore
  //#region getRestoreStatus
  getRestoreStatus: trpc.procedure
    .meta({
      openapi: {
        method: 'GET',
        path: '/vm/getRestoreStatus',
        tags: ['vm'],
        summary: 'Whether the upload of a restore has finished or failed.',
        protect: true,
      },
    })
    .input(z.object({ id: z.string() }))
    .output(restoreStatus.nullable())
    .query(async function ({ input, ctx }) {
      await fetchUserFromSession(ctx.session);
      return getRestoreStatus(input.id);
    }),
  //#endregion getRestoreStatus
});

// The message of a failed check reaches the frontend.
async function badRequestOnError<T>(action: () => Promise<T>) {
  try {
    return await action();
  } catch (exc) {
    if (exc instanceof TRPCError) throw exc;
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: exc instanceof Error ? exc.message : String(exc),
      cause: exc,
    });
  }
}

// The persistent configuration, without the state of a running VM like
// assigned ports or tap devices.
async function getDomainXml(vm: string) {
  const { stdout: xml } = await execFileAsync('virsh', [
    'dumpxml',
    '--inactive',
    '--domain',
    vm,
  ]);
  return xml;
}
// What virsh reports, e.g. "error: XML error: ...", instead of the XML.
function virshMessage(exc: unknown) {
  const stderr = (exc as { stderr?: unknown })?.stderr;
  if (typeof stderr === 'string' && stderr.trim()) return stderr.trim();
  return exc instanceof Error ? exc.message : String(exc);
}

async function defineXml(command: 'define' | 'net-define', xml: string) {
  try {
    await withFile(async function ({ path }) {
      await writeFile(path, xml);
      await execFileAsync('virsh', [command, '--file', path]);
    });
  } catch (exc) {
    // The XML goes to the log, the frontend gets the reason.
    console.error(`virsh ${command} failed:`, virshMessage(exc), '\n' + xml);
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: virshMessage(exc),
      cause: exc,
    });
  }
}

async function setDomainXml(xml: string) {
  await defineXml('define', xml);
}

// The persistent configuration, without the state of an active network.
async function getNetworkXml(network: string) {
  const { stdout: xml } = await execFileAsync('virsh', [
    'net-dumpxml',
    '--inactive',
    '--network',
    network,
  ]);
  return xml;
}

async function setNetworkXml(xml: string) {
  await defineXml('net-define', xml);
}

async function readMemStat(domain: string) {
  const { stdout } = await execFileAsync('virsh', [
    'dommemstat',
    '--domain',
    domain,
  ]);
  const result: Record<string, number> = {};
  const regex = /(\w+) ([0-9\.]+)/gm;
  let regexRes: RegExpExecArray | null;
  while ((regexRes = regex.exec(stdout))) result[regexRes[1]] = +regexRes[2];
  return result;
}
async function readCpuStat(domain: string) {
  const { stdout } = await execFileAsync('virsh', [
    'cpu-stats',
    '--domain',
    domain,
    '--total',
  ]);
  const time = hrtime.bigint();
  const result: Record<string, number | bigint> = { time };
  let regexRes: RegExpExecArray | null;
  const regex = /\s*(\w+)\s+([0-9\.]+) seconds/gm;
  while ((regexRes = regex.exec(stdout))) result[regexRes[1]] = +regexRes[2];
  return result;
}

async function getVcpuCount(domain: string) {
  const { stdout } = await execFileAsync('virsh', [
    'vcpucount',
    '--domain',
    domain,
  ]);
  const result = {
    maxLive: null as number | null,
    currentLive: null as number | null,
    maxConfig: null as number | null,
    currentConfig: null as number | null,
  };

  const regex = /\s*(max(?:imum)?|current)\s+(config|live)\s+(\d+)/gm;
  let regexRes: RegExpExecArray | null;
  while ((regexRes = regex.exec(stdout))) {
    if (regexRes[1].startsWith('max') && regexRes[2] == 'config')
      result['maxConfig'] = +regexRes[3];
    else if (regexRes[1].startsWith('max') && regexRes[2] == 'live')
      result['maxLive'] = +regexRes[3];
    else if (regexRes[1] == 'current' && regexRes[2] == 'config')
      result['currentConfig'] = +regexRes[3];
    else if (regexRes[1] == 'current' && regexRes[2] == 'live')
      result['currentLive'] = +regexRes[3];
  }
  return result;
}
async function getHostCpuCount() {
  const { stdout } = await execFileAsync('lscpu');
  const result = {
    sockets: 0,
    cores: 0,
    threads: 0,
  };
  const regex = /^\s*([a-zA-Z0-9_ ()\-]+):\s+(\d+)$/gm;
  let regexRes: RegExpExecArray | null;
  while ((regexRes = regex.exec(stdout))) {
    const key = regexRes[1].toLowerCase();
    const value = +regexRes[2];
    if (key == 'socket(s)') result.sockets = value;
    else if (key == 'core(s) per socket') result.cores = value;
    else if (key == 'thread(s) per core') result.threads = value;
  }
  return result;
}

async function readCpuUsage(domain: string) {
  //NOTE: vCpuCount is actually not required anymore.
  const vCpuCount = (await getVcpuCount(domain)).currentLive ?? 0;
  if (!vCpuCount) return { total: 0, user: 0, system: 0 };

  const v1 = await readCpuStat(domain);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const v2 = await readCpuStat(domain);

  const distance =
    Number((v2.time as bigint) - (v1.time as bigint)) / 1000000000;

  const hostCpuCountResult = await getHostCpuCount();
  const hostCpuCount =
    hostCpuCountResult.cores *
    hostCpuCountResult.threads *
    hostCpuCountResult.sockets;

  const result: Record<string, number> = {};

  new Set([...Object.keys(v1), ...Object.keys(v2)]).forEach((key) => {
    if (!(key in v1)) return;
    if (!(key in v2)) return;
    const a = v1[key];
    const b = v2[key];
    if (typeof a === 'bigint') return;
    if (typeof b === 'bigint') return;
    const newKey = key.endsWith('_time')
      ? key.substring(0, key.length - '_time'.length)
      : key;
    result[newKey] = ((b - a) / hostCpuCount / distance) * 100;
  });

  return result;
}
