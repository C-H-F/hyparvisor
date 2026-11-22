import { trpc } from '../../trpc.js';
import { z } from 'zod';
import { fetchUserFromSession } from '../../trpcUtils.js';
import { TRPCError } from '@trpc/server';
import {
  addInterfaceToSwitch,
  connectSwitches,
  createSwitch,
  createSwitchForInterface,
  disconnectSwitches,
  listNetworkInterfaces,
  listSwitches,
  persistSwitchForInterface,
  removeInterfaceFromSwitch,
  removeSwitch,
  removeSwitchForInterface,
  setInterfacePower,
  zNetworkInterfaceInfo,
} from '../../system/networkManager.js';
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
} from '../../system/switchPorts.js';
import { db } from '../../database/drizzle.js';
import { temporaries } from '../../database/schema.js';
import { eq } from 'drizzle-orm';
import { execFileAsync } from './common.js';

// Network interfaces and virtual switches.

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


export const networkRouter = trpc.router({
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
