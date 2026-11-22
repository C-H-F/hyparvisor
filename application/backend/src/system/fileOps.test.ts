import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { copyEntry, isInside, moveEntry } from './fileOps.js';

const root = await mkdtemp(path.join(tmpdir(), 'hyparvisor-fileops-'));
afterAll(() => rm(root, { recursive: true, force: true }));
const at = (...x: string[]) => path.join(root, ...x);

describe('fileOps', () => {
  test('knows when a path lies inside a folder', () => {
    expect(isInside('/a/b/c', '/a/b')).toBe(true);
    expect(isInside('/a/b', '/a/b/')).toBe(true);
    expect(isInside('/a/bc', '/a/b')).toBe(false);
    expect(isInside('/a', '/a/b')).toBe(false);
    expect(isInside('/a/..b', '/a')).toBe(true);
  });

  test('copies files and folders without overwriting', async () => {
    await mkdir(at('src/sub'), { recursive: true });
    await writeFile(at('src/sub/x.txt'), 'hello');
    await copyEntry(at('src'), at('copy'));
    expect(await readFile(at('copy/sub/x.txt'), 'utf8')).toBe('hello');
    await writeFile(at('other.txt'), 'other');
    await expect(copyEntry(at('other.txt'), at('copy/sub/x.txt'))).rejects.toThrow(
      'already exists'
    );
    expect(await readFile(at('copy/sub/x.txt'), 'utf8')).toBe('hello');
    await expect(copyEntry(at('src'), at('src/sub/inner'))).rejects.toThrow(
      'into itself'
    );
  });

  test('moves without overwriting', async () => {
    await writeFile(at('a.txt'), 'a');
    await writeFile(at('b.txt'), 'b');
    await expect(moveEntry(at('a.txt'), at('b.txt'))).rejects.toThrow(
      'already exists'
    );
    await moveEntry(at('a.txt'), at('copy/a.txt'));
    expect(await readFile(at('copy/a.txt'), 'utf8')).toBe('a');
    await moveEntry(at('b.txt'), at('b.txt'));
    expect(await readFile(at('b.txt'), 'utf8')).toBe('b');
  });
});
