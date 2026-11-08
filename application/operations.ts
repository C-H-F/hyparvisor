import { $ } from "bun";
import { readdir } from "fs/promises";
import { networkInterfaces } from "os";
import { join, resolve, sep } from "path";
import { homedir } from "os";
import { chmod } from "fs/promises";

const task = process.argv[2];

// #region signing keys
// The master key only certifies subkeys and should stay offline. Each use
// (manual releases, Gitea, GitHub, ...) gets its own signing subkey, which can
// be revoked on its own. setup.sh embeds the public key and trusts the master.
const SETUP_PATH = join(import.meta.dir, "..", "setup.sh");
const REPO_ROOT = resolve(import.meta.dir, "..");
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

async function gpgOutput(args: string[]) {
  const proc = Bun.spawn(["gpg", "--batch", ...args], {
    stdin: "inherit",
    stdout: "pipe",
    stderr: "inherit",
  });
  const output = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) fail(`gpg ${args.join(" ")} failed.`);
  return output;
}

type ColonKey = { fingerprint: string; secret: string; subkeys: string[] };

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
        keys.push({ fingerprint: fields[9], secret, subkeys: [] });
      else keys.at(-1)?.subkeys.push(fields[9]);
      pending = null;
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
  const names = new Map<string, string>();
  for (const match of block.matchAll(/^# subkey (\S+) ([0-9A-F]+)$/gm))
    names.set(match[2], match[1]);
  return { text, begin, end, fingerprint, names };
}

// Writes the current public key of the master (with all subkeys) to setup.sh.
async function writeKeyBlock(master: string, names: Map<string, string>) {
  const armored = (await gpgOutput(["--armor", "--export", master])).trim();
  if (!armored.startsWith("-----BEGIN PGP PUBLIC KEY BLOCK-----"))
    fail("Could not export the public key.");
  const key = parseColons(
    await gpgOutput(["--with-colons", "--list-keys", master]),
  ).find((x) => x.fingerprint === master);
  const subkeyLines = (key?.subkeys ?? [])
    .filter((fpr) => names.has(fpr))
    .map((fpr) => `# subkey ${names.get(fpr)} ${fpr}\n`)
    .join("");
  const { text, begin, end } = await readKeyBlock();
  const block =
    `${KEY_BEGIN}\n${subkeyLines}` +
    `signing_key_fingerprint="${master}"\n` +
    `signing_key='${armored}'\n`;
  await Bun.write(SETUP_PATH, text.substring(0, begin) + block + text.substring(end));
  console.log(`📝 Updated the signing key in ${SETUP_PATH}`);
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
  await writeKeyBlock(master, new Map());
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

  const { fingerprint: master, names } = await readKeyBlock();
  if (!master) fail("setup.sh contains no master key. Run key:master first.");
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
  await writeKeyBlock(master, names);
}
// #endregion signing keys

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
  case "serve":
    const srv = Bun.serve({
      port: 3000,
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
                ${files
                  .filter((x) => x.endsWith(".pkg.tar.zst"))
                  .map(
                    (x) => `
                  <li><a href="/${x}">${x}</a></li>
                `,
                  )}
                </ul>
              </body>
              </html>
          `,
            { status: 200, headers: { "Content-Type": "text/html" } },
          );
        }

        const filePath =
          url.pathname === "/setup.sh"
            ? join(currentDir, "..", "setup.sh")
            : join(systemDir, url.pathname);

        console.log(filePath);
        const file = Bun.file(filePath);

        if (
          (url.pathname === "/setup.sh" ||
            url.pathname.endsWith(".pkg.tar.zst")) &&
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
  case "deploy":
    try {
      await $`bun run clean`;
      await $`bun run build`;
      await $`mkdir -p _dist/html_root`;
      await $`cp -R backend/_dist/. _dist/`;
      await $`cp -R frontend/_dist/. _dist/html_root/`;
    } catch {
      console.error("Deploy task failed.");
      process.exit(1);
    }
    break;
  case "clean":
    await $`rm -rf _dist`;
    // Cleanup stuff from makepkg in system folder too.
    await $`rm -rf system/pkg`;
    await $`rm -rf system/src`;
    await $`rm -rf system/hyparvisor`;
    await $`find system -name "hyparvisor-*.pkg.tar.zst" -delete`;
  // no break. Call clean for all workspaces too.
  default:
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
