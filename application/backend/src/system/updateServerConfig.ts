import { z } from 'zod';

// The parts of the update server that need no host: the address as
// update-server.sh checks it, and what pacman's files and keyring say.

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

// A server an administrator saved under a name, to switch back to it
// later. Only this host knows it.
export const savedServer = z.object({
  name: z.string().trim().min(1).max(40),
  url: serverUrl,
  signed: z.boolean(),
});
export type SavedServer = z.infer<typeof savedServer>;

// The saved servers as the database keeps them, as JSON. Entries that do
// not fit, e.g. of a newer version, are left out instead of failing.
export function parseSavedServers(json: string | null | undefined) {
  let value: unknown;
  try {
    value = JSON.parse(json ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((x) => {
    const parsed = savedServer.safeParse(x);
    return parsed.success ? [parsed.data] : [];
  });
}

// Adds a server, or replaces the one of the same name, sorted by name.
export function withSavedServer(list: SavedServer[], entry: SavedServer) {
  return [...list.filter((x) => x.name !== entry.name), entry].sort((a, b) =>
    a.name.localeCompare(b.name)
  );
}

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
  saved: savedServer.array(),
});
export type UpdateServer = z.infer<typeof updateServer>;

// The file of update-server.sh, and whether pacman.conf includes it.
export function parseUpdateServer(
  repoConf: string | null,
  pacmanConf: string
): Pick<UpdateServer, 'server' | 'signed'> {
  // The block of pacman-repo.sh: the section and the include of the file.
  const lines = pacmanConf.split('\n').map((x) => x.trim());
  const at = lines.indexOf('[hyparvisor]');
  const included =
    at >= 0 &&
    lines.slice(at + 1).find((x) => x !== '') ===
      'Include = /etc/pacman.d/hyparvisor-update.conf';
  const value = (key: string) =>
    repoConf
      ?.split('\n')
      .map((x) => /^\s*(\w+)\s*=\s*(.*?)\s*$/.exec(x))
      .find((x) => x?.[1] === key)?.[2] ?? null;
  const server = included ? value('Server') : null;
  return { server, signed: !server || value('SigLevel') !== 'Never' };
}

// keys/subkeys.txt: "# Signing subkeys of <master>: ..." and
// "<name> <fingerprint>" lines.
export function parseSubkeys(text: string) {
  const master = /^#.*\b([0-9A-F]{40})\b/m.exec(text)?.[1] ?? null;
  const github = /^github\s+([0-9A-F]{40})\s*$/m.exec(text)?.[1] ?? null;
  return { master, github };
}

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
