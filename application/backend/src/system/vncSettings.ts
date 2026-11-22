import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { withFile } from 'tmp-promise';
import { eq } from 'drizzle-orm';
import { db } from '../database/drizzle.js';
import { keyValues } from '../database/schema.js';
import {
  VNC_DEFAULT,
  type VncSettings,
  vncAddresses,
  vncChoices,
  withVncListen,
} from './vncListen.js';

const execFileAsync = promisify(execFile);

// The VNC listen address of the host. Hyparvisor writes it into every VM,
// also into new and restored ones, so a VM moved to another host gets that
// host's setting.

const KEY = 'vnc_listen';

export function getVncListen() {
  return (
    db
      .select({ value: keyValues.value })
      .from(keyValues)
      .where(eq(keyValues.key, KEY))
      .get()?.value ?? VNC_DEFAULT
  );
}

async function listVms() {
  const { stdout } = await execFileAsync('virsh', ['list', '--all', '--name']);
  return stdout
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
}

const inactiveXml = async (vm: string) =>
  (await execFileAsync('virsh', ['dumpxml', '--inactive', '--domain', vm]))
    .stdout;

export async function getVncSettings(): Promise<VncSettings> {
  const address = getVncListen();
  const differing: VncSettings['differing'] = [];
  for (const vm of await listVms().catch(() => [])) {
    const xml = await inactiveXml(vm).catch(() => null);
    if (!xml) continue;
    for (const x of vncAddresses(xml))
      if (x !== address) differing.push({ vm, address: x || 'not set' });
  }
  return { address, choices: vncChoices(), differing };
}

// Stores the address and writes it into every VM. Running VMs keep their
// display where it is until they are started again; they are returned.
export async function setVncListen(address: string) {
  if (!vncChoices().some((x) => x.address === address))
    throw new Error(`${address} is not an address of this host.`);
  db.insert(keyValues)
    .values({ key: KEY, value: address })
    .onConflictDoUpdate({ target: keyValues.key, set: { value: address } })
    .run();
  const restart: string[] = [];
  const failed: { vm: string; reason: string }[] = [];
  for (const vm of await listVms()) {
    const xml = await inactiveXml(vm);
    const changed = withVncListen(xml, address);
    if (!changed) continue;
    try {
      await withFile(async ({ path }) => {
        await writeFile(path, changed);
        await execFileAsync('virsh', ['define', '--file', path]);
      });
    } catch (exc) {
      const stderr = (exc as { stderr?: unknown })?.stderr;
      failed.push({
        vm,
        reason: typeof stderr === 'string' ? stderr.trim() : String(exc),
      });
      continue;
    }
    const { stdout } = await execFileAsync('virsh', ['domstate', vm]);
    if (stdout.trim() !== 'shut off') restart.push(vm);
  }
  return { restart, failed };
}
