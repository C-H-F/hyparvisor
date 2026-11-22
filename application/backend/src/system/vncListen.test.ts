import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  vncAddresses,
  vncChoices,
  vncTarget,
  withVncListen,
} from './vncListen.js';

const xml = readFileSync(
  new URL('../models/fixtures/domain/archlinux.xml', import.meta.url),
  'utf8'
);

describe('vncListen', () => {
  test('moves the display to another address and keeps the rest', () => {
    expect(vncAddresses(xml)).toEqual(['0.0.0.0']);
    const changed = withVncListen(xml, '127.0.0.1')!;
    expect(vncAddresses(changed)).toEqual(['127.0.0.1']);
    // The attribute libvirt also writes must match the element.
    expect(changed).toContain("listen='127.0.0.1'".replace(/'/g, '"'));
    expect(changed).toContain('passwd="secret"');
    expect(withVncListen(changed, '127.0.0.1')).toBe(null);
  });

  test('offers localhost, every adapter and the addresses of the host', () => {
    const choices = vncChoices({
      lo: [{ address: '127.0.0.1', internal: true, family: 'IPv4' } as any],
      'br-lan': [
        { address: '10.0.2.15', internal: false, family: 'IPv4' } as any,
        { address: 'fe80::1', internal: false, family: 'IPv6' } as any,
        { address: 'fd00::5', internal: false, family: 'IPv6' } as any,
      ],
    });
    expect(choices.map((x) => x.address)).toEqual([
      '127.0.0.1',
      '0.0.0.0',
      '10.0.2.15',
      'fd00::5',
    ]);
  });

  test('connects to the address the display listens on', () => {
    expect(vncTarget('127.0.0.1:0\n')).toEqual({
      host: '127.0.0.1',
      port: 5900,
    });
    expect(vncTarget(':3')).toEqual({ host: '127.0.0.1', port: 5903 });
    expect(vncTarget('10.0.2.15:1')).toEqual({ host: '10.0.2.15', port: 5901 });
    expect(vncTarget('[fd00::5]:2')).toEqual({ host: 'fd00::5', port: 5902 });
    expect(vncTarget('evil.example:1')).toBe(null);
  });
});
