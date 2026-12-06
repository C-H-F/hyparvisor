import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { db } from '../database/drizzle.js';
import { keyValues } from '../database/schema.js';
import subkeysTxt from '../../../../keys/subkeys.txt';
import {
  type GithubKey,
  parseGithubKey,
  parseSavedServers,
  type SavedServer,
  withSavedServer,
  parseSubkeys,
  parseUpdateServer,
  serverUrl,
  type UpdateServer,
} from './updateServerConfig.js';

export { savedServer, serverUrl, updateServer } from './updateServerConfig.js';

const execFileAsync = promisify(execFile);

// The server Hyparvisor updates itself from: a pacman repository
// [hyparvisor] in /etc/pacman.d/hyparvisor.conf, updated with the rest of
// the system. update-server.sh writes it as root; reading needs no rights.

const SCRIPT = '/usr/lib/hyparvisor/scripts/update-server.sh';
const SERVER_CONF = '/etc/hyparvisor/update-server.conf';

const KEYS = parseSubkeys(subkeysTxt);

// The latest release on GitHub, built and signed by its workflow.
export const GITHUB_SERVER =
  'https://github.com/C-H-F/hyparvisor/releases/latest/download';

const readOrNull = (path: string) => readFile(path, 'utf8').catch(() => null);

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
const SAVED = 'update_servers_saved' as const;

function readSaved() {
  return parseSavedServers(
    db
      .select({ value: keyValues.value })
      .from(keyValues)
      .where(eq(keyValues.key, SAVED))
      .get()?.value
  );
}

function writeSaved(list: SavedServer[]) {
  const value = JSON.stringify(list);
  db.insert(keyValues)
    .values({ key: SAVED, value })
    .onConflictDoUpdate({ target: keyValues.key, set: { value } })
    .run();
}

// Saves a server under its name; one of the same name is replaced.
export function saveServer(entry: SavedServer) {
  writeSaved(withSavedServer(readSaved(), entry));
}

export function deleteSavedServer(name: string) {
  writeSaved(readSaved().filter((x) => x.name !== name));
}

export function markUpdateServerDecided() {
  db.insert(keyValues)
    .values({ key: DECIDED, value: '1' })
    .onConflictDoUpdate({ target: keyValues.key, set: { value: '1' } })
    .run();
}

async function currentServer() {
  return parseUpdateServer(await readOrNull(SERVER_CONF));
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
    saved: readSaved(),
  };
}

// Leaves the server out of pacman while it cannot be reached, and puts it
// back once it answers. Returns the servers it could not reach.
export async function checkUpdateServer(): Promise<string[]> {
  // Not installed, as in development
  if (!existsSync(SCRIPT)) return [];
  try {
    const { stdout } = await execFileAsync('sudo', ['-n', SCRIPT, 'check'], {
      timeout: 60000,
    });
    return [...stdout.matchAll(/^unreachable (\S+)/gm)].map((x) => x[1]);
  } catch (exc) {
    console.error('Could not check the update server:', exc);
    return [];
  }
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
