import { z } from 'zod';
import { createWriteStream } from 'node:fs';
import {
  access,
  constants,
  mkdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, posix } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import bytes from 'bytes-iec';
import { nanoid } from 'nanoid';
import { withFile } from 'tmp-promise';
import {
  execFileAsync,
  listAllVirtualMachines,
  parseTable,
} from '../virshManager.js';
import { readVmDefinition } from '../models/vm.js';
import { parseXml, type XmlNode } from '../xml/xml.js';
import { readZip } from '../zipReader.js';
import { spaceOf } from './storage.js';
import {
  backupFile,
  backupManifest,
  type BackupManifest,
  skippedDisk,
  STATE_SCRIPT,
  TPM_STATE,
  textOf,
  vmState,
} from './vmBackup.js';
import { withVncListen } from './vncListen.js';
import { getVncListen } from './vncSettings.js';

// Restores a backup of vmBackup.ts: the files go back to their paths and the
// configuration is defined again, replacing the VM with the same UUID.
//
// 1. The browser reads manifest.json and domain.xml from the start of the
//    ZIP file, checkRestore says what would happen and what is in the way.
// 2. prepareRestore checks again and returns an id for the upload.
// 3. The upload is unpacked while it is received. Every file is written
//    next to its place first and only moved there when the whole archive
//    has arrived intact, then the VM is defined.

const SUFFIX = '.hyparvisor-restore';
const size = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 1 });

export const restoreFile = backupFile
  .pick({ path: true, size: true, kind: true })
  .extend({
    exists: z.boolean(),
    // An ISO or base image of the same size that is there already is kept,
    // other VMs may use it.
    action: z.enum(['write', 'keep']),
  });

export const restorePlan = z.object({
  name: z.string(),
  uuid: z.string(),
  created: z.string(),
  // The VM with the same UUID, which is replaced.
  replaces: z.object({ name: z.string(), state: z.string() }).nullable(),
  files: z.array(restoreFile),
  // Disks that are not in the backup, `present` if they exist here.
  skipped: z.array(skippedDisk.extend({ present: z.boolean() })),
  space: z.array(
    z.object({ path: z.string(), needed: z.number(), free: z.number() })
  ),
  // What has to be solved before restoring.
  problems: z.array(z.string()),
});
export type RestorePlan = z.infer<typeof restorePlan>;

async function virshText(args: string[]) {
  try {
    return (await execFileAsync('virsh', args)).stdout.trim() || null;
  } catch {
    return null;
  }
}

// The files and devices the disks of a VM use.
async function diskSources(name: string) {
  const table = await virshText([
    'domblklist',
    '--inactive',
    '--details',
    '--domain',
    name,
  ]);
  return parseTable(table ?? '')
    .map((row) => row['Source'])
    .filter((x) => x && x !== '-');
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  );

async function existingFolder(path: string) {
  let folder = dirname(path);
  while (!(await exists(folder))) folder = dirname(folder);
  return folder;
}

// Absolute, without "..", "." or doubled slashes.
const validPath = (path: string) =>
  path.startsWith('/') &&
  posix.normalize(path) === path &&
  !path.endsWith('/') &&
  !path.includes('\0');

function parseManifest(text: string): BackupManifest {
  try {
    return backupManifest.parse(JSON.parse(text));
  } catch {
    throw new Error(
      'This is not a backup of Hyparvisor, or one of a newer version.'
    );
  }
}

export async function checkRestore(
  manifestText: string,
  xml: string,
  options: { ignoreSpace?: boolean } = {}
): Promise<RestorePlan> {
  const manifest = parseManifest(manifestText);
  const definition = readVmDefinition(xml);
  const { name, uuid } = manifest;
  if (definition.name !== name || definition.uuid !== uuid)
    throw new Error('The configuration does not belong to the manifest.');
  const nvram = textOf(
    (parseXml(xml, 'domain').os as XmlNode | undefined)?.nvram
  );
  const problems: string[] = [];

  // The VM itself
  const byUuid = await virshText(['domname', uuid]);
  const byName = await virshText(['domuuid', name]);
  let replaces: RestorePlan['replaces'] = null;
  if (byUuid) {
    replaces = { name: byUuid, state: await vmState(byUuid) };
    if (byUuid !== name)
      problems.push(
        `The VM exists here as "${byUuid}". Rename it to "${name}" or delete it first.`
      );
    if (replaces.state !== 'shut off')
      problems.push(`Shut down "${byUuid}" first, the backup replaces it.`);
  }
  if (byName && byName !== uuid)
    problems.push(`Another VM is already called "${name}".`);

  // Files other VMs use
  const usedBy = new Map<string, string>();
  for (const vm of await listAllVirtualMachines())
    if (vm.name !== byUuid)
      for (const source of await diskSources(vm.name))
        usedBy.set(source, vm.name);

  const files: RestorePlan['files'] = [];
  const space = new Map<number, { path: string; needed: number }>();
  for (const file of manifest.files) {
    if (!validPath(file.path)) {
      problems.push(`The backup contains an invalid path: ${file.path}`);
      continue;
    }
    if (file.kind === 'nvram' && file.path !== nvram)
      problems.push(`${file.path} is not the NVRAM of the VM.`);
    if (file.kind === 'tpm' && !file.path.startsWith(`${TPM_STATE}/${uuid}/`))
      problems.push(`${file.path} is not the TPM state of the VM.`);
    const privileged = file.kind === 'nvram' || file.kind === 'tpm';
    const current = privileged ? null : await stat(file.path).catch(() => null);
    const shared = file.kind === 'iso' || file.kind === 'backing';
    const action =
      shared && current?.isFile() && current.size === file.size
        ? 'keep'
        : 'write';
    files.push({ ...file, exists: !!current, action });
    if (action === 'keep' || privileged) continue;

    const other = usedBy.get(file.path);
    if (other) problems.push(`${file.path} belongs to the VM "${other}".`);
    if (current && !current.isFile())
      problems.push(`${file.path} is not a file.`);
    const folder = await existingFolder(file.path);
    try {
      await access(folder, constants.W_OK);
    } catch {
      problems.push(`Hyparvisor cannot write to ${folder}.`);
      continue;
    }
    // The new file is written next to the old one, both need space.
    const device = (await stat(folder)).dev;
    const entry = space.get(device) ?? { path: folder, needed: 0 };
    entry.needed += file.size;
    space.set(device, entry);
  }

  const spaceList: RestorePlan['space'] = [];
  for (const { path, needed } of space.values()) {
    const free = (await spaceOf(path))?.free ?? 0;
    spaceList.push({ path, needed, free });
    if (!options.ignoreSpace && needed > free)
      problems.push(
        `Not enough space for ${path}: ${size(needed)} needed, ${size(
          free
        )} free.`
      );
  }

  const skipped: RestorePlan['skipped'] = [];
  for (const x of manifest.skipped)
    skipped.push({
      ...x,
      present: x.source ? await exists(x.source) : false,
    });

  return {
    name,
    uuid,
    created: manifest.created,
    replaces,
    files,
    skipped,
    space: spaceList,
    problems,
  };
}

//#region Uploads

export const restoreStatus = z.object({
  state: z.enum(['waiting', 'running', 'done', 'failed']),
  error: z.string().optional(),
});
type RestoreStatus = z.infer<typeof restoreStatus>;

type PendingRestore = {
  manifest: string;
  xml: string;
  status: RestoreStatus;
};

// Restores checked by prepareRestore, by the id of their upload.
const restores = new Map<string, PendingRestore>();
// How long a prepared restore waits for its upload, and a finished one for
// its status to be read.
const KEEP_MS = 15 * 60 * 1000;

export async function prepareRestore(manifest: string, xml: string) {
  const plan = await checkRestore(manifest, xml);
  if (plan.problems.length > 0) throw new Error(plan.problems.join(' '));
  const id = nanoid(32);
  restores.set(id, { manifest, xml, status: { state: 'waiting' } });
  setTimeout(() => {
    if (restores.get(id)?.status.state !== 'running') restores.delete(id);
  }, KEEP_MS);
  return id;
}

export function getRestoreStatus(id: string): RestoreStatus | null {
  return restores.get(id)?.status ?? null;
}

async function collect(content: AsyncIterable<Uint8Array>, limit: number) {
  const parts: Buffer[] = [];
  let length = 0;
  for await (const chunk of content) {
    length += chunk.length;
    if (length > limit) throw new Error('A file of the backup is too large.');
    parts.push(Buffer.from(chunk));
  }
  return Buffer.concat(parts);
}

function writePrivileged(path: string, data: Buffer) {
  return new Promise<void>((resolve, reject) => {
    const proc = spawn('sudo', ['-n', STATE_SCRIPT, 'write', path], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let stderr = '';
    proc.stderr.on('data', (chunk) => (stderr += chunk));
    proc.on('error', reject);
    proc.on('close', (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(
              stderr.trim().replace(/^vm-state: /, '') ||
                `Could not write ${path}.`
            )
          )
    );
    proc.stdin.end(data);
  });
}

async function define(xml: string) {
  await withFile(async ({ path }) => {
    await writeFile(path, xml);
    try {
      await execFileAsync('virsh', ['define', '--file', path]);
    } catch (exc) {
      const stderr = (exc as { stderr?: unknown })?.stderr;
      throw new Error(
        typeof stderr === 'string' && stderr.trim()
          ? stderr.trim()
          : 'virsh define failed.'
      );
    }
  });
}

// Unpacks the uploaded archive. Nothing is changed unless all of it arrived
// intact.
async function restore(pending: PendingRestore, archive: Readable) {
  const plan = await checkRestore(pending.manifest, pending.xml, {
    ignoreSpace: true,
  });
  const files = new Map(plan.files.map((x) => [x.path, x]));
  const received = new Set<string>();
  const written: string[] = [];
  const privileged = new Map<string, Buffer>();
  let checked = 0;
  try {
    await readZip(archive, async (entry, content) => {
      if (entry.name === 'manifest.json' || entry.name === 'domain.xml') {
        const expected =
          entry.name === 'manifest.json' ? pending.manifest : pending.xml;
        const text = (await collect(content, 16 << 20)).toString('utf8');
        if (text !== expected)
          throw new Error('This is not the backup that was checked.');
        checked++;
        return;
      }
      if (!entry.name.startsWith('files/')) return;
      const path = entry.name.substring('files'.length);
      const file = files.get(path);
      if (!file || file.size !== entry.size || received.has(path))
        throw new Error(`${entry.name} is not in the manifest.`);
      received.add(path);
      if (file.action === 'keep') return;
      if (file.kind === 'nvram' || file.kind === 'tpm') {
        privileged.set(path, await collect(content, 64 << 20));
        return;
      }
      await mkdir(dirname(path), { recursive: true });
      written.push(path);
      await pipeline(Readable.from(content), createWriteStream(path + SUFFIX));
    });
    if (checked !== 2 || received.size !== files.size)
      throw new Error('The backup is incomplete.');

    // Something may have changed during the upload, e.g. the VM was started.
    const again = await checkRestore(pending.manifest, pending.xml, {
      ignoreSpace: true,
    });
    if (again.problems.length > 0) throw new Error(again.problems.join(' '));
  } catch (exc) {
    await Promise.all(written.map((x) => rm(x + SUFFIX, { force: true })));
    throw exc;
  }

  for (const path of written) await rename(path + SUFFIX, path);
  for (const [path, data] of privileged) await writePrivileged(path, data);
  // The display listens where this host wants it, not where the host of
  // the backup did.
  await define(withVncListen(pending.xml, getVncListen()) ?? pending.xml);
  return plan.name;
}

// POST <location>/vm/restore/:id with the ZIP file as body.
export async function handleRestoreUpload(req: Request, res: Response) {
  const pending = restores.get(req.params.id ?? '');
  if (!pending || pending.status.state !== 'waiting') {
    res
      .status(404)
      .type('text/plain')
      .send('This restore is unknown or has been used already.');
    return;
  }
  pending.status = { state: 'running' };
  try {
    const name = await restore(pending, req);
    pending.status = { state: 'done' };
    res.status(200).json({ name });
  } catch (exc) {
    const message = exc instanceof Error ? exc.message : String(exc);
    console.error('Restore failed:', exc);
    pending.status = { state: 'failed', error: message };
    // The rest of the upload is not read, the connection is closed.
    res.setHeader('Connection', 'close');
    res.status(400).type('text/plain').send(message);
    res.on('finish', () => req.destroy());
  } finally {
    setTimeout(() => {
      const current = restores.get(req.params.id ?? '');
      if (current === pending) restores.delete(req.params.id ?? '');
    }, KEEP_MS);
  }
}

//#endregion Uploads
