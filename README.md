# Hyparvisor

A **work in progress** web interface for managing libvirt on Arch Linux.

## Installation

### 1. Install the base system

Boot the Arch Linux installation disk and run the following command. To change the keyboard layout first, use `loadkeys` followed by your layout (e.g. `loadkeys de`).

**This erases the entire drive.**

```bash
curl -Ls https://raw.githubusercontent.com/C-H-F/hyparvisor/main/setup.sh | bash -s -- -d /dev/sda -k de -p
```

This installs a minimal Arch Linux system on `/dev/sda` using a German keyboard layout. Replace the drive and keyboard layout as needed. UEFI systems use systemd-boot, BIOS systems use Syslinux. By default the boot mode of the installation disk is used. To choose it explicitly, add `--boot-mode efi` or `--boot-mode bios`.

`-p` asks for the password of the new user. Without `-p` the password is `password`. The default username is `user`. See `setup.sh --help` for all options.

After the system reboots, ensure that it boots from your hard drive.

### 2. Install Hyparvisor

Hyparvisor is installed as a pacman package. Build it as described in [Building](#building) and serve it from your build machine:

```
cd application
bun run deploy
bun run serve
```

Ignore certificates to install the test package.
Then install and start it on the new system.

```
sudo pacman -U http://<build-machine>:3000/<package>.pkg.tar.zst
sudo pacman -S --needed base-devel
sudo systemctl enable --now hyparvisor
```

`base-devel` is required to install features from the web interface.

Hyparvisor listens on port 80. Log in as `root`. You have to choose a new password at the first login.

### 3. Keep Hyparvisor up to date

Under *System → Settings → Hyparvisor updates*, choose where new versions come from. The system update on *System → Updates* then updates Hyparvisor together with the other packages, with the same boot snapshot beforehand.

- **GitHub releases**: the latest release of this repository, signed by its workflow.
- **Other server**: a pacman repository `[hyparvisor]`, such as `bun run serve` on a build machine (`http://<build-machine>:3000`). `bun run deploy` and `bun run sign` keep the repository in `application/system` up to date with the newest package. Its packages must be signed by a key the host trusts, such as the [debug key](#debug-key). *Accept unsigned test builds* skips the check. Use it only for tests: whoever controls the server or the network in between can then install anything as root.

The setting adds the repository to `/etc/pacman.conf`, so `pacman -Syu` updates Hyparvisor as well. While the server cannot be reached, checking for updates and the system update fail.

## Security

Hyparvisor is meant for **one administrator in a trusted network**, such as a home lab. Keep this in mind before you put it anywhere else:

- **Everyone who can log in can take over the host.** User roles exist, but their permissions are not enforced yet. The terminal is a shell as the user `hyparvisor`, and through libvirt, the XML editor and the restore of backups, that user can define VMs with any host disk or QEMU option. Give accounts only to people you would give the root password.
- **No encryption of its own.** Hyparvisor speaks plain HTTP. Put it behind a reverse proxy with TLS, such as Caddy or nginx, before you reach it over a network you do not control. Behind HTTPS the session cookie is marked secure.
- **VM consoles listen only on the host itself** by default; Hyparvisor's console reaches them after the login. *System → VNC displays* can open them to all or one network adapter, but VNC itself has no password then: everyone who reaches the address sees and controls the VM.
- **Root rights are limited** to small scripts that check their arguments (`/usr/lib/hyparvisor/scripts`), see `/etc/sudoers.d/hyparvisor`. Features are built as packages without files of their own, from a repository that belongs to root.
- **Logins are slowed down** after three failed attempts per user and address, by one more minute for each further attempt. The session lives in an HttpOnly cookie.

Please report security problems privately through *Security → Report a vulnerability* on GitHub, not in a public issue.

## Boot snapshots

On Btrfs installations created by `setup.sh` you can create snapshots of the system, which are selectable in the boot menu. Each snapshot has its own copy of the kernel, and the newest three are kept. This works the same with systemd-boot and Syslinux.

```
sudo /usr/lib/hyparvisor/scripts/boot-snapshot.sh create
sudo /usr/lib/hyparvisor/scripts/boot-snapshot.sh list
sudo /usr/lib/hyparvisor/scripts/boot-snapshot.sh remove <id>
```

Updates and feature changes from the web interface create a snapshot automatically before anything changes, but only on the first one after a boot. Until the next boot, the updated system has not shown that it boots, so the last snapshot stays the way back. Updates with `pacman` itself work as always and create no snapshot.

A snapshot is writable and changes once you boot from it. While the host runs from a snapshot, updates are refused. Installations made before this feature need the snapshot markers in `syslinux.cfg`.

## More

- [Screenshots](./docs/screenshots/)

## Building

This repository pins its build tools via proto, which ensures that the correct version of Bun is used.

**Installing proto:**

proto requires `git`, `unzip`, `gzip` and `xz`. See the [proto documentation](https://moonrepo.dev/docs/proto/install) for details.

```
curl -fsSL https://moonrepo.dev/install/proto.sh | bash
```

**Checking out the source and installing Bun:**

```
git clone https://github.com/C-H-F/hyparvisor.git
cd hyparvisor
proto use
```

**Building the application:**

```
cd application
bun install --frozen-lockfile
bun run dist
```

The result is placed in `application/_dist`.

**Building the pacman package (Arch Linux only):**

```
cd application
bun run deploy
```

This runs `makepkg -s` in `application/system`, which itself runs `bun run dist`. It builds the latest commit of your local repository, not uncommitted changes. The package is placed in `application/system`.

After each build, `hyparvisor-latest-x86_64.pkg.tar.zst` (and `.sig`, if the package is signed) is a symlink to the newest package, so it can be installed without knowing the version:

```
sudo pacman -U http://<build-machine>:3000/hyparvisor-latest-x86_64.pkg.tar.zst
```

## Package signing

pacman verifies the signature of every package. Signed Hyparvisor packages can therefore be installed like any other package, and a system can tell whether a package really comes from you.

### Key structure

| Key | Purpose | Expires | Where it is stored |
|---|---|---|---|
| **Master key** | Only certifies subkeys. It is the trust anchor in `setup.sh`. | never | offline, e.g. on a USB stick |
| **Subkeys** | Sign packages. One per purpose, e.g. `manual`, `gitea`, `github`. | after 1 year by default | where packages are signed: your keyring or a CI secret |

A system that trusts the master key accepts every subkey certified by it. If a subkey leaks, for example from a CI system, only this subkey has to be revoked.

### Where the public keys are published

| Place | Content | Changes when |
|---|---|---|
| `setup.sh` | Only the public master key. It is trusted (`pacman-key --lsign-key`) on every new system. Without a key, nothing is imported. | a new master key is created |
| `keys/hyparvisor.asc` | The public master key with all subkeys, for manual import. `keys/subkeys.txt` lists the subkey names. | a subkey is created, revoked or renewed |
| Web Key Directory (WKD) | The same key, served from `https://<domain>/.well-known/openpgpkey/` of the domain in the email address of the master key. | same as above |

The subkeys do not need a trusted channel: each one carries a signature of the master key, so a forged subkey is rejected. A system only has to know the subkey to verify a package. `setup.sh` fetches the subkeys from the WKD during the installation. When pacman installs a package from a repository (`pacman -S`) that is signed by an unknown subkey, it looks the key up in the WKD of the email address in the package's `PACKAGER` field (with a keyserver as fallback) and offers to import it.

### Operations

Run them in `application/`:

| Command | What it does |
|---|---|
| `bun run key:master "Name <email>"` | Creates a new master key, writes it to `setup.sh` and to `keys/`. Replaces a key that is already there. |
| `bun run key:subkey <name>` | Creates a signing subkey of the master key in `setup.sh`, exports only this secret subkey to `~/hyparvisor-signing-<name>.asc` (mode 0600) and updates `keys/`. `setup.sh` stays unchanged. Options: `--expire 2y`, `--out <file>`. |
| `bun run key:export` | Writes the current public key from your keyring to `setup.sh` and `keys/` again, e.g. after revoking or renewing a subkey with gpg. Also converts the older format of `setup.sh`, which contained the subkeys. |
| `bun run deploy --sign <name>` | Builds the pacman package and signs it with the named subkey, see [Signing a package](#signing-a-package). |
| `bun run sign --sign <name>` | Signs the packages of the last build again, e.g. after the passphrase prompt timed out, and updates the latest symlink. |
| `bun run key:debug` | Creates a debug key without passphrase for test builds, see [Debug key](#debug-key). |
| `bun run key:wkd <directory>` | Builds a Web Key Directory from `keys/hyparvisor.asc` in `<directory>/.well-known/openpgpkey/`, including a `.htaccess` for Apache. Needs no secret key. Option: `--domain <domain>` if the key has addresses of several domains. |

The secret master key has to be available for `key:subkey`. Secret keys are never written into the repository.

### Creating the keys

Keep the master key in a separate GnuPG home on a USB stick, not in your normal keyring:

```
export GNUPGHOME=/run/media/<user>/<stick>/hyparvisor-gnupg
mkdir -m 700 -p "$GNUPGHOME"
cd application
bun run key:master "Hyparvisor Packages <you@example.com>"
bun run key:subkey manual
bun run key:subkey gitea
bun run key:subkey github
```

- Use an email address of a domain you control, the WKD is served there.
- Back up the whole directory to a second medium. It also contains the revocation certificate of the master key in `openpgp-revocs.d/`.
- Import `~/hyparvisor-signing-manual.asc` into your normal keyring (`gpg --import`) to sign packages yourself.
- Store the content of the other files and their passphrase as CI secrets, then delete them with `shred -u`.
- Commit `setup.sh` and `keys/`, then publish the WKD (see below).

If someone else creates a master key, for example in a fork, `setup.sh` and `keys/` contain their key instead.

### Publishing the WKD

```
cd application
bun run key:wkd ~/wkd
```

Upload the content of `~/wkd` to the web root of the domain, so that `https://<domain>/.well-known/openpgpkey/hu/...` is served. HTTPS with a valid certificate is required. The subdomain `openpgpkey.<domain>` must not exist (also not through a wildcard DNS entry), otherwise gpg looks for the key there. Test it with:

```
gpg --auto-key-locate clear,nodefault,wkd --locate-external-keys you@example.com
```

Repeat this after every change of the keys.

### Signing a package

Pass the name of a subkey from `keys/subkeys.txt` (or its fingerprint):

```
cd application
bun run deploy --sign gitea
HYPARVISOR_SIGNING_KEY=gitea bun run deploy
```

`--sign` takes precedence over the environment variable. Without either, the package is built unsigned. The signature is placed next to the package as `.pkg.tar.zst.sig`, and `bun run serve` serves it as well.

The operation checks that the secret part of the subkey is in your keyring before it starts the build, signs with exactly this subkey and sets `PACKAGER` to the user ID of the master key, unless `PACKAGER` is already set. pacman uses the email address in `PACKAGER` to find the subkey in the WKD.

If the passphrase prompt timed out, the package is built but unsigned. Sign it without building again:

```
bun run sign --sign gitea
```

Running `deploy --sign <name>` again without new commits does the same: makepkg refuses to build a version twice, so `deploy` only adds the missing signature. To really build the same version again, add `--force`.

### Debug key

For your own test builds, a separate debug key signs without asking for a passphrase:

```
cd application
bun run key:debug
bun run deploy --sign debug
```

It is not a subkey of the master key: a key without passphrase must never be trusted by every system installed with `setup.sh`. It is stored in its own keyring in `~/.local/share/hyparvisor/debug-gnupg` and has to be trusted explicitly on each test system. `bun run serve` delivers its public key:

```
curl -O http://<build-machine>:3000/hyparvisor-debug.asc
sudo pacman-key --add hyparvisor-debug.asc
sudo pacman-key --lsign-key <debug key fingerprint>
```

`key:debug` prints the fingerprint. Never trust the debug key on a production system.

### Installing a signed package

`setup.sh` trusts the master key and fetches the subkeys that exist at installation time from the WKD. Such a system installs signed packages with `pacman -U` directly.

`pacman -U` itself cannot look up an unknown subkey in the WKD, because it checks the signature before it reads the `PACKAGER` field. It only asks the keyserver. After a new subkey was created, fetch it once on existing systems:

```
sudo pacman-key --refresh-keys <master fingerprint>
```

Without WKD access, import `keys/hyparvisor.asc` instead with `sudo pacman-key --add hyparvisor.asc`.

### Revoking or renewing a subkey

Both require the master key:

```
gpg --edit-key <master fingerprint>     # then: key <n>, revkey, save
gpg --quick-set-expire <master fingerprint> 1y <subkey fingerprint>
cd application
bun run key:export
bun run key:wkd ~/wkd
```

Commit `keys/` and upload the WKD again. pacman does not look up keys it already knows, so existing systems do not learn about a revocation on their own. Run `sudo pacman-key --refresh-keys <master fingerprint>` on them. Automating this is planned for a later version.

## License

Hyparvisor is free software under the [GNU Affero General Public License v3](LICENSE). If the AGPL does not fit your use, commercial licenses are available on request: git@hyparvisor.com.

Contributions are welcome, see [Contributing](CONTRIBUTING.md). Contributors accept the [Contributor License Agreement](CLA.md) once, which lets the maintainer offer their work under both.
