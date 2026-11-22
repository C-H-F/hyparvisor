import { z } from 'zod';
import { forwardProc2Fnc } from '../utils.js';
import { execFileAsync } from '../virshManager.js';
import { parseXml, type XmlNode } from '../xml/xml.js';
import {
  connectSwitches,
  getInterfaceState,
  networkInterfaceIsPhysical,
  setInterfacePower,
} from './networkManager.js';

// The ports of the virtual switches as the web interface shows them: the
// host, physical network cards, links to other switches and VMs. A port can
// be disabled and enabled again. Open vSwitch has no disabled ports, so a
// disabled link or network card is deleted and remembered in the
// external_ids of its switch, where it goes away with the switch. A VM keeps
// its port in its own configuration, with the link state "down".
//
// The host port is the internal interface named like the switch. Open
// vSwitch cannot delete it, so "removed" is remembered as well.

// ovs-vsctl as root, limited to bridges, ports and interfaces.
const OVS_VSCTL = '/usr/lib/hyparvisor/scripts/ovs.sh';
const TIMEOUT = '--timeout=5';
const OFF_LINK = 'hyparvisor-off-link-';
const OFF_PORT = 'hyparvisor-off-port-';
const HOST = 'hyparvisor-host';

export const switchPort = z.object({
  // Identifies the port in actions, e.g. "switch:br-lan" or "vm:web:52:54:…".
  id: z.string(),
  kind: z.enum(['host', 'physical', 'switch', 'vm', 'other']),
  // The other switch, network card, VM or port name.
  name: z.string(),
  enabled: z.boolean(),
  // Disabling the port may cut the host's own network connection.
  critical: z.boolean(),
  // The host's addresses on this switch.
  addresses: z.array(z.string()).optional(),
  // For VM ports.
  mac: z.string().optional(),
  running: z.boolean().optional(),
});
export type SwitchPort = z.infer<typeof switchPort>;

export const switchInfo = z.object({
  name: z.string(),
  ports: z.array(switchPort),
  // The host port is removed and can be added again.
  hostRemoved: z.boolean(),
});
export type SwitchInfo = z.infer<typeof switchInfo>;

//#region Reading

// What `ovs-vsctl --format=json list <table>` returns.
type OvsTable = { headings: string[]; data: unknown[][] };

const ovsSet = (value: unknown): unknown[] =>
  Array.isArray(value) && value[0] === 'set'
    ? (value[1] as unknown[])
    : value == null
    ? []
    : [value];
const ovsUuid = (value: unknown) =>
  Array.isArray(value) && value[0] === 'uuid' ? String(value[1]) : '';
const ovsMap = (value: unknown): Record<string, string> =>
  Array.isArray(value) && value[0] === 'map'
    ? Object.fromEntries(value[1] as [string, string][])
    : {};

function rows(table: OvsTable) {
  return table.data.map((row) =>
    Object.fromEntries(table.headings.map((h, i) => [h, row[i]]))
  );
}

// A network interface of a VM, from its inactive configuration.
export type VmInterface = {
  vm: string;
  mac: string;
  // The switch it is connected to.
  bridge: string;
  enabled: boolean;
  running: boolean;
};

export type TopologyInput = {
  bridges: OvsTable;
  ports: OvsTable;
  interfaces: OvsTable;
  // Global addresses of the host, by interface.
  addresses: Record<string, string[]>;
  // Link state of the host ports, by switch name.
  hostUp: Record<string, boolean>;
  physical: Set<string>;
  // Network interfaces that exist on the host.
  existing: Set<string>;
  vmInterfaces: VmInterface[];
};

// external_ids entries whose partner is gone, to delete.
export type StaleEntry = { bridge: string; key: string };

export function switchTopology(input: TopologyInput) {
  const interfaces = new Map(
    rows(input.interfaces).map((x) => [ovsUuid(x._uuid), x])
  );
  const ports = new Map(rows(input.ports).map((x) => [ovsUuid(x._uuid), x]));
  const bridges = rows(input.bridges);
  const bridgeNames = new Set(bridges.map((x) => String(x.name)));

  // Which switch a port belongs to, to follow patch links.
  const bridgeOfPort = new Map<string, string>();
  for (const bridge of bridges)
    for (const uuid of ovsSet(bridge.ports)) {
      const port = ports.get(ovsUuid(uuid));
      if (port) bridgeOfPort.set(String(port.name), String(bridge.name));
    }

  const stale: StaleEntry[] = [];
  const switches: SwitchInfo[] = [];
  for (const bridge of bridges) {
    const name = String(bridge.name);
    const ids = ovsMap(bridge.external_ids);
    const hostAddresses = input.addresses[name] ?? [];
    // The host reaches the network through this switch.
    const uplink = hostAddresses.length > 0;
    const result: SwitchPort[] = [];
    const vmMacs = new Set<string>();

    for (const uuid of ovsSet(bridge.ports)) {
      const port = ports.get(ovsUuid(uuid));
      if (!port) continue;
      for (const ifaceUuid of ovsSet(port.interfaces)) {
        const iface = interfaces.get(ovsUuid(ifaceUuid));
        if (!iface) continue;
        const ifaceName = String(iface.name);
        const type = String(iface.type);
        if (type === 'internal' && ifaceName === name) continue;
        if (type === 'patch') {
          const peer = ovsMap(iface.options).peer;
          const other = peer ? bridgeOfPort.get(peer) : undefined;
          result.push({
            id: 'switch:' + (other ?? ifaceName),
            kind: 'switch',
            name: other ?? ifaceName,
            enabled: true,
            critical: false,
          });
          continue;
        }
        const mac = ovsMap(iface.external_ids)['attached-mac'];
        if (mac) {
          // Running VMs are listed from their configuration below.
          vmMacs.add(mac.toLowerCase());
          continue;
        }
        const physical = input.physical.has(ifaceName);
        result.push({
          id: (physical ? 'physical:' : 'other:') + ifaceName,
          kind: physical ? 'physical' : 'other',
          name: ifaceName,
          enabled: true,
          critical: physical && uplink,
        });
      }
    }

    for (const [key, value] of Object.entries(ids)) {
      if (key.startsWith(OFF_LINK)) {
        const other = key.substring(OFF_LINK.length);
        if (!bridgeNames.has(other) || value !== 'true') {
          stale.push({ bridge: name, key });
          continue;
        }
        result.push({
          id: 'switch:' + other,
          kind: 'switch',
          name: other,
          enabled: false,
          critical: false,
        });
      } else if (key.startsWith(OFF_PORT)) {
        const iface = key.substring(OFF_PORT.length);
        if (!input.existing.has(iface) || bridgeOfPort.has(iface)) {
          stale.push({ bridge: name, key });
          continue;
        }
        result.push({
          id: 'physical:' + iface,
          kind: 'physical',
          name: iface,
          enabled: false,
          critical: false,
        });
      }
    }

    for (const x of input.vmInterfaces)
      if (x.bridge === name)
        result.push({
          id: `vm:${x.vm}:${x.mac}`,
          kind: 'vm',
          name: x.vm,
          enabled: x.enabled,
          critical: false,
          mac: x.mac,
          running: x.running,
        });

    const hostRemoved = ids[HOST] === 'removed';
    if (!hostRemoved)
      result.unshift({
        id: 'host',
        kind: 'host',
        name: 'Host',
        enabled: input.hostUp[name] ?? false,
        critical: uplink,
        addresses: hostAddresses,
      });

    // A port keeps its place when it is disabled and enabled again.
    const order = ['host', 'switch', 'physical', 'vm', 'other'];
    result.sort(
      (a, b) =>
        order.indexOf(a.kind) - order.indexOf(b.kind) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id)
    );
    switches.push({ name, ports: result, hostRemoved });
  }
  return { switches, stale };
}

async function ovsJson(table: string, columns: string): Promise<OvsTable> {
  const proc = Bun.spawn(
    [
      'sudo',
      '-n',
      OVS_VSCTL,
      TIMEOUT,
      '--format=json',
      `--columns=${columns}`,
      'list',
      table,
    ],
    { stdout: 'pipe', stderr: 'pipe' }
  );
  const { stdout } = await forwardProc2Fnc(proc, null, {
    returnFullStdout: true,
  });
  if ((await proc.exited) !== 0 || !stdout.trim())
    return { headings: [], data: [] };
  return JSON.parse(stdout) as OvsTable;
}

async function hostAddresses() {
  const result: Record<string, string[]> = {};
  try {
    const { stdout } = await execFileAsync('ip', ['-j', 'addr', 'show']);
    for (const link of JSON.parse(stdout) as {
      ifname: string;
      addr_info?: { local: string; prefixlen: number; scope: string }[];
    }[])
      result[link.ifname] = (link.addr_info ?? [])
        .filter((x) => x.scope === 'global')
        .map((x) => `${x.local}/${x.prefixlen}`);
  } catch {}
  return result;
}

async function virshText(args: string[]) {
  return (await execFileAsync('virsh', args)).stdout;
}

// The interfaces of all VMs that are connected to a switch, directly or
// through a libvirt network of a switch.
async function vmInterfaces(): Promise<VmInterface[]> {
  let names: string[];
  let running: Set<string>;
  try {
    names = (await virshText(['list', '--all', '--name']))
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    running = new Set(
      (await virshText(['list', '--name']))
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
    );
  } catch {
    return [];
  }
  const networkBridges = new Map<string, string>();
  try {
    for (const net of (await virshText(['net-list', '--all', '--name']))
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean)) {
      const node = parseXml(await virshText(['net-dumpxml', net]), 'network');
      const bridge = (node.bridge as XmlNode | undefined)?.['@name'];
      if (typeof bridge === 'string') networkBridges.set(net, bridge);
    }
  } catch {}

  const result: VmInterface[] = [];
  for (const vm of names) {
    let node: XmlNode;
    try {
      node = parseXml(
        await virshText(['dumpxml', '--inactive', '--domain', vm]),
        'domain'
      );
    } catch {
      continue;
    }
    const devices = (node.devices ?? {}) as XmlNode;
    const list = Array.isArray(devices.interface)
      ? devices.interface
      : devices.interface
      ? [devices.interface]
      : [];
    for (const x of list as XmlNode[]) {
      const source = (x.source ?? {}) as XmlNode;
      const bridge =
        x['@type'] === 'network'
          ? networkBridges.get(String(source['@network']))
          : x['@type'] === 'bridge'
          ? String(source['@bridge'] ?? '')
          : undefined;
      const mac = (x.mac as XmlNode | undefined)?.['@address'];
      if (!bridge || typeof mac !== 'string') continue;
      const link = (x.link as XmlNode | undefined)?.['@state'];
      result.push({
        vm,
        mac: mac.toLowerCase(),
        bridge,
        enabled: link !== 'down',
        running: running.has(vm),
      });
    }
  }
  return result;
}

export async function listSwitchPorts() {
  const [bridges, ports, interfaces, addresses, vms] = await Promise.all([
    ovsJson('Bridge', '_uuid,name,ports,external_ids'),
    ovsJson('Port', '_uuid,name,interfaces'),
    ovsJson('Interface', '_uuid,name,type,options,external_ids'),
    hostAddresses(),
    vmInterfaces(),
  ]);
  const names = rows(bridges).map((x) => String(x.name));
  const hostUp: Record<string, boolean> = {};
  for (const name of names)
    hostUp[name] = (await getInterfaceState(name)) === 'up';
  const existing = new Set(Object.keys(addresses));
  const physical = new Set<string>();
  for (const name of existing)
    if (await networkInterfaceIsPhysical(name).catch(() => false))
      physical.add(name);

  const { switches, stale } = switchTopology({
    bridges,
    ports,
    interfaces,
    addresses,
    hostUp,
    physical,
    existing,
    vmInterfaces: vms,
  });
  // Entries of links whose other switch, or cards that are gone.
  for (const x of stale)
    await ovs([
      '--',
      'remove',
      'bridge',
      x.bridge,
      'external_ids',
      x.key,
    ]).catch((exc) => console.warn('Could not clean up', x, exc));
  return switches;
}

//#endregion Reading
//#region Changing

function validName(name: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,15}$/.test(name))
    throw new Error(`Invalid name: "${name}"`);
  return name;
}

async function ovs(args: string[]) {
  const proc = Bun.spawn(['sudo', '-n', OVS_VSCTL, TIMEOUT, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const { stderr } = await forwardProc2Fnc(proc, null, {
    returnFullStderr: true,
  });
  if ((await proc.exited) !== 0)
    throw new Error(stderr.trim() || 'ovs-vsctl failed.');
}

async function findSwitch(name: string) {
  const found = (await listSwitchPorts()).find((x) => x.name === name);
  if (!found) throw new Error(`The switch ${name} does not exist.`);
  return found;
}

// The patch port of `bridge` that leads to `other`.
async function patchPort(bridge: string, other: string) {
  const [bridges, ports, interfaces] = await Promise.all([
    ovsJson('Bridge', '_uuid,name,ports'),
    ovsJson('Port', '_uuid,name,interfaces'),
    ovsJson('Interface', '_uuid,name,type,options'),
  ]);
  const portNames = new Map(
    rows(ports).map((x) => [ovsUuid(x._uuid), String(x.name)])
  );
  const portsOf = (name: string) =>
    rows(bridges)
      .filter((x) => x.name === name)
      .flatMap((x) => ovsSet(x.ports).map((u) => portNames.get(ovsUuid(u))))
      .filter((x): x is string => !!x);
  const otherPorts = new Set(portsOf(other));
  for (const x of rows(interfaces))
    if (
      x.type === 'patch' &&
      portsOf(bridge).includes(String(x.name)) &&
      otherPorts.has(ovsMap(x.options).peer)
    )
      return { port: String(x.name), peer: ovsMap(x.options).peer };
  return null;
}

// Changes that may cut the host off are taken back after a while, unless
// they are kept from a browser that can still reach the host.
const REVERT_MS = 2 * 60 * 1000;
const pendingReverts = new Map<
  string,
  { timeout: ReturnType<typeof setTimeout>; revertAt: number }
>();

export const pendingChange = z.object({ id: z.string(), revertAt: z.number() });

function revertLater(id: string, revert: () => Promise<void>) {
  const timeout = setTimeout(async () => {
    pendingReverts.delete(id);
    console.log(`[Switch ports] Reverting ${id}, it was not kept.`);
    await revert().catch((exc) => console.error('Revert failed:', exc));
  }, REVERT_MS);
  pendingReverts.set(id, { timeout, revertAt: Date.now() + REVERT_MS });
  return { id, revertAt: Date.now() + REVERT_MS };
}

export function keepChange(id: string) {
  const pending = pendingReverts.get(id);
  if (!pending) return false;
  clearTimeout(pending.timeout);
  pendingReverts.delete(id);
  return true;
}

export function listPendingChanges() {
  return [...pendingReverts].map(([id, x]) => ({ id, revertAt: x.revertAt }));
}

export class ConfirmationRequired extends Error {}

// Enables or disables a port. A critical port needs `confirmed` and comes
// back after REVERT_MS unless the change is kept.
export async function setPortEnabled(
  bridge: string,
  portId: string,
  enabled: boolean,
  confirmed: boolean
) {
  validName(bridge);
  const current = await findSwitch(bridge);
  const port = current.ports.find((x) => x.id === portId);
  if (!port) throw new Error(`${bridge} has no port ${portId}.`);
  if (port.enabled === enabled) return null;
  if (!enabled && port.critical && !confirmed)
    throw new ConfirmationRequired(
      `The host reaches the network through ${bridge}. Disabling ${port.name} may cut its connection, also to Hyparvisor.`
    );

  const change = async (enable: boolean) => {
    switch (port.kind) {
      case 'host':
        await setInterfacePower(bridge, enable ? 'up' : 'down');
        return;
      case 'switch': {
        const other = validName(port.name);
        if (enable) {
          await connectSwitches(bridge, other);
          await ovs([
            '--',
            'remove',
            'bridge',
            bridge,
            'external_ids',
            OFF_LINK + other,
            '--',
            'remove',
            'bridge',
            other,
            'external_ids',
            OFF_LINK + bridge,
          ]);
        } else {
          const link = await patchPort(bridge, other);
          // Deleting the ports and remembering the link is one transaction.
          await ovs([
            ...(link
              ? [
                  '--',
                  '--if-exists',
                  'del-port',
                  bridge,
                  link.port,
                  '--',
                  '--if-exists',
                  'del-port',
                  other,
                  link.peer,
                ]
              : []),
            '--',
            'set',
            'bridge',
            bridge,
            `external_ids:${OFF_LINK}${other}=true`,
            '--',
            'set',
            'bridge',
            other,
            `external_ids:${OFF_LINK}${bridge}=true`,
          ]);
        }
        return;
      }
      case 'physical': {
        const iface = validName(port.name);
        await ovs(
          enable
            ? [
                '--',
                '--may-exist',
                'add-port',
                bridge,
                iface,
                '--',
                'remove',
                'bridge',
                bridge,
                'external_ids',
                OFF_PORT + iface,
              ]
            : [
                '--',
                '--if-exists',
                'del-port',
                bridge,
                iface,
                '--',
                'set',
                'bridge',
                bridge,
                `external_ids:${OFF_PORT}${iface}=true`,
              ]
        );
        return;
      }
      case 'vm': {
        const state = enable ? 'up' : 'down';
        const args = [
          'domif-setlink',
          '--domain',
          port.name,
          '--interface',
          port.mac ?? '',
          '--state',
          state,
        ];
        await execFileAsync('virsh', [...args, '--config']);
        if (port.running) await execFileAsync('virsh', args);
        return;
      }
      default:
        throw new Error(`${port.name} cannot be disabled.`);
    }
  };

  await change(enabled);
  if (!enabled && port.critical)
    return revertLater(`${bridge}/${portId}`, () => change(true));
  return null;
}

// Adds the host port to a switch again, enabled.
export async function addHostPort(bridge: string) {
  validName(bridge);
  await ovs(['--', 'remove', 'bridge', bridge, 'external_ids', HOST]);
  await setInterfacePower(bridge, 'up');
}

// Removes the host port: disabled, and not shown until it is added again.
export async function removeHostPort(bridge: string, confirmed: boolean) {
  validName(bridge);
  const current = await findSwitch(bridge);
  const host = current.ports.find((x) => x.kind === 'host');
  if (!host) return null;
  if (host.critical && !confirmed)
    throw new ConfirmationRequired(
      `The host reaches the network through ${bridge}. Removing its port may cut its connection, also to Hyparvisor.`
    );
  await ovs(['--', 'set', 'bridge', bridge, `external_ids:${HOST}=removed`]);
  if (host.enabled) await setInterfacePower(bridge, 'down');
  if (!host.critical) return null;
  return revertLater(`${bridge}/host`, async () => {
    await ovs(['--', 'remove', 'bridge', bridge, 'external_ids', HOST]);
    if (host.enabled) await setInterfacePower(bridge, 'up');
  });
}

// Removes a link between two switches for good, enabled or disabled.
export async function removeLink(bridge: string, other: string) {
  validName(bridge);
  validName(other);
  const link = await patchPort(bridge, other);
  await ovs([
    ...(link
      ? [
          '--',
          '--if-exists',
          'del-port',
          bridge,
          link.port,
          '--',
          '--if-exists',
          'del-port',
          other,
          link.peer,
        ]
      : []),
    '--',
    '--if-exists',
    'remove',
    'bridge',
    bridge,
    'external_ids',
    OFF_LINK + other,
    '--',
    '--if-exists',
    'remove',
    'bridge',
    other,
    'external_ids',
    OFF_LINK + bridge,
  ]);
}

//#endregion Changing
