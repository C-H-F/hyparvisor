import { describe, expect, test } from 'bun:test';
import { parseUpdateServer, serverUrl } from './updateServer.js';

const pacmanConf = `[options]
Architecture = auto

[core]
Include = /etc/pacman.d/mirrorlist

[hyparvisor]
Include = /etc/pacman.d/hyparvisor-update.conf
`;
const repoConf = (siglevel: string) => `# Written by Hyparvisor
SigLevel = ${siglevel}
Server = http://10.0.1.5:3000
`;

describe('parseUpdateServer', () => {
  test('reads the server and whether signatures are required', () => {
    expect(
      parseUpdateServer(repoConf('Required DatabaseOptional'), pacmanConf)
    ).toEqual({ server: 'http://10.0.1.5:3000', signed: true });
    expect(parseUpdateServer(repoConf('Never'), pacmanConf)).toEqual({
      server: 'http://10.0.1.5:3000',
      signed: false,
    });
  });
  test('is off without the file or the repository in pacman.conf', () => {
    expect(parseUpdateServer(null, pacmanConf)).toEqual({
      server: null,
      signed: true,
    });
    expect(
      parseUpdateServer(repoConf('Never'), '[core]\nInclude = x\n')
    ).toEqual({ server: null, signed: true });
  });
});

describe('serverUrl', () => {
  test('accepts http and https servers', () => {
    for (const x of [
      'http://10.0.1.5:3000',
      'https://github.com/C-H-F/hyparvisor/releases/latest/download',
      'http://[fd00::1]:3000/repo/',
    ])
      expect(serverUrl.safeParse(x).success).toBe(true);
  });
  test('refuses anything pacman would read as more', () => {
    for (const x of [
      'file:///var/lib/repo',
      'http://a/$repo',
      'http://a\nServer = http://b',
      'http://a b',
      'ftp://a',
    ])
      expect(serverUrl.safeParse(x).success).toBe(false);
  });
});
