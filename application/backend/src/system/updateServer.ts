import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { db } from '../database/drizzle.js';
import { keyValues } from '../database/schema.js';
import subkeysTxt from '../../../../keys/subkeys.txt';

const execFileAsync = promisify(execFile);

// The server Hyparvisor updates itself from: a pacman repository
// [hyparvisor], updated with the rest of the system. update-server.sh
// writes it as root; reading needs no rights.

const SCRIPT = '/usr/lib/hyparvisor/scripts/update-server.sh';
const REPO_CONF = '/etc/pacman.d/hyparvisor-update.conf';
const PACMAN_CONF = '/etc/pacman.conf';

// The latest release on GitHub, built and signed by its workflow.
export const GITHUB_SERVER =
  'https://github.com/C-H-F/hyparvisor/releases/latest/download';

// As update-server.sh checks it: http or https, a host, an optional port
// and path.
export const serverUrl = z
  .string()
  .regex(
    /^https?:\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?(\/[A-Za-z0-9._~%/-]*)?$/,
    'Enter an http or https address, such as http://build-machine:3000.'
  );

// Whether pacman accepts the packages of the GitHub releases: it trusts
// the master key and knows its subkey "github". A subkey pacman does not
// know yet needs "pacman-key --refresh-keys <master>" first.
export const githubKey = z.enum(['trusted', 'missing-subkey', 'untrusted']);
export type GithubKey = z.infer<typeof githubKey>;

export const updateServer = z.object({
  // null: Hyparvisor is not updated with the system.
  server: z.string().nullable(),
  // false: packages are installed without checking their signature.
  signed: z.boolean(),
  github: z.string(),
  // An administrator chose a server or "off". Until then the dashboard and
  // the messages ask for it; updates of Hyparvisor never change it.
  decided: z.boolean(),
  githubKey,
  // The fingerprint of the master key, for pacman-key.
  master: z.string().nullable(),
});
export type UpdateServer = z.infer<typeof updateServer>;

// The file of update-server.sh, and whether pacman.conf includes it.
export function parseUpdateServer(
  repoConf: string | null,
  pacmanConf: string
): Pick<UpdateServer, 'server' | 'signed'> {
  const included = pacmanConf
    .split('\n')
    .some((x) => x.trim() === '[hyparvisor]');
  const value = (key: string) =>
    repoConf
      ?.split('\n')
      .map((x) => /^\s*(\w+)\s*=\s*(.*?)\s*$/.exec(x))
      .find((x) => x?.[1] === key)?.[2] ?? null;
  const server = included ? value('Server') : null;
  return { server, signed: !server || value('SigLevel') !== 'Never' };
}

const readOrNull = (path: string) => readFile(path, 'utf8').catch(() => null);

// keys/subkeys.txt: "# Signing subkeys of <master>: ..." and
// "<name> <fingerprint>" lines.
export function parseSubkeys(text: string) {
  const master = /^#.*\b([0-9A-F]{40})\b/m.exec(text)?.[1] ?? null;
  const github = /^github\s+([0-9A-F]{40})\s*$/m.exec(text)?.[1] ?? null;
  return { master, github };
}
const KEYS = parseSubkeys(subkeysTxt);

// gpg --with-colons --list-keys <master> of the pacman keyring. Valid are
// keys of full or ultimate validity, as pacman-key --lsign-key gives them.
export function parseGithubKey(
  colons: string,
  master: string,
  subkey: string
): GithubKey {
  const lines = colons.split('\n').map((x) => x.split(':'));
  const valid = (x: string[] | undefined) => x?.[1] === 'f' || x?.[1] === 'u';
  // Each key line is followed by its fingerprint.
  const keyOf = (fpr: string) => {
    const i = lines.findIndex((x) => x[0] === 'fpr' && x[9] === fpr);
    return i > 0 ? lines[i - 1] : undefined;
  };
  const pub = keyOf(master);
  if (pub?.[0] !== 'pub' || !valid(pub)) return 'untrusted';
  const sub = keyOf(subkey);
  return sub?.[0] === 'sub' && valid(sub) ? 'trusted' : 'missing-subkey';
}

async function getGithubKey(): Promise<GithubKey> {
  if (!KEYS.master || !KEYS.github) return 'untrusted';
  // The keyring belongs to root but can be read by everyone.
  const output = await execFileAsync(
    'gpg',
    [
      '--homedir',
      '/etc/pacman.d/gnupg',
      '--batch',
      '--no-auto-check-trustdb',
      '--no-permission-warning',
      '--with-colons',
      '--list-keys',
      KEYS.master,
    ],
    { timeout: 10000 }
  ).then(
    (x) => x.stdout,
    () => ''
  );
  return parseGithubKey(output, KEYS.master, KEYS.github);
}

const DECIDED = 'update_server_decided' as const;

export function markUpdateServerDecided() {
  db.insert(keyValues)
    .values({ key: DECIDED, value: '1' })
    .onConflictDoUpdate({ target: keyValues.key, set: { value: '1' } })
    .run();
}

async function currentServer() {
  const [repoConf, pacmanConf] = await Promise.all([
    readOrNull(REPO_CONF),
    readOrNull(PACMAN_CONF),
  ]);
  return parseUpdateServer(repoConf, pacmanConf ?? '');
}

// A server set by hand, before the dashboard asked, counts as well.
function decided(server: string | null) {
  return (
    server !== null ||
    db
      .select({ value: keyValues.value })
      .from(keyValues)
      .where(eq(keyValues.key, DECIDED))
      .get()?.value === '1'
  );
}

export async function isUpdateServerDecided() {
  return decided((await currentServer()).server);
}

export async function getUpdateServer(): Promise<UpdateServer> {
  const [current, key] = await Promise.all([currentServer(), getGithubKey()]);
  return {
    ...current,
    github: GITHUB_SERVER,
    decided: decided(current.server),
    githubKey: key,
    master: KEYS.master,
  };
}

// The message of the script on failure, instead of the command line.
export async function setUpdateServer(server: string | null, signed: boolean) {
  const args = server
    ? ['set', serverUrl.parse(server), signed ? 'signed' : 'unsigned']
    : ['off'];
  try {
    await execFileAsync('sudo', ['-n', SCRIPT, ...args]);
  } catch (exc) {
    const stderr = (exc as { stderr?: unknown })?.stderr;
    throw new Error(
      typeof stderr === 'string' && stderr.trim()
        ? stderr.trim().replace(/^update-server: /, '')
        : 'Could not change the update server.'
    );
  }
}
