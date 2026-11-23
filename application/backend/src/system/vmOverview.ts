import { z } from 'zod';
import { writeFile } from 'node:fs/promises';
import { withFile } from 'tmp-promise';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import { db } from '../database/drizzle.js';
import { domainActions } from '../database/schema.js';
import { readVmDefinition, vmState, writeVmDefinition } from '../models/vm.js';
import { execFileAsync, listAllVirtualMachines } from '../virshManager.js';

// The VMs pinned to the dashboard, with what the dashboard shows of them.

export const pin = z.enum(['pinned', 'important']);
export type Pin = z.infer<typeof pin>;

export const pinnedVm = z.object({
  name: z.string(),
  title: z.string(),
  pin,
  state: vmState,
  // When the VM got into its state, in milliseconds, if known.
  stateSince: z.number().nullable(),
  osId: z.string().nullable(),
  vcpus: z.number(),
  // Bytes.
  memory: z.number(),
  // Addresses the host has seen the VM use.
  ips: z.string().array(),
  // The last backup downloaded from Hyparvisor.
  lastBackup: z.object({ time: z.number(), size: z.number() }).nullable(),
});
export type PinnedVm = z.infer<typeof pinnedVm>;

const inactiveXml = async (vm: string) =>
  (await execFileAsync('virsh', ['dumpxml', '--inactive', '--domain', vm]))
    .stdout;

// "vnet0  52:54:00:..  ipv4  10.0.2.31/24" lines of virsh domifaddr.
export function parseDomifaddr(text: string) {
  const ips: string[] = [];
  for (const line of text.split('\n')) {
    const match = /\s(ipv4|ipv6)\s+([0-9a-fA-F.:]+)\/\d+/.exec(line);
    if (match && !match[2].toLowerCase().startsWith('fe80:'))
      ips.push(match[2]);
  }
  return [...new Set(ips)];
}

// The addresses of a running VM: from the guest agent if there is one,
// else what the host learned from the network.
async function addressesOf(vm: string) {
  for (const source of ['agent', 'lease', 'arp'])
    try {
      const { stdout } = await execFileAsync(
        'virsh',
        ['domifaddr', '--domain', vm, '--source', source],
        { timeout: 3000 }
      );
      const ips = parseDomifaddr(stdout);
      if (ips.length) return ips;
    } catch {}
  return [];
}

function lastAction(vm: string, actions: string[]) {
  return (
    db
      .select({
        timestamp: domainActions.timestamp,
        value: domainActions.value,
      })
      .from(domainActions)
      .where(
        and(
          eq(domainActions.domain, vm),
          inArray(domainActions.action, actions)
        )
      )
      .orderBy(desc(domainActions.timestamp))
      .limit(1)
      .get() ?? null
  );
}

export async function listPinnedVms(): Promise<PinnedVm[]> {
  const result: PinnedVm[] = [];
  for (const vm of await listAllVirtualMachines()) {
    const definition = readVmDefinition(await inactiveXml(vm.name));
    const level = pin.safeParse(definition.pin);
    if (!level.success) continue;
    const since = lastAction(vm.name, [vm.state]);
    const backup = lastAction(vm.name, ['backup']);
    result.push({
      name: vm.name,
      title: definition.title,
      pin: level.data,
      state: vm.state,
      stateSince: since?.timestamp?.getTime() ?? null,
      osId: definition.osId ?? null,
      vcpus: definition.vcpuCount,
      memory: definition.memory,
      ips: vm.state === 'running' ? await addressesOf(vm.name) : [],
      lastBackup: backup?.timestamp
        ? { time: backup.timestamp.getTime(), size: backup.value }
        : null,
    });
  }
  // Important first, then by name.
  return result.sort(
    (a, b) =>
      +(b.pin === 'important') - +(a.pin === 'important') ||
      a.name.localeCompare(b.name)
  );
}

// Pins a VM to the dashboard, or unpins it with null. Only the persistent
// configuration changes; the pin is not a part of the running VM.
export async function setPin(vm: string, value: Pin | null) {
  const xml = await inactiveXml(vm);
  const definition = readVmDefinition(xml);
  if ((definition.pin ?? null) === value) return;
  const changed = writeVmDefinition(
    { ...definition, pin: value ?? undefined },
    xml
  );
  await withFile(async ({ path }) => {
    await writeFile(path, changed);
    await execFileAsync('virsh', ['define', '--file', path]);
  });
}

export const allocation = z.object({
  // Of the running VMs.
  vcpus: z.number(),
  // Bytes.
  memory: z.number(),
  running: z.number(),
});

// What the running VMs were given: vCPUs and memory, to see whether
// another VM fits.
export async function getAllocation() {
  let vcpus = 0;
  let memory = 0;
  let running = 0;
  for (const vm of await listAllVirtualMachines()) {
    if (vm.state !== 'running' && vm.state !== 'paused') continue;
    const definition = readVmDefinition(await inactiveXml(vm.name));
    vcpus += definition.vcpuCount;
    memory += definition.memory;
    running++;
  }
  return { vcpus, memory, running };
}

export const vmEvent = z.object({
  time: z.number(),
  vm: z.string(),
  // "running", "shut off", "paused" or "backup".
  action: z.string(),
  // Bytes of a backup.
  value: z.number(),
  osId: z.string().nullable(),
});

const EVENT_ACTIONS = ['running', 'shut off', 'paused', 'backup'];

// What happened to the VMs since a time, newest first.
export async function listEvents(since: number, limit = 50) {
  const rows = db
    .select()
    .from(domainActions)
    .where(
      and(
        gt(domainActions.timestamp, new Date(since)),
        inArray(domainActions.action, EVENT_ACTIONS)
      )
    )
    .orderBy(desc(domainActions.timestamp))
    .limit(limit)
    .all();
  const osIds = new Map<string, string | null>();
  for (const row of rows) {
    const name = row.domain ?? '';
    if (osIds.has(name)) continue;
    const xml = await inactiveXml(name).catch(() => null);
    osIds.set(name, xml ? readVmDefinition(xml).osId ?? null : null);
  }
  return rows.map((row) => ({
    time: row.timestamp?.getTime() ?? 0,
    vm: row.domain ?? '',
    action: row.action ?? '',
    value: row.value,
    osId: osIds.get(row.domain ?? '') ?? null,
  }));
}
