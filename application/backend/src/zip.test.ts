import { describe, expect, test } from 'bun:test';
import { Readable } from 'node:stream';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip, zipSize, type ZipEntry } from './zip.js';

const entry = (name: string, content: string): ZipEntry => ({
  name,
  size: Buffer.byteLength(content),
  modified: new Date(2026, 10, 21, 12, 30, 10),
  open: () => Readable.from([Buffer.from(content)]),
});

async function zip(entries: ZipEntry[]) {
  const chunks: Uint8Array[] = [];
  await writeZip(entries, async (chunk) => {
    chunks.push(chunk);
  });
  return Buffer.concat(chunks);
}

describe('zip', () => {
  const entries = [
    entry('domain.xml', '<domain/>'),
    entry('files/var/lib/disk ä.qcow2', 'x'.repeat(100_000)),
    entry('empty', ''),
  ];

  test('has the announced size', async () => {
    expect((await zip(entries)).length).toBe(zipSize(entries));
  });

  test('can be extracted', async () => {
    const unzip = Bun.which('bsdtar') ?? Bun.which('unzip');
    if (!unzip) return;
    const dir = await mkdtemp(join(tmpdir(), 'zip-test-'));
    try {
      await writeFile(join(dir, 'a.zip'), await zip(entries));
      const args = unzip.endsWith('bsdtar')
        ? ['-xf', 'a.zip']
        : ['-q', 'a.zip'];
      const proc = Bun.spawnSync([unzip, ...args], { cwd: dir });
      expect(proc.exitCode).toBe(0);
      expect(await readFile(join(dir, 'domain.xml'), 'utf8')).toBe(
        '<domain/>'
      );
      expect(
        (await readFile(join(dir, 'files/var/lib/disk ä.qcow2'))).length
      ).toBe(100_000);
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  test('fails when a file changed its size', async () => {
    const changed = { ...entry('a', 'abc'), size: 2 };
    await expect(zip([changed])).rejects.toThrow('a has changed.');
    const shrunk = { ...entry('a', 'abc'), size: 4 };
    await expect(zip([shrunk])).rejects.toThrow('a has changed.');
  });
});
