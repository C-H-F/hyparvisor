import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';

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

export const updateServer = z.object({
  // null: Hyparvisor is not updated with the system.
  server: z.string().nullable(),
  // false: packages are installed without checking their signature.
  signed: z.boolean(),
  github: z.string(),
});
export type UpdateServer = z.infer<typeof updateServer>;

// The file of update-server.sh, and whether pacman.conf includes it.
export function parseUpdateServer(
  repoConf: string | null,
  pacmanConf: string
): Omit<UpdateServer, 'github'> {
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

const readOrNull = (path: string) =>
  readFile(path, 'utf8').catch(() => null);

export async function getUpdateServer(): Promise<UpdateServer> {
  const [repoConf, pacmanConf] = await Promise.all([
    readOrNull(REPO_CONF),
    readOrNull(PACMAN_CONF),
  ]);
  return {
    ...parseUpdateServer(repoConf, pacmanConf ?? ''),
    github: GITHUB_SERVER,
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
