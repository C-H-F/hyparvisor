#!/bin/bash
set -e

keyboard_layout=""
disk=""
time_zone=""
username="user"
userpass="password"
hostname="hyparvisor"
boot_mode=""
efi=false
booted_efi=false
help=false

# Public key that signs the Hyparvisor packages. The new system trusts it, so
# that the packages can be installed with pacman. Replaced by
# "bun run key:master" and rewritten by "bun run key:export" in application/.
# BEGIN SIGNING KEY
# The master key only. pacman fetches its signing subkeys from the WKD,
# or they are added from keys/hyparvisor.asc.
signing_key_fingerprint="89061F8FC107B99D72AAAF50714C4CC65C4E1E2A"
signing_key='-----BEGIN PGP PUBLIC KEY BLOCK-----

mDMEavDtJRYJKwYBBAHaRw8BAQdAGpiK2NmEzCIXlR6j3+75q35HvLIwAbTiEW1v
fp6Zmmm0GnJvb3QgPHJvb3RAaHlwYXJ2aXNvci5jb20+iJAEExYKADgWIQSJBh+P
wQe5nXKqr1BxTEzGXE4eKgUCavDtJQIbAQULCQgHAgYVCgkICwIEFgIDAQIeAQIX
gAAKCRBxTEzGXE4eKuEXAPwIU4Eaj8T7GNWh7MFjfsRLVs28eqPPIxjtQYkcd0Vc
xwEA7xG1pL1u8c19ZCkVt5FZlp1tMHAo1Iarn6kmtr5Rpw8=
=iZqE
-----END PGP PUBLIC KEY BLOCK-----'
# END SIGNING KEY

#Argument parsing. (Source: https://stackoverflow.com/a/62616466/5604118)
usage_error () { echo >&2 "$(basename $0): $1"; exit 2; }
assert_arg () { test "$1" != "$EOL" || usage_error "$2 requires an argument"; }
if [ "$#" != 0 ]; then
  EOL=$(printf '\1\1\1\1')
  set -- "$@" "$EOL"
  while [ $1 != "$EOL" ]; do
    opt=$1; shift
    case "$opt" in
      -k|--keyboard) assert_arg "$1" "$opt"
        keyboard_layout="$1"
        shift;;
      -d|--disk) assert_arg "$1" "$opt"
        disk="$1"
        shift;;
      -h|--hostname) assert_arg "$1" "$opt"
        hostname="$1"
        shift;;
      -u|--username) assert_arg "$1" "$opt"
        username="$1"
        shift;;
      -p|--password)
        if [ "$1" != "$EOL" ] && [[ "$1" != -* ]]; then
          userpass="$1"
          shift
        else
          userpass=""
        fi
        ;;
      -b|--boot-mode) assert_arg "$1" "$opt"
        boot_mode="$1"
        shift;;
      --help)
        help=true
        ;;
      # Arguments processing. You may remove any unneeded line after the 1st.
      -|''|[!-]*) set -- "$@" "$opt";;                                          # positional argument, rotate to the end
      --*=*)      set -- "${opt%%=*}" "${opt#*=}" "$@";;                        # convert '--name=arg' to '--name' 'arg'
      -[!-]?*)    set -- $(echo "${opt#-}" | sed 's/\(.\)/ -\1/g') "$@";;       # convert '-abc' to '-a' '-b' '-c'
      --)         while [ "$1" != "$EOL" ]; do set -- "$@" "$1"; shift; done;;  # process remaining arguments as positional
      -*)         usage_error "unknown option: '$opt'";;                        # catch misspelled options
      *)          usage_error "this should NEVER happen ($opt)";;               # sanity test for previous patterns

    esac
  done
  shift
fi

if [ "$help" = true ]; then
  echo "setup.sh"
  echo "========"
  echo ""
  echo "Example: bash ./setup.sh -d /dev/sda -k de -h newhostname"
  echo ""
  echo "-d | --disk"
  echo "  REQUIRED"
  echo "  System disk to format (completely)"
  echo "-k | --keyboard"
  echo "  Define keyboard layout. (e.g. de)"
  echo "-h | --hostname"
  echo "  Hostname for the new system"
  echo "-u | --username"
  echo "  Username for the user of the new system"
  echo "-p | --password"
  echo "  Password for the user. Providing no password leads to an interactive prompt."
  echo "-b | --boot-mode"
  echo "  Boot mode of the new system: efi or bios."
  echo "  Defaults to the mode the installation disk was booted in."
  echo "--help"
  echo "  Print this help and exit"
  exit 0
fi

if [ -d "/sys/firmware/efi" ]; then
  booted_efi=true
fi

case "$boot_mode" in
  "")   efi="$booted_efi";;
  efi)  efi=true;;
  bios) efi=false;;
  *)    usage_error "invalid boot mode: '$boot_mode' (expected efi or bios)";;
esac

if [ "$efi" = true ] && [ "$booted_efi" = false ]; then
  echo "NOTE: Installing for EFI from a BIOS boot. No firmware boot entry can be created."
  echo "      The system has to start through the default path EFI/BOOT/BOOTX64.EFI."
elif [ "$efi" = false ] && [ "$booted_efi" = true ]; then
  echo "NOTE: Installing for BIOS from a UEFI boot. The firmware needs legacy boot (CSM) enabled."
fi

if [ "$keyboard_layout" != "" ]; then
  echo "Changing keyboard layout to $keyboard_layout"
  loadkeys "$keyboard_layout"
fi

timedatectl set-ntp true

diskP1="${disk}1"
diskP2="${disk}2"
if [[ "$disk" =~ [0-9]$ ]]; then
  diskP1="${disk}p1"
  diskP2="${disk}p2"
fi

if mountpoint -q /mnt; then
  echo "/mnt is already mounted. Please run 'umount -R /mnt'"
  exit 1
fi

if [ "$disk" = "" ]; then
  echo "Please provide a disk to fully erase"
  exit 1
fi

while [ "$userpass" = "" ]; do
  echo "Please enter the password for the new user:"
  read -s -p "Password: " p1 < /dev/tty
  echo ""
  read -s -p "Repeat Password: " p2 < /dev/tty
  echo ""
  if [ "$p1" = "$p2" ]; then
    userpass="$p1"
  else
    echo "Passwords do not match. Try again."
  fi
done

# DISK PREPARATIN AND FORMATTING

echo "Formatting disk $disk"
if [ "$efi" = true ]; then
  parted -s "${disk}" "mklabel" "gpt" "mkpart" "EFI" "fat32" "1MiB" "1025MiB" "set" "1" "esp" "on" "mkpart" "system" "btrfs" "1025MiB" "100%"
  udevadm settle
  mkfs.msdos -F 32 "${diskP1}"
else
  # Syslinux reads the kernel from a separate ext4 partition, so it does not
  # depend on the btrfs layout of the root file system.
  parted -s "$disk" "mklabel" "msdos" "mkpart" "primary" "ext4" "1MiB" "1025MiB" "mkpart" "primary" "btrfs" "1025MiB" "100%"
  parted -s "$disk" "set" "1" "boot" "on"
  udevadm settle
  mkfs.ext4 -O "^64bit,^metadata_csum" -qF "${diskP1}"
fi
mkfs.btrfs -qf -L "hyparvisor" "${diskP2}"

# Flat subvolume layout: Only @ is part of a root snapshot. Rolling it back
# leaves home directories, logs, the package cache and VM images untouched.
mount "${diskP2}" "/mnt"
for subvolume in @ @home @log @pkg @images; do
  btrfs -q subvolume create "/mnt/${subvolume}"
done
umount "/mnt"

btrfs_options="noatime,compress=zstd:1"
mount -o "subvol=@,${btrfs_options}" "${diskP2}" "/mnt"
mkdir -p /mnt/boot /mnt/home /mnt/var/log /mnt/var/cache/pacman/pkg /mnt/var/lib/libvirt/images
mount -o "subvol=@home,${btrfs_options}" "${diskP2}" "/mnt/home"
mount -o "subvol=@log,${btrfs_options}" "${diskP2}" "/mnt/var/log"
mount -o "subvol=@pkg,${btrfs_options}" "${diskP2}" "/mnt/var/cache/pacman/pkg"
mount -o "subvol=@images,${btrfs_options}" "${diskP2}" "/mnt/var/lib/libvirt/images"
mount "${diskP1}" "/mnt/boot"

# Disable copy-on-write for new VM images. It would fragment them heavily.
chattr +C /mnt/var/lib/libvirt/images

if ! mountpoint -q -- "/mnt"; then
  echo >&2 "/mnt is not a mount point!"
  exit 1
fi

# INSTALLATION

pacstrap /mnt base linux-lts linux-firmware btrfs-progs nano
genfstab -U /mnt >> /mnt/etc/fstab

export TARGET_USER="$username"
export TARGET_PASS="$userpass"
export TARGET_EFI="$efi"
export TARGET_TIMEZONE="$time_zone"
export TARGET_HOSTNAME="$hostname"
export TARGET_KEYBOARD="$keyboard_layout"
export TARGET_SIGNING_KEY_FINGERPRINT="$signing_key_fingerprint"
export TARGET_SIGNING_KEY="$signing_key"

arch-chroot /mnt /bin/bash << 'EOF'

echo "en_US.UTF-8 UTF-8" >> /etc/locale.gen
echo "LANG=en_US.UTF-8" >> /etc/locale.conf
locale-gen

[ -n "$TARGET_TIMEZONE" ] && ln -sf "/usr/share/zoneinfo/$TARGET_TIMEZONE" /etc/localtime
hwclock --systohc

pacman --noconfirm -S iwd sudo
useradd -m -G wheel -s /bin/bash "$TARGET_USER"
sed -i 's/^# %wheel ALL=(ALL:ALL) ALL/%wheel ALL=(ALL:ALL) ALL/' /etc/sudoers

# Network Configuration
cat <<_NET_ > /etc/systemd/network/20-wired.network
[Match]
Name=en*
Name=eth*

[Network]
DHCP=yes
_NET_

systemctl enable systemd-networkd
systemctl enable systemd-resolved

echo "$TARGET_HOSTNAME" > /etc/hostname
if [ -n "$TARGET_KEYBOARD" ]; then
  echo "KEYMAP=$TARGET_KEYBOARD" > /etc/vconsole.conf
fi

# Without a boot loader the system would not come up after the final reboot.
if [ "$TARGET_EFI" = true ]; then
  bootctl install || exit 1
  systemctl enable systemd-boot-update
else
  pacman --noconfirm -S syslinux gptfdisk || exit 1
  mkdir -p /boot/syslinux
  cp -r /usr/lib/syslinux/* /boot/syslinux/
  syslinux-install_update -i -a -m || exit 1
fi

if [ -n "$TARGET_SIGNING_KEY_FINGERPRINT" ]; then
  key_file="$(mktemp)"
  printf '%s\n' "$TARGET_SIGNING_KEY" > "$key_file"
  pacman-key --add "$key_file" || exit 1
  # Signing locally fails if the key block does not contain this fingerprint.
  pacman-key --lsign-key "$TARGET_SIGNING_KEY_FINGERPRINT" || exit 1
  rm -f "$key_file"
  # Fetch the signing subkeys from the WKD of the key's email address (with a
  # keyserver as fallback). "pacman -U" cannot look them up by itself. Not
  # fatal: "pacman-key --refresh-keys <fingerprint>" works later as well.
  if ! pacman-key --refresh-keys "$TARGET_SIGNING_KEY_FINGERPRINT"; then
    echo >&2 "Warning: Could not fetch the signing subkeys."
  fi
  # Do not leave gpg-agent and dirmngr running in the chroot.
  gpgconf --homedir /etc/pacman.d/gnupg --kill all
fi

chpasswd <<< "$TARGET_USER:$TARGET_PASS"
EOF

# arch-chroot bind-mounts the resolv.conf of the live system over
# /etc/resolv.conf, so a link created inside the chroot does not persist.
# Without it, programs with their own resolver (e.g. dirmngr for pacman-key)
# find no DNS server.
ln -sf ../run/systemd/resolve/stub-resolv.conf /mnt/etc/resolv.conf

unset TARGET_USER
unset TARGET_PASS
unset TARGET_EFI
unset TARGET_TIMEZONE
unset TARGET_HOSTNAME
unset TARGET_KEYBOARD
unset TARGET_SIGNING_KEY_FINGERPRINT
unset TARGET_SIGNING_KEY

escDisk=$( echo "$disk" | sed -e "s/\//\\\\\//g" )
escDiskP1=$( echo "$diskP1" | sed -e "s/\//\\\\\//g" )
escDiskP2=$( echo "$diskP2" | sed -e "s/\//\\\\\//g" )


# panic=10 reboots after a kernel panic, so a failed boot counts as an attempt.
kernel_options="root=${diskP2} rootflags=subvol=@ rw panic=10"

if [ "$efi" = true ]; then
  mkdir -p /mnt/boot/loader/entries
  cat <<EOF > /mnt/boot/loader/loader.conf
timeout 3
editor no
EOF
  # No default entry: systemd-boot then starts the first entry that is not
  # marked as bad. The +3 counter allows three attempts before the next entry
  # in the menu is used. boot-snapshot.sh arms it again before each update.
  cat <<EOF > /mnt/boot/loader/entries/hyparvisor+3.conf
title ${hostname}
sort-key hyparvisor-1
linux /vmlinuz-linux-lts
initrd /initramfs-linux-lts.img
options ${kernel_options}
EOF
  cat <<EOF > /mnt/boot/loader/entries/hyparvisor-fallback.conf
title ${hostname} Fallback
sort-key hyparvisor-3
linux /vmlinuz-linux-lts
initrd /initramfs-linux-lts-fallback.img
options ${kernel_options}
EOF
else
  syslinux_config="/mnt/boot/syslinux/syslinux.cfg"
  cat <<EOF > "${syslinux_config}"
PROMPT 0
UI menu.c32
MENU TITLE Hyparvisor

TIMEOUT 30
DEFAULT hyparvisor
LABEL hyparvisor
  MENU LABEL ${hostname}
  LINUX ../vmlinuz-linux-lts
  INITRD ../initramfs-linux-lts.img
  APPEND ${kernel_options}

# BEGIN HYPARVISOR SNAPSHOTS
# END HYPARVISOR SNAPSHOTS

LABEL hyparvisorfallback
  MENU LABEL ${hostname} Fallback
  LINUX ../vmlinuz-linux-lts
  INITRD ../initramfs-linux-lts-fallback.img
  APPEND ${kernel_options}

LABEL reboot
  MENU LABEL Reboot
  COM32 reboot.c32

LABEL poweroff
  MENU LABEL Poweroff
  COM32 poweroff.c32
EOF
fi

reboot
