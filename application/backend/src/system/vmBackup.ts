import { z } from 'zod';
import { createReadStream } from 'node:fs';
import { access, constants, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { execFileAsync } from '../virshManager.js';
import { parseXml, type XmlNode } from '../xml/xml.js';
import { readVmDefinition } from '../models/vm.js';
import { writeZip, zipSize, type ZipEntry } from '../zip.js';
import { allowedJwtAlgorithms, getJwtRuntimeSecret } from '../common.js';
import { db } from '../database/drizzle.js';
import { domainActions } from '../database/schema.js';

// Backups of a shut off VM as one ZIP file: its configuration and every file
// it needs, at the paths they had. Physical drives and network disks are only
// named in the manifest, they are not copied.
//
// manifest.json  What the backup contains, see `manifest` below.
// domain.xml     The configuration, as `virsh dumpxml --inactive` gives it.
// files/...      The files below their full path, e.g.
//                files/var/lib/hyparvisor/storage/disks/web.qcow2

export const STATE_SCRIPT = '/usr/lib/hyparvisor/scripts/vm-state.sh';
export const TPM_STATE = '/var/lib/libvirt/swtpm';

export const backupFile = z.object({
  path: z.string(),
  size: z.number(),
  // A backing file is the base image of a qcow2 disk.
  kind: z.enum(['disk', 'backing', 'iso', 'nvram', 'tpm']),
  modified: z.number(),
  // Only readable as root, through vm-state.sh.
  privileged: z.boolean(),
});
export type BackupFile = z.infer<typeof backupFile>;

// A disk or VM state that is not in the backup.
export const skippedDisk = z.object({
  target: z.string().optional(),
  source: z.string().optional(),
  reason: z.enum(['physical', 'unsupported', 'missing', 'unreadable']),
});
export type SkippedDisk = z.infer<typeof skippedDisk>;

export const backupInfo = z.object({
  name: z.string(),
  uuid: z.string(),
  state: z.string(),
  files: z.array(backupFile),
  skipped: z.array(skippedDisk),
});
export type BackupInfo = z.infer<typeof backupInfo>;

export async function vmState(name: string) {
  const { stdout } = await execFileAsync('virsh', [
    'domstate',
    '--domain',
    name,
  ]);
  return stdout.trim();
}

export async function inactiveXml(name: string) {
  const { stdout } = await execFileAsync('virsh', [
    'dumpxml',
    '--inactive',
    '--domain',
    name,
  ]);
  return stdout;
}

const asArray = (value: unknown) =>
  value == null ? [] : Array.isArray(value) ? value : [value];
export const textOf = (value: unknown) =>
  typeof value === 'string'
    ? value
    : typeof (value as XmlNode)?.['#text'] === 'string'
    ? ((value as XmlNode)['#text'] as string)
    : undefined;

// The base images below a qcow2 disk, nearest first.
async function backingFiles(path: string) {
  try {
    const { stdout } = await execFileAsync('qemu-img', [
      'info',
      '-U',
      '--backing-chain',
      '--output=json',
      path,
    ]);
    const chain = JSON.parse(stdout) as { filename?: unknown }[];
    return chain
      .slice(1)
      .map((x) => x.filename)
      .filter((x): x is string => typeof x === 'string' && x.startsWith('/'));
  } catch {
    // Without qemu-img, or for an image it does not know.
    return [];
  }
}

// A file Hyparvisor can read itself, or the reason it cannot.
async function readableFile(path: string) {
  try {
    const info = await stat(path);
    if (!info.isFile()) return 'unsupported' as const;
    await access(path, constants.R_OK);
    return { size: info.size, modified: info.mtimeMs };
  } catch (exc) {
    return (exc as NodeJS.ErrnoException)?.code === 'ENOENT'
      ? ('missing' as const)
      : ('unreadable' as const);
  }
}

// Files of libvirt, through vm-state.sh. A path that does not exist, like
// the TPM state of a VM that never ran, has no files. Without the rights,
// e.g. a missing sudo rule, they are "unreadable".
async function privilegedFiles(path: string) {
  try {
    const { stdout } = await execFileAsync('sudo', [
      '-n',
      STATE_SCRIPT,
      'list',
      path,
    ]);
    return stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [size, modified, ...rest] = line.split('\t');
        return {
          path: rest.join('\t'),
          size: +size,
          modified: +modified * 1000,
        };
      });
  } catch (exc) {
    const stderr = String((exc as { stderr?: unknown })?.stderr ?? '');
    return stderr.includes('does not exist') ? [] : ('unreadable' as const);
  }
}

export async function getBackupInfo(name: string): Promise<BackupInfo> {
  const [state, xml] = await Promise.all([vmState(name), inactiveXml(name)]);
  const definition = readVmDefinition(xml);
  const node = parseXml(xml, 'domain');
  const files: BackupFile[] = [];
  const skipped: SkippedDisk[] = [];
  const add = (file: BackupFile) => {
    if (!files.some((x) => x.path === file.path)) files.push(file);
  };

  for (const device of definition.devices) {
    if (device.deviceType !== 'disk') continue;
    const target = device.target?.dev;
    const source = device.source;
    if (!source) {
      // An empty CD-ROM drive has nothing to back up, a network disk is
      // somewhere else.
      if (device.type && device.type !== 'file')
        skipped.push({ target, reason: 'unsupported' });
      continue;
    }
    if (source.type !== 'file') {
      skipped.push({
        target,
        source: source.value,
        reason: source.type === 'block' ? 'physical' : 'unsupported',
      });
      continue;
    }
    const kind = device.device === 'cdrom' ? 'iso' : 'disk';
    const paths = [
      source.value,
      ...(kind === 'disk' ? await backingFiles(source.value) : []),
    ];
    for (const [index, path] of paths.entries()) {
      const file = await readableFile(path);
      if (typeof file === 'string') {
        skipped.push({ target, source: path, reason: file });
        continue;
      }
      add({
        path,
        kind: index === 0 ? kind : 'backing',
        privileged: false,
        ...file,
      });
    }
  }

  // The UEFI variables, with the boot entries.
  const nvram = textOf((node.os as XmlNode | undefined)?.nvram);
  const addPrivileged = async (path: string, kind: 'nvram' | 'tpm') => {
    const found = await privilegedFiles(path);
    if (typeof found === 'string')
      skipped.push({ source: path, reason: found });
    else for (const file of found) add({ ...file, kind, privileged: true });
  };
  if (nvram) await addPrivileged(nvram, 'nvram');

  // The emulated TPM, with e.g. the keys of BitLocker.
  const devices = node.devices as XmlNode | undefined;
  const emulatedTpm = asArray(devices?.tpm).some(
    (x) =>
      (x as XmlNode)?.backend &&
      ((x as XmlNode).backend as XmlNode)['@type'] === 'emulator'
  );
  if (emulatedTpm && definition.uuid)
    await addPrivileged(`${TPM_STATE}/${definition.uuid}`, 'tpm');

  return { name, uuid: definition.uuid, state, files, skipped };
}

// manifest.json, read again when restoring.
export const backupManifest = z.object({
  format: z.literal('hyparvisor-vm-backup'),
  version: z.literal(1),
  created: z.string(),
  name: z.string(),
  uuid: z.string(),
  // Each file is in the archive at "files" + path.
  files: z.array(backupFile.pick({ path: true, size: true, kind: true })),
  // Disks that are not in the backup, e.g. physical drives.
  skipped: z.array(skippedDisk),
});
export type BackupManifest = z.infer<typeof backupManifest>;

function manifest(info: BackupInfo, files: BackupFile[], created: Date) {
  const result: BackupManifest = {
    format: 'hyparvisor-vm-backup',
    version: 1,
    created: created.toISOString(),
    name: info.name,
    uuid: info.uuid,
    files: files.map(({ path, size, kind }) => ({ path, size, kind })),
    skipped: info.skipped,
  };
  return JSON.stringify(result, null, 2);
}

const textEntry = (name: string, text: string, modified: Date): ZipEntry => {
  const content = Buffer.from(text, 'utf8');
  return {
    name,
    size: content.length,
    modified,
    open: () => Readable.from([content]),
  };
};

function fileEntry(file: BackupFile): ZipEntry {
  return {
    name: 'files' + file.path,
    size: file.size,
    modified: new Date(file.modified),
    mode: file.privileged ? 0o600 : 0o644,
    async open() {
      if (file.privileged)
        return spawn('sudo', ['-n', STATE_SCRIPT, 'cat', file.path], {
          stdio: ['ignore', 'pipe', 'ignore'],
        }).stdout;
      // Changed since the backup started, e.g. by starting the VM.
      const now = await stat(file.path);
      if (now.mtimeMs !== file.modified || now.size !== file.size)
        throw new Error(`${file.path} has changed.`);
      return createReadStream(file.path);
    },
  };
}

// The archive for a backup, and whether the files are still safe to read.
export async function backupArchive(name: string, includeIsos: boolean) {
  const info = await getBackupInfo(name);
  if (info.state !== 'shut off')
    throw new Error(`${name} has to be shut off for a backup.`);
  const files = info.files.filter((x) => includeIsos || x.kind !== 'iso');
  const created = new Date();
  const xml = await inactiveXml(name);
  const entries = [
    textEntry('manifest.json', manifest(info, files, created), created),
    textEntry('domain.xml', xml, created),
    ...files.map(fileEntry),
  ];
  return {
    entries,
    size: zipSize(entries),
    fileName: `${name}-${timestamp(created)}.zip`,
    async check() {
      if ((await vmState(name)) !== 'shut off')
        throw new Error(`${name} was started during the backup.`);
    },
  };
}

function timestamp(date: Date) {
  const pad = (x: number) => String(x).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

// A link for the browser has no Authorization header, so the download is
// allowed by a token in the URL, valid for a minute.
const TOKEN_PURPOSE = 'vm-backup';

export function backupToken(name: string, includeIsos: boolean) {
  return jwt.sign(
    { purpose: TOKEN_PURPOSE, name, includeIsos },
    getJwtRuntimeSecret(),
    { algorithm: allowedJwtAlgorithms[0], expiresIn: '60s' }
  );
}

function readToken(token: string) {
  const claims = jwt.verify(token, getJwtRuntimeSecret(), {
    algorithms: [allowedJwtAlgorithms[0]],
  }) as { purpose?: unknown; name?: unknown; includeIsos?: unknown };
  if (claims.purpose !== TOKEN_PURPOSE || typeof claims.name !== 'string')
    throw new Error('Not a backup token.');
  return { name: claims.name, includeIsos: claims.includeIsos === true };
}

// GET <location>/vm/backup/:token
export async function handleBackupDownload(req: Request, res: Response) {
  let archive: Awaited<ReturnType<typeof backupArchive>>;
  let name: string;
  try {
    const token = readToken(req.params.token ?? '');
    name = token.name;
    archive = await backupArchive(token.name, token.includeIsos);
  } catch (exc) {
    res
      .status(exc instanceof jwt.JsonWebTokenError ? 403 : 409)
      .type('text/plain')
      .send(exc instanceof Error ? exc.message : String(exc));
    return;
  }

  const ascii = archive.fileName.replace(/[^A-Za-z0-9._-]/g, '_');
  res.status(200);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Length', String(archive.size));
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(
      archive.fileName
    )}`
  );
  res.setHeader('Cache-Control', 'no-store');
  // Keeps reverse proxies like nginx from buffering the whole archive.
  res.setHeader('X-Accel-Buffering', 'no');

  let closed = false;
  res.on('close', () => (closed = true));
  const write = (chunk: Uint8Array) =>
    new Promise<void>((resolve, reject) => {
      if (closed) return reject(new Error('The download was cancelled.'));
      if (res.write(chunk)) return resolve();
      const done = () => {
        res.off('drain', done);
        res.off('close', done);
        closed ? reject(new Error('The download was cancelled.')) : resolve();
      };
      res.once('drain', done);
      res.once('close', done);
    });

  try {
    await writeZip(archive.entries, write, archive.check);
    res.end();
    // For "last backup" on the dashboard; the server sent everything, the
    // browser has it once it arrives.
    db.insert(domainActions)
      .values({
        domain: name,
        timestamp: new Date(),
        action: 'backup',
        value: archive.size,
      })
      .run();
  } catch (exc) {
    // The browser marks the download as failed, it is shorter than
    // announced.
    console.error('Backup failed:', exc);
    res.destroy();
  }
}
