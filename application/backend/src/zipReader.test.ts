import { describe, expect, test } from 'bun:test';
import { Readable } from 'node:stream';
import { writeZip, type ZipEntry } from './zip.js';
import { readZip } from './zipReader.js';

const entry = (name: string, content: Buffer): ZipEntry => ({
  name,
  size: content.length,
  modified: new Date(2026, 10, 21, 12, 30, 10),
  open: () => Readable.from([content]),
});

async function zip(entries: ZipEntry[]) {
  const chunks: Uint8Array[] = [];
  await writeZip(entries, async (chunk) => {
    chunks.push(chunk);
  });
  return Buffer.concat(chunks);
}

// Delivers the archive in small pieces, like a network upload.
function* pieces(data: Buffer, size: number) {
  for (let i = 0; i < data.length; i += size) yield data.subarray(i, i + size);
}

async function read(data: Buffer, skip: string[] = []) {
  const result: Record<string, string> = {};
  await readZip(Readable.from(pieces(data, 7)), async (entry, content) => {
    if (skip.includes(entry.name)) return;
    const parts: Buffer[] = [];
    for await (const chunk of content) parts.push(Buffer.from(chunk));
    result[entry.name] = Buffer.concat(parts).toString();
    expect(entry.modified.getFullYear()).toBe(2026);
  });
  return result;
}

describe('readZip', () => {
  const entries = [
    entry('manifest.json', Buffer.from('{"a":1}')),
    entry('empty', Buffer.alloc(0)),
    entry('files/var/lib/disk ä.qcow2', Buffer.from('x'.repeat(10_000))),
  ];

  test('reads what writeZip wrote', async () => {
    const result = await read(await zip(entries));
    expect(Object.keys(result)).toEqual([
      'manifest.json',
      'empty',
      'files/var/lib/disk ä.qcow2',
    ]);
    expect(result['manifest.json']).toBe('{"a":1}');
    expect(result['files/var/lib/disk ä.qcow2'].length).toBe(10_000);
  });

  test('skips entries that are not read', async () => {
    const result = await read(await zip(entries), ['manifest.json']);
    expect(result['files/var/lib/disk ä.qcow2'].length).toBe(10_000);
  });

  test('finds damaged content', async () => {
    const data = await zip(entries);
    const at = data.indexOf('xxxx');
    data[at] = 'y'.charCodeAt(0);
    await expect(read(data)).rejects.toThrow('damaged');
  });

  test('finds an incomplete archive', async () => {
    const data = await zip(entries);
    await expect(read(data.subarray(0, 5000))).rejects.toThrow('incomplete');
  });

  test('reads archives of Python without compression', async () => {
    if (!Bun.which('python3')) return;
    const dir = (await Bun.$`mktemp -d`.text()).trim();
    try {
      await Bun.write(`${dir}/a.txt`, 'hello');
      await Bun.$`python3 -I -c ${'import sys, zipfile; zipfile.ZipFile(sys.argv[1], "w").write(sys.argv[2], "a.txt")'} ${dir}/a.zip ${dir}/a.txt`.quiet();
      const data = Buffer.from(await Bun.file(`${dir}/a.zip`).arrayBuffer());
      expect((await read(data))['a.txt']).toBe('hello');
    } finally {
      await Bun.$`rm -rf ${dir}`.quiet();
    }
  });

  test('refuses archives with sizes only after the data', async () => {
    if (!Bun.which('bsdtar')) return;
    const dir = (await Bun.$`mktemp -d`.text()).trim();
    try {
      await Bun.write(`${dir}/a.txt`, 'hello');
      await Bun.$`cd ${dir} && bsdtar --format zip --options zip:compression=store -cf a.zip a.txt`.quiet();
      const data = Buffer.from(await Bun.file(`${dir}/a.zip`).arrayBuffer());
      await expect(read(data)).rejects.toThrow('not known in advance');
    } finally {
      await Bun.$`rm -rf ${dir}`.quiet();
    }
  });
});
