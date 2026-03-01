#!/bin/bash
set -e

keyboard_layout=""
disk=""
time_zone=""
username="user"
userpass="password"
hostname="hyparvisor"
efi=false
help=false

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
  echo "Example: bash ./setup.sh -d /dev/sda -k de -h newhostname --efi"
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
  echo "--help"
  echo "  Print this help and exit"
  exit 0
fi

if [ -d "/sys/firmware/efi" ]; then
  efi=true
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
  parted -s "${disk}" "mklabel" "gpt" "mkpart" "EFI" "fat32" "1MiB" "1025MiB" "set 1 esp on" "mkpart" "system" "ext4" "1025MiB" "100%"
  udevadm settle
  mkfs.msdos -F 32 "${diskP1}"
  mkfs.ext4 -O "^64bit,^metadata_csum" -qF "${diskP2}"
  mount "${diskP2}" "/mnt"
  mkdir /mnt/boot
  mount "${diskP1}" "/mnt/boot"
else
  parted -s "$disk" "mklabel" "msdos" "mkpart" "primary" "ext4" "1MiB" "100%"
  parted -s "$disk" "set" "1" "boot" "on"
  udevadm settle
  mkfs.ext4 -O "^64bit,^metadata_csum" -qF "${diskP1}"
  mount "${diskP1}" "/mnt"
fi


if ! mountpoint -q -- "/mnt"; then
  echo >&2 "/mnt is not a mount point!"
  exit 1
fi

# INSTALLATION

pacstrap /mnt base linux linux-firmware nano
genfstab -U /mnt >> /mnt/etc/fstab

export TARGET_USER="$username"
export TARGET_PASS="$userpass"
export TARGET_EFI="$efi"
export TARGET_DISK="$disk"
export TARGET_TIMEZONE="$time_zone"
export TARGET_HOSTNAME="$hostname"
export TARGET_KEYBOARD="$keyboard_layout"

arch-chroot /mnt /bin/bash << 'EOF'

echo "en_US.UTF-8 UTF-8" >> /etc/locale.gen
echo "LANG=en_US.UTF-8" >> /etc/locale.conf
locale-gen

[ -n "$TARGET_TIMEZONE" ] && ln -sf "/usr/share/zoneinfo/$TARGET_TIMEZONE" /etc/localtime
hwclock --systohc

pacman --noconfirm -S syslinux gptfdisk iwd sudo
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

rm -f /etc/resolv.conf
ln -sf /run/systemd/resolve/stub-resolv.conf /etc/resolv.conf

echo "$TARGET_HOSTNAME" > /etc/hostname
if [ -n "$TARGET_KEYBOARD" ]; then
  echo "KEYMAP=$TARGET_KEYBOARD" > /etc/vconsole.conf
fi

if [ "$TARGET_EFI" = true ]; then
  mkdir -p /boot/EFI/syslinux
  pacman --noconfirm -S efibootmgr
  cp -r /usr/lib/syslinux/efi64/* /boot/EFI/syslinux
  cp /usr/share/syslinux/syslinux.cfg /boot/EFI/syslinux/syslinux.cfg

  # Delete old syslinux entries.
  boot_nums=$(efibootmgr | grep "Syslinux" | cut -b 5-8)
  for num in $boot_nums; do
    echo "Deleting existing EFI boot entry $num (Syslinux)"
    efibootmgr --bootnum "$num" --delete-bootnum || true
  done

  efibootmgr --create --disk "${TARGET_DISK}" --part 1 --loader /EFI/syslinux/syslinux.efi --label "Syslinux" --unicode
else
  mkdir /boot/syslinux
  cp -r /usr/lib/syslinux/* /boot/syslinux/
  syslinux-install_update -i -a -m
fi

chpasswd <<< "$TARGET_USER:$TARGET_PASS"
EOF

unset TARGET_USER
unset TARGET_PASS
unset TARGET_EFI
unset TARGET_DISK
unset TARGET_TIMEZONE
unset TARGET_HOSTNAME
unset TARGET_KEYBOARD

escDisk=$( echo "$disk" | sed -e "s/\//\\\\\//g" )
escDiskP1=$( echo "$diskP1" | sed -e "s/\//\\\\\//g" )
escDiskP2=$( echo "$diskP2" | sed -e "s/\//\\\\\//g" )


if [ "$efi" = true ]; then
  syslinux_config="/mnt/boot/EFI/syslinux/syslinux.cfg"
  root_dev="${diskP2}"
  kernel_path="../../vmlinuz-linux"
  initrd_path="../../initramfs-linux"
  # NOTE: reboot and poweroff won't work in EFI.
  # Use systemd-boot for EFI in the future.
else
  syslinux_config="/mnt/boot/syslinux/syslinux.cfg"
  root_dev="${diskP1}"
  kernel_path="../vmlinuz-linux"
  initrd_path="../initramfs-linux"
fi

cp "${syslinux_config}" "${syslinux_config}.BKP"
cat <<EOF > "${syslinux_config}"
PROMPT 0
UI menu.c32
MENU TITLE Hyparvisor

TIMEOUT 10
DEFAULT hyparvisor
LABEL hyparvisor
  MENU LABEL ${hostname}
  LINUX ${kernel_path}
  INITRD ${initrd_path}.img
  APPEND root=${root_dev} rw

LABEL hyparvisorfallback
  MENU LABEL ${hostname} Fallback
  LINUX ${kernel_path}
  INITRD ${initrd_path}-fallback.img
  APPEND root=${root_dev} rw

LABEL reboot
  MENU LABEL Reboot
  COM32 reboot.c32

LABEL poweroff
  MENU LABEL Poweroff
  COM32 poweroff.c32
EOF

reboot
