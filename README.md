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
bun run serve
```

Then install and start it on the new system:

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
