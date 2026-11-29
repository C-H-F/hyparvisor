import { $ } from "bun";
import { chmod, lstat, mkdir, mkdtemp, readdir, rm, symlink } from "fs/promises";
import { homedir, networkInterfaces, tmpdir } from "os";
import { join, resolve, sep } from "path";

const task = process.argv[2];

// #region signing keys
// The master key only certifies subkeys and should stay offline. Each use
// (manual releases, Gitea, GitHub, ...) gets its own signing subkey, which can
// be revoked on its own.
//
// setup.sh embeds only the public master key and trusts it. The subkeys are
// bound to the master by its signature, so they can be distributed over any
// channel: keys/hyparvisor.asc in the repository and a Web Key Directory (WKD),
// from which pacman fetches unknown subkeys.
const SETUP_PATH = join(import.meta.dir, "..", "setup.sh");
const REPO_ROOT = resolve(import.meta.dir, "..");
const KEYS_DIR = join(REPO_ROOT, "keys");
const PUBLIC_KEY_PATH = join(KEYS_DIR, "hyparvisor.asc");
const SUBKEYS_PATH = join(KEYS_DIR, "subkeys.txt");
const KEY_BEGIN = "# BEGIN SIGNING KEY";
const KEY_END = "# END SIGNING KEY";

function fail(message: string): never {
  console.error(`❌ ${message}`);
  process.exit(1);
}

// Runs gpg interactively, so that pinentry can ask for the passphrase.
async function gpgInteractive(args: string[]) {
  const proc = Bun.spawn(["gpg", ...args], {
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await proc.exited) !== 0) fail(`gpg ${args[0]} failed.`);
}

// Runs gpg non-interactively and returns its raw output. "home" selects
// another keyring than the default one.
async function gpgBytes(args: string[], home?: string) {
  const homeArgs = home ? ["--homedir", home] : [];
  const proc = Bun.spawn(["gpg", "--batch", ...homeArgs, ...args], {
    stdin: "inherit",
    stdout: "pipe",
    stderr: "inherit",
  });
  const output = new Uint8Array(await new Response(proc.stdout).arrayBuffer());
  if ((await proc.exited) !== 0) fail(`gpg ${args.join(" ")} failed.`);
  return output;
}

async function gpgOutput(args: string[], home?: string) {
  return new TextDecoder().decode(await gpgBytes(args, home));
}

type ColonKey = {
  fingerprint: string;
  secret: string;
  subkeys: string[];
  emails: string[];
};

// Parses "gpg --with-colons" output into primary keys and their subkeys.
function parseColons(output: string) {
  const keys: ColonKey[] = [];
  let pending: "primary" | "subkey" | null = null;
  let secret = "";
  for (const line of output.split("\n")) {
    const fields = line.split(":");
    if (fields[0] === "sec" || fields[0] === "pub") {
      pending = "primary";
      secret = fields[14] ?? "";
    } else if (fields[0] === "ssb" || fields[0] === "sub") {
      pending = "subkey";
    } else if (fields[0] === "fpr" && pending) {
      if (pending === "primary")
        keys.push({ fingerprint: fields[9], secret, subkeys: [], emails: [] });
      else keys.at(-1)?.subkeys.push(fields[9]);
      pending = null;
    } else if (fields[0] === "uid") {
      const email = /<([^<>\s]+@[^<>\s]+)>/.exec(fields[9] ?? "")?.[1];
      if (email) keys.at(-1)?.emails.push(email);
    }
  }
  return keys;
}

async function listSecretKeys() {
  return parseColons(await gpgOutput(["--with-colons", "--list-secret-keys"]));
}

async function readKeyBlock() {
  const text = await Bun.file(SETUP_PATH).text();
  const begin = text.indexOf(KEY_BEGIN + "\n");
  const end = text.indexOf(KEY_END + "\n");
  if (begin < 0 || end < begin) fail(`Key markers not found in ${SETUP_PATH}.`);
  const block = text.substring(begin + KEY_BEGIN.length + 1, end);
  const fingerprint = /^signing_key_fingerprint="([0-9A-F]*)"$/m.exec(block)?.[1] ?? "";
  return { text, begin, end, block, fingerprint };
}

// Names of the subkeys by fingerprint. Older versions kept them as comments
// in setup.sh, which are still read so that key:export can migrate them.
async function readSubkeyNames() {
  const names = new Map<string, string>();
  const { block } = await readKeyBlock();
  const file = Bun.file(SUBKEYS_PATH);
  const listed = (await file.exists()) ? await file.text() : "";
  for (const match of (block + "\n" + listed).matchAll(
    /^(?:# subkey )?([a-z0-9][a-z0-9-]*) ([0-9A-F]{40})$/gm,
  ))
    names.set(match[2], match[1]);
  return names;
}

async function exportArmored(master: string, filter?: string) {
  const args = ["--armor", "--export", "--export-options", "export-minimal"];
  if (filter) args.push("--export-filter", filter);
  const armored = (await gpgOutput([...args, master])).trim();
  if (!armored.startsWith("-----BEGIN PGP PUBLIC KEY BLOCK-----"))
    fail(`Could not export the public key ${master}. Is it in your keyring?`);
  return armored;
}

// Publishes the current public key of the master: the master alone goes to
// setup.sh, the master with all subkeys to keys/hyparvisor.asc.
async function writeKeys(master: string, names: Map<string, string>) {
  const masterOnly = await exportArmored(master, "drop-subkey=fpr -n");
  const full = await exportArmored(master);
  const key = parseColons(
    await gpgOutput(["--with-colons", "--list-keys", master]),
  ).find((x) => x.fingerprint === master);

  const { text, begin, end } = await readKeyBlock();
  const block =
    `${KEY_BEGIN}\n` +
    `# The master key only. pacman fetches its signing subkeys from the WKD,\n` +
    `# or they are added from keys/hyparvisor.asc.\n` +
    `signing_key_fingerprint="${master}"\n` +
    `signing_key='${masterOnly}'\n`;
  await Bun.write(SETUP_PATH, text.substring(0, begin) + block + text.substring(end));
  console.log(`📝 Updated the master key in ${SETUP_PATH}`);

  const subkeyLines = (key?.subkeys ?? [])
    .filter((fpr) => names.has(fpr))
    .map((fpr) => `${names.get(fpr)} ${fpr}\n`)
    .join("");
  await mkdir(KEYS_DIR, { recursive: true });
  await Bun.write(PUBLIC_KEY_PATH, full + "\n");
  await Bun.write(
    SUBKEYS_PATH,
    `# Signing subkeys of ${master}: <name> <fingerprint>\n${subkeyLines}`,
  );
  console.log(`📝 Updated the public key with all subkeys in ${PUBLIC_KEY_PATH}`);
}

async function createMasterKey(userId: string | undefined) {
  if (!userId || !/^[^<>]+ <[^<>@\s]+@[^<>\s]+>$/.test(userId))
    fail('Usage: bun run key:master "Name <email@example.com>"');
  const before = new Set((await listSecretKeys()).map((x) => x.fingerprint));
  // Certify only, no expiry: the master key never signs packages itself.
  await gpgInteractive(["--quick-generate-key", userId, "ed25519", "cert", "never"]);
  const created = (await listSecretKeys()).filter((x) => !before.has(x.fingerprint));
  if (created.length !== 1) fail("Could not determine the new master key.");
  const master = created[0].fingerprint;
  console.log(`🔑 Created master key ${master}`);
  await writeKeys(master, new Map());
}

async function createSubkey(args: string[]) {
  const name = args[0];
  if (!name || !/^[a-z0-9][a-z0-9-]*$/.test(name))
    fail("Usage: bun run key:subkey <name> [--expire 1y] [--out <file>]");
  const option = (flag: string) => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const expire = option("--expire") ?? "1y";
  const out = resolve(
    option("--out") ?? join(homedir(), `hyparvisor-signing-${name}.asc`),
  );
  // A secret key must never end up in the repository.
  if (out === REPO_ROOT || out.startsWith(REPO_ROOT + sep))
    fail(`Refusing to write a secret key into the repository: ${out}`);
  if (await Bun.file(out).exists()) fail(`${out} already exists.`);

  const { fingerprint: master } = await readKeyBlock();
  if (!master) fail("setup.sh contains no master key. Run key:master first.");
  if (name === DEBUG_KEY_NAME)
    fail(`"${DEBUG_KEY_NAME}" is reserved for the debug key, see key:debug.`);
  const names = await readSubkeyNames();
  if ([...names.values()].includes(name))
    fail(`A subkey named "${name}" already exists. Revoke it or choose another name.`);
  const key = (await listSecretKeys()).find((x) => x.fingerprint === master);
  // "#" marks a stub: only the subkeys are present, not the master itself.
  if (!key || key.secret.startsWith("#"))
    fail(`The secret master key ${master} is not available. Check GNUPGHOME.`);

  await gpgInteractive(["--quick-add-key", master, "ed25519", "sign", expire]);
  const after = (await listSecretKeys()).find((x) => x.fingerprint === master);
  const created = (after?.subkeys ?? []).filter((x) => !key.subkeys.includes(x));
  if (created.length !== 1) fail("Could not determine the new subkey.");
  const subkey = created[0];
  console.log(`🔑 Created subkey "${name}" ${subkey}`);

  // The trailing "!" exports exactly this subkey and only a stub of the master.
  const secret = await gpgOutput(["--armor", "--export-secret-subkeys", `${subkey}!`]);
  await Bun.write(out, secret);
  await chmod(out, 0o600);
  console.log(`📤 Exported the secret subkey to ${out}`);

  names.set(subkey, name);
  await writeKeys(master, names);
  console.log("🌐 Run key:wkd and upload the result to publish the new subkey.");
}

// Re-exports the public key after changes made with gpg directly, e.g. a
// revoked or extended subkey.
async function exportKeys() {
  const { fingerprint: master } = await readKeyBlock();
  if (!master) fail("setup.sh contains no master key. Run key:master first.");
  await writeKeys(master, await readSubkeyNames());
  console.log("🌐 Run key:wkd and upload the result to publish the changes.");
}

// z-base-32 as used by WKD: 160 bits of SHA-1 become 32 characters.
function zBase32(bytes: Uint8Array) {
  const alphabet = "ybndrfg8ejkmcpqxot1uwisza345h769";
  let bits = 0;
  let value = 0;
  let result = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      result += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) result += alphabet[(value << (5 - bits)) & 31];
  return result;
}

const WKD_HTACCESS = `# Keys are served as raw OpenPGP data and readable from any origin.
<IfModule mod_mime.c>
  ForceType application/octet-stream
</IfModule>
<IfModule mod_headers.c>
  Header always set Access-Control-Allow-Origin "*"
</IfModule>
`;

// Builds a Web Key Directory (direct method) from keys/hyparvisor.asc. The
// result is uploaded to the web root of the domain in the email address.
async function buildWkd(args: string[]) {
  const target = args[0];
  if (!target || target.startsWith("-"))
    fail("Usage: bun run key:wkd <output directory> [--domain example.com]");
  const domainIndex = args.indexOf("--domain");
  const domainOption = domainIndex >= 0 ? args[domainIndex + 1] : undefined;
  if (!(await Bun.file(PUBLIC_KEY_PATH).exists()))
    fail(`${PUBLIC_KEY_PATH} does not exist. Run key:master first.`);

  // A throwaway keyring, so that exactly the published key is used.
  const home = await mkdtemp(join(tmpdir(), "hyparvisor-wkd-"));
  try {
    await gpgOutput(["--quiet", "--import", PUBLIC_KEY_PATH], home);
    const keys = parseColons(await gpgOutput(["--with-colons", "--list-keys"], home));
    if (keys.length !== 1) fail(`${PUBLIC_KEY_PATH} must contain exactly one key.`);
    const [key] = keys;
    const domains = [...new Set(key.emails.map((x) => x.split("@")[1].toLowerCase()))];
    const domain = domainOption?.toLowerCase() ?? (domains.length === 1 ? domains[0] : undefined);
    if (!domain || !domains.includes(domain))
      fail(`Choose one of the domains with --domain: ${domains.join(", ")}`);

    const base = join(resolve(target), ".well-known", "openpgpkey");
    await rm(base, { recursive: true, force: true });
    await mkdir(join(base, "hu"), { recursive: true });
    await Bun.write(join(base, "policy"), "");
    await Bun.write(join(base, ".htaccess"), WKD_HTACCESS);
    for (const email of key.emails) {
      const [local, emailDomain] = email.split("@");
      if (emailDomain.toLowerCase() !== domain) continue;
      const hash = zBase32(
        new Uint8Array(new Bun.CryptoHasher("sha1").update(local.toLowerCase()).digest()),
      );
      // Binary key, reduced to the user ID of this address.
      const data = await gpgBytes(
        ["--export", "--export-options", "export-minimal",
          "--export-filter", `keep-uid=mbox=${email}`, key.fingerprint],
        home,
      );
      await Bun.write(join(base, "hu", hash), data);
      console.log(`🔑 ${email} → .well-known/openpgpkey/hu/${hash}`);
    }
    console.log(`📤 Upload the content of ${resolve(target)} to the web root of https://${domain}/`);
    console.log(`   Test: gpg --auto-key-locate clear,wkd --locate-external-keys <email>`);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
// The signing subkey for "deploy": a name from keys/subkeys.txt or a
// fingerprint, given with --sign or HYPARVISOR_SIGNING_KEY.
async function resolveSigningSubkey(value: string) {
  if (/^[0-9A-Fa-f]{40}$/.test(value)) return value.toUpperCase();
  const names = await readSubkeyNames();
  const match = [...names].find(([, name]) => name === value);
  if (!match)
    fail(`Unknown signing subkey "${value}". Known: ${[...names.values()].join(", ") || "none"}`);
  return match[0];
}

// Fails early if the secret part of the subkey is missing, instead of after
// the whole build.
async function checkSecretSubkey(subkey: string) {
  const proc = Bun.spawn(
    ["gpg", "--batch", "--with-colons", "--list-secret-keys", `${subkey}!`],
    { stdout: "pipe", stderr: "ignore" },
  );
  const lines = (await new Response(proc.stdout).text()).split("\n");
  await proc.exited;
  const index = lines.findIndex((x) => x === `fpr:::::::::${subkey}:`);
  const keyLine = (index > 0 ? lines[index - 1] : "").split(":");
  const usable = keyLine[0] === "ssb" || keyLine[0] === "sec";
  if (!usable || (keyLine[14] ?? "").startsWith("#"))
    fail(`The secret subkey ${subkey} is not in your keyring. Import it with gpg --import.`);
}

// "Name <email>" of the master key. pacman looks up unknown subkeys in the
// WKD of this address, taken from the PACKAGER field of the package.
async function packagerFromPublicKey() {
  if (!(await Bun.file(PUBLIC_KEY_PATH).exists())) return undefined;
  const output = await gpgOutput([
    "--with-colons", "--import-options", "show-only", "--import", PUBLIC_KEY_PATH,
  ]);
  const uid = output.split("\n").find((x) => x.startsWith("uid:"));
  return uid?.split(":")[9];
}

// The debug key signs test builds without asking for a passphrase. It is a
// key of its own, not a subkey of the master: a key without passphrase must
// only be trusted by test systems, never by every system from setup.sh. It
// lives in its own keyring outside of the repository.
const DEBUG_KEY_NAME = "debug";
const DEBUG_HOME = join(
  process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
  "hyparvisor",
  "debug-gnupg",
);
const DEBUG_PUBLIC_KEY = join(DEBUG_HOME, "hyparvisor-debug.asc");

async function debugKeyFingerprint() {
  if (!(await Bun.file(join(DEBUG_HOME, "pubring.kbx")).exists())) return null;
  const keys = parseColons(
    await gpgOutput(["--with-colons", "--list-secret-keys"], DEBUG_HOME),
  );
  return keys[0]?.fingerprint ?? null;
}

async function createDebugKey() {
  let fingerprint = await debugKeyFingerprint();
  if (fingerprint) {
    console.log(`🔑 The debug key ${fingerprint} already exists.`);
  } else {
    await mkdir(DEBUG_HOME, { recursive: true, mode: 0o700 });
    await chmod(DEBUG_HOME, 0o700);
    // An empty passphrase leaves the key unprotected, so signing never asks.
    await gpgOutput(
      ["--pinentry-mode", "loopback", "--passphrase", "",
        "--quick-generate-key", "Hyparvisor Debug <debug@hyparvisor.invalid>",
        "ed25519", "sign", "never"],
      DEBUG_HOME,
    );
    fingerprint = await debugKeyFingerprint();
    if (!fingerprint) fail("Could not create the debug key.");
    console.log(`🔑 Created the debug key ${fingerprint} in ${DEBUG_HOME}`);
  }
  await Bun.write(
    DEBUG_PUBLIC_KEY,
    await gpgOutput(["--armor", "--export", fingerprint], DEBUG_HOME),
  );
  console.log(`📤 Public key: ${DEBUG_PUBLIC_KEY} (also served by "bun run serve")`);
  console.log("   Trust it on a test system only:");
  console.log("   curl -O http://<build-machine>:3000/hyparvisor-debug.asc");
  console.log("   sudo pacman-key --add hyparvisor-debug.asc");
  console.log(`   sudo pacman-key --lsign-key ${fingerprint}`);
}

// The key to sign packages with: the debug key, or a subkey by name or
// fingerprint. Returns null for unsigned builds.
type Signer = {
  // The key for gpg -u, with "!" for a subkey so gpg does not pick another.
  key: string;
  // Environment for makepkg and gpg: the keyring and the packager.
  env: Record<string, string | undefined>;
};

async function resolveSigner(name: string): Promise<Signer | null> {
  if (!name) return null;
  if (name === DEBUG_KEY_NAME) {
    const fingerprint = await debugKeyFingerprint();
    if (!fingerprint) fail("There is no debug key yet. Run key:debug first.");
    console.log(`🔏 Signing with the debug key ${fingerprint} (test systems only)`);
    // gpg uses this keyring then, also when makepkg runs it.
    return { key: fingerprint, env: { GNUPGHOME: DEBUG_HOME } };
  }
  const subkey = await resolveSigningSubkey(name);
  await checkSecretSubkey(subkey);
  const packager = process.env.PACKAGER || (await packagerFromPublicKey());
  console.log(`🔏 Signing with ${name === subkey ? subkey : `"${name}" ${subkey}`}`);
  console.log(`📦 Packager: ${packager ?? "(not set)"}`);
  return { key: `${subkey}!`, env: { PACKAGER: packager } };
}

// "--sign <name>", or HYPARVISOR_SIGNING_KEY.
function signerName(args: string[], usage: string) {
  const index = args.indexOf("--sign");
  if (index >= 0 && !args[index + 1]) fail(usage);
  return (index >= 0 ? args[index + 1] : process.env.HYPARVISOR_SIGNING_KEY) ?? "";
}

const SYSTEM_DIR = join(import.meta.dir, "system");

// The package files of the pkgver in the PKGBUILD, which makepkg updates on
// every build: the packages of the last build.
async function currentPackages() {
  const proc = Bun.spawn(["makepkg", "--packagelist"], {
    cwd: SYSTEM_DIR,
    stdout: "pipe",
    stderr: "inherit",
  });
  const output = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) fail("makepkg --packagelist failed.");
  return output.split("\n").filter(Boolean);
}

// Signs packages like makepkg does, e.g. after the passphrase prompt of a
// build timed out. Existing signatures are replaced.
async function signPackages(files: string[], signer: Signer) {
  for (const file of files) {
    if (!(await Bun.file(file).exists())) fail(`${file} has not been built yet. Run deploy first.`);
    const proc = Bun.spawn(
      ["gpg", "--detach-sign", "--use-agent", "--no-armor", "--yes", "-u", signer.key, file],
      { env: { ...process.env, ...signer.env }, stdin: "inherit", stdout: "inherit", stderr: "inherit" },
    );
    if ((await proc.exited) !== 0) fail(`Could not sign ${file}.`);
    console.log(`🔏 Signed ${file.split(sep).pop()}`);
  }
}

// Signs the packages of the last build: bun run sign --sign <name>
async function signLastBuild(args: string[]) {
  const signer = await resolveSigner(signerName(args, "Usage: bun run sign --sign <subkey name>"));
  if (!signer) fail("Usage: bun run sign --sign <subkey name> (or set HYPARVISOR_SIGNING_KEY)");
  await signPackages(await currentPackages(), signer);
  await updateRepository(SYSTEM_DIR, signer);
}

// makepkg exit codes, from /usr/share/makepkg/util/error.sh.
const MAKEPKG_ALREADY_BUILT = 13;
const MAKEPKG_SIGNING_FAILED = 16;

// Builds the pacman package with makepkg, signed if a subkey is chosen.
// --force rebuilds a version that has been built already.
async function buildPackage(args: string[]) {
  const usage = "Usage: bun run deploy [--sign <subkey name>] [--force]";
  // makepkg runs "bun run dist" itself, never "deploy" again.
  if (process.env.HYPARVISOR_PACKAGING)
    fail("deploy must not be called from within makepkg. Use dist there.");
  const signer = await resolveSigner(signerName(args, usage));
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...signer?.env,
    HYPARVISOR_PACKAGING: "1",
  };
  const makepkgArgs = ["makepkg", "-s"];
  if (args.includes("--force")) makepkgArgs.push("-f");
  if (signer) makepkgArgs.push("--sign", "--key", signer.key);
  else console.log("⚠️  Building an unsigned package. Use --sign <name> or HYPARVISOR_SIGNING_KEY.");
  const proc = Bun.spawn(makepkgArgs, {
    cwd: SYSTEM_DIR,
    env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await proc.exited;
  if (code === MAKEPKG_ALREADY_BUILT) {
    // Nothing changed since the last build. Only a missing signature is
    // worth doing something about, a rebuild would give the same package.
    const files = await currentPackages();
    const unsigned = [];
    for (const file of files) if (!(await Bun.file(file + ".sig").exists())) unsigned.push(file);
    if (signer && unsigned.length > 0) {
      console.log("ℹ️  This version has been built already, it only lacks a signature.");
      await signPackages(unsigned, signer);
    } else {
      console.log("ℹ️  This version has been built already. Use --force to build it again.");
    }
  } else if (code === MAKEPKG_SIGNING_FAILED) {
    // The package has been built, signing it can be repeated on its own.
    await updateRepository(SYSTEM_DIR, null);
    fail("Signing failed, the package is unsigned. Sign it with: bun run sign --sign <name>");
  } else if (code !== 0) {
    fail(`makepkg failed with exit code ${code}.`);
  }
  await updateRepository(SYSTEM_DIR, signer);
}
// #endregion signing keys

const LATEST_PACKAGE = "hyparvisor-latest-x86_64.pkg.tar.zst";

// Points hyparvisor-latest-x86_64.pkg.tar.zst (and .sig) at the newest
// package, so that it can be installed without knowing its version.
async function linkLatestPackage(dir: string) {
  const packages = (await readdir(dir)).filter((x) =>
    /^hyparvisor-.*\.pkg\.tar\.zst$/.test(x),
  );
  const stats = await Promise.all(packages.map((x) => lstat(join(dir, x))));
  // Only real packages, no links like the latest one itself.
  const newest = packages
    .map((name, i) => ({ name, stat: stats[i] }))
    .filter((x) => x.stat.isFile())
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)[0]?.name;
  if (!newest) return null;
  const link = async (name: string, target: string | null) => {
    await rm(join(dir, name), { force: true });
    if (target) await symlink(target, join(dir, name));
  };
  await link(LATEST_PACKAGE, newest);
  // Without a signature, an old one must not stay next to the new package.
  const signed = await Bun.file(join(dir, newest + ".sig")).exists();
  await link(LATEST_PACKAGE + ".sig", signed ? newest + ".sig" : null);
  console.log(`🔗 ${LATEST_PACKAGE} → ${newest}${signed ? " (signed)" : ""}`);
  return newest;
}

const REPOSITORY = "hyparvisor";
const REPOSITORY_FILES = /^\/hyparvisor\.(db|files)(\.tar\.gz)?(\.sig)?$/;

// A pacman repository [hyparvisor] with only the newest package, which
// hosts update from when "bun run serve" is their update server. Signed
// with the package, so hosts that require signatures accept it.
async function updateRepository(dir: string, signer: Signer | null) {
  const newest = await linkLatestPackage(dir);
  if (!newest) return;
  for (const x of await readdir(dir))
    if (REPOSITORY_FILES.test("/" + x)) await rm(join(dir, x), { force: true });
  const signed = await Bun.file(join(dir, newest + ".sig")).exists();
  const args = ["repo-add", "--quiet"];
  if (signer && signed) args.push("--sign", "--key", signer.key);
  args.push(`${REPOSITORY}.db.tar.gz`, newest);
  const proc = Bun.spawn(args, {
    cwd: dir,
    env: { ...process.env, ...signer?.env },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await proc.exited) !== 0) fail("repo-add failed.");
  console.log(`🗃️  Repository [${REPOSITORY}] → ${newest}${signer && signed ? " (signed)" : ""}`);
}

const pkg = await Bun.file("./package.json").json();
const projects: string[] = Array.isArray(pkg.workspaces) ? pkg.workspaces : [];

if (projects.length === 0) {
  console.error("❌ No workspaces found in package.json!");
  process.exit(1);
}

switch (task) {
  case "key-master":
    await createMasterKey(process.argv[3]);
    break;
  case "key-subkey":
    await createSubkey(process.argv.slice(3));
    break;
  case "deploy":
    await buildPackage(process.argv.slice(3));
    break;
  case "sign":
    await signLastBuild(process.argv.slice(3));
    break;
  case "key-export":
    await exportKeys();
    break;
  case "key-debug":
    await createDebugKey();
    break;
  case "key-wkd":
    await buildWkd(process.argv.slice(3));
    break;
  case "serve": {
    const srv = Bun.serve({
      port: Number(process.env.PORT) || 3000,
      async fetch(req) {
        const url = new URL(req.url);
        const currentDir = import.meta.dir;
        const systemDir = join(currentDir, "system");
        if (url.pathname === "/") {
          const files = await readdir(systemDir);
          return new Response(
            `
            <!doctype html>
            <html lang="en">
              <head><title>Index of /</title></head>
              <body>
                <h1>Index of /</h1>
                <ul>
                  <li><a href="/setup.sh">setup.sh</a></li>
                  ${(await Bun.file(DEBUG_PUBLIC_KEY).exists()) ? '<li><a href="/hyparvisor-debug.asc">hyparvisor-debug.asc</a></li>' : ''}
                ${files
                  .filter(
                    (x) =>
                      /\.pkg\.tar\.zst(\.sig)?$/.test(x) ||
                      REPOSITORY_FILES.test("/" + x),
                  )
                  .map(
                    (x) => `
                  <li><a href="/${x}">${x}</a></li>
                `,
                  ).join('')}
                </ul>
              </body>
              </html>
          `,
            { status: 200, headers: { "Content-Type": "text/html" } },
          );
        }

        if (url.pathname === "/hyparvisor-debug.asc") {
          const key = Bun.file(DEBUG_PUBLIC_KEY);
          if (await key.exists()) {
            console.log(`📤 Serving: ${url.pathname}`);
            return new Response(key);
          }
        }

        const filePath =
          url.pathname === "/setup.sh"
            ? join(currentDir, "..", "setup.sh")
            : join(systemDir, url.pathname);

        console.log(filePath);
        const file = Bun.file(filePath);

        if (
          (url.pathname === "/setup.sh" ||
            /\.pkg\.tar\.zst(\.sig)?$/.test(url.pathname) ||
            REPOSITORY_FILES.test(url.pathname)) &&
          (await file.exists())
        ) {
          console.log(`📤 Serving: ${url.pathname} (${file.size} bytes)`);
          return new Response(file);
        }

        console.log(`❌ 404: ${url.pathname}`);
        return new Response("Not Found", { status: 404 });
      },
    });
    console.log(`🌐 Serving at ${srv.protocol}://${srv.hostname}:${srv.port}`);

    for (const v of Object.values(networkInterfaces())) {
      if (!v) continue;
      for (const iface of v)
        if (!iface.internal) {
          if (iface.family === "IPv4")
            console.log(`  - ${srv.protocol}://${iface.address}:${srv.port}`);
          if (iface.family === "IPv6")
            console.log(`  - ${srv.protocol}://[${iface.address}]:${srv.port}`);
        }
    }
    break;
  }
  case "dist":
    try {
      await $`bun run clean`;
      await $`bun run build`;
      await $`mkdir -p _dist/html_root`;
      await $`cp -R backend/_dist/. _dist/`;
      await $`cp -R frontend/_dist/. _dist/html_root/`;
    } catch {
      console.error("Dist task failed.");
      process.exit(1);
    }
    break;
  // biome-ignore lint/suspicious/noFallthroughSwitchClause: clean also runs in every workspace.
  case "clean":
    await $`rm -rf _dist`;
    // Cleanup stuff from makepkg in system folder too.
    await $`rm -rf system/pkg`;
    await $`rm -rf system/src`;
    await $`rm -rf system/hyparvisor`;
    await $`find system -name "hyparvisor-*.pkg.tar.zst" -delete`;
    await $`find system -name "hyparvisor-*.pkg.tar.zst.sig" -delete`;
    await $`find system -maxdepth 1 -name "bun-linux-*.zip" -delete`;
  // no break. Call clean for all workspaces too.
  default: {
    let success = true;
    const promises = projects.map(async (dir) => {
      try {
        await $`bun run ${task}`.cwd("./" + dir);
        // console.log(dir, x.stdout);
      } catch (ex: any) {
        success = false;
        if (ex.stdout && ex.stdout.length > 0)
          console.log(
            dir,
            "\n  " + ex.stdout.toString().replace(/\n/g, "\n  "),
          );
        if (ex.stderr && ex.stderr.length > 0)
          console.error(
            dir,
            "\n  " + ex.stderr.toString().replace(/\n/g, "\n  "),
          );
      }
    });
    await Promise.all(promises);
    if (!success) process.exit(1);

    break;
  }
}
