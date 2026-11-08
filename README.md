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

## Boot snapshots

On Btrfs installations created by `setup.sh` you can create snapshots of the system, which are selectable in the boot menu. Each snapshot has its own copy of the kernel, and the newest three are kept. This works the same with systemd-boot and Syslinux.

```
sudo /usr/lib/hyparvisor/scripts/boot-snapshot.sh create
sudo /usr/lib/hyparvisor/scripts/boot-snapshot.sh list
sudo /usr/lib/hyparvisor/scripts/boot-snapshot.sh remove <id>
```

A snapshot is writable and changes once you boot from it. Snapshots are not created automatically yet, and installations made before this feature need the snapshot markers in `syslinux.cfg`.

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
bun run deploy
```

The result is placed in `application/_dist`.

**Building the pacman package (Arch Linux only):**

```
cd application/system
makepkg -s
```

This builds the latest commit of your local repository, not uncommitted changes. The package is placed in `application/system`.

## Package signing

pacman verifies the signature of every package. Signed Hyparvisor packages can therefore be installed like any other package, and a system can tell whether a package really comes from you.

`setup.sh` contains the public key and trusts it on every new system. Packages signed with this key can then be installed without further steps. Without a key in `setup.sh`, nothing is imported and the installation behaves as before.

### Key structure

| Key | Purpose | Expires | Where it is stored |
|---|---|---|---|
| **Master key** | Only certifies subkeys. Its fingerprint is the trust anchor in `setup.sh`. | never | offline, e.g. on a USB stick |
| **Subkeys** | Sign packages. One per purpose, e.g. `manual`, `gitea`, `github`. | after 1 year by default | where packages are signed: your keyring or a CI secret |

A system that trusts the master key accepts every subkey certified by it. If a subkey leaks, for example from a CI system, only this subkey has to be revoked. The master key and `setup.sh` stay the same.

### Operations

Run them in `application/`:

| Command | What it does |
|---|---|
| `bun run key:master "Name <email>"` | Creates a new master key and writes its public key to `setup.sh`. Replaces a key that is already there. |
| `bun run key:subkey <name>` | Creates a signing subkey of the master key in `setup.sh`, exports only this secret subkey to `~/hyparvisor-signing-<name>.asc` (mode 0600) and updates the public key in `setup.sh`. Options: `--expire 2y`, `--out <file>`. |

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

- Back up the whole directory to a second medium. It also contains the revocation certificate of the master key in `openpgp-revocs.d/`.
- Import `~/hyparvisor-signing-manual.asc` into your normal keyring (`gpg --import`) to sign packages yourself.
- Store the content of the other files and their passphrase as CI secrets, then delete them with `shred -u`.
- Commit `setup.sh` to publish the key.

If someone else creates a master key, for example in a fork, `setup.sh` contains their key instead.

### Signing a package

```
cd application/system
makepkg -s --sign --key <subkey fingerprint>!
```

The fingerprints of the subkeys are listed as comments in `setup.sh`. The trailing `!` forces this exact subkey.

### Revoking or renewing a subkey

Both require the master key:

```
gpg --edit-key <master fingerprint>     # then: key <n>, revkey, save
gpg --quick-set-expire <master fingerprint> 1y <subkey fingerprint>
```

Afterwards the public key in `setup.sh` has to be updated. This is not automated yet. Existing systems only learn about a revocation when they receive the updated public key.
