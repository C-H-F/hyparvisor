import { describe, expect, test } from 'bun:test';
import {
  parseGithubKey,
  parseSavedServers,
  parseSubkeys,
  parseUpdateServer,
  serverUrl,
  withSavedServer,
} from './updateServerConfig.js';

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
    // A section of that name that Hyparvisor did not write.
    expect(
      parseUpdateServer(
        repoConf('Never'),
        '[core]\nInclude = x\n\n[hyparvisor]\nServer = http://elsewhere\n'
      )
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

const MASTER = '89061F8FC107B99D72AAAF50714C4CC65C4E1E2A';
const GITHUB = '922D2671C5D6382BFC6D33B1B27E882ADDB45B9A';
// gpg --with-colons --list-keys of a host from setup.sh.
const keyring = (pub: string, withGithub = true) =>
  [
    `pub:${pub}:255:22:714C4CC65C4E1E2A:1794174245:::-:::cSC:::::ed25519::`,
    `fpr:::::::::${MASTER}:`,
    'sub:f:255:22:E0D1EFF2FA4D8DEA:1794174372:1825710372:::::s:::::ed25519::',
    'fpr:::::::::B3AD4E11BD584F04438140A2E0D1EFF2FA4D8DEA:',
    ...(withGithub
      ? [
          'sub:f:255:22:B27E882ADDB45B9A:1794174869:1825710869:::::s:::::ed25519::',
          `fpr:::::::::${GITHUB}:`,
        ]
      : []),
  ].join('\n');

describe('parseGithubKey', () => {
  test('trusts a valid master key with its github subkey', () => {
    expect(parseGithubKey(keyring('f'), MASTER, GITHUB)).toBe('trusted');
  });
  test('asks for the subkey when pacman does not know it yet', () => {
    expect(parseGithubKey(keyring('f', false), MASTER, GITHUB)).toBe(
      'missing-subkey'
    );
  });
  test('needs a trusted master key', () => {
    expect(parseGithubKey(keyring('-'), MASTER, GITHUB)).toBe('untrusted');
    expect(parseGithubKey('', MASTER, GITHUB)).toBe('untrusted');
  });
});

describe('parseSubkeys', () => {
  test('reads the master and the github subkey', () => {
    expect(
      parseSubkeys(
        `# Signing subkeys of ${MASTER}: <name> <fingerprint>\ngitea B3AD4E11BD584F04438140A2E0D1EFF2FA4D8DEA\ngithub ${GITHUB}\n`
      )
    ).toEqual({ master: MASTER, github: GITHUB });
  });
});

describe('parseSavedServers', () => {
  test('reads the saved servers and leaves out what does not fit', () => {
    expect(
      parseSavedServers(
        JSON.stringify([
          { name: 'Dev', url: 'http://10.0.1.9:13000', signed: false },
          { name: 'Broken', url: 'ftp://x', signed: true },
          { name: '', url: 'http://x', signed: true },
          'nonsense',
        ])
      )
    ).toEqual([{ name: 'Dev', url: 'http://10.0.1.9:13000', signed: false }]);
  });

  test('is empty without a value or with invalid JSON', () => {
    expect(parseSavedServers(null)).toEqual([]);
    expect(parseSavedServers('{')).toEqual([]);
    expect(parseSavedServers('{"name":"x"}')).toEqual([]);
  });
});

describe('withSavedServer', () => {
  const dev = { name: 'Dev', url: 'http://10.0.1.9:13000', signed: false };
  const gitea = { name: 'Gitea', url: 'https://gitea.example/r', signed: true };
  test('adds sorted by name and replaces one of the same name', () => {
    expect(withSavedServer([gitea], dev)).toEqual([dev, gitea]);
    const moved = { ...dev, url: 'http://10.0.1.9:3000' };
    expect(withSavedServer([dev, gitea], moved)).toEqual([moved, gitea]);
  });
});
