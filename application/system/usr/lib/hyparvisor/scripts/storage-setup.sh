#!/bin/bash
# Prepares /var/lib/hyparvisor/storage, the place for disk images, ISOs and
# backups. Runs as hyparvisor-storage.service on every boot, before libvirt,
# so that VMs started with the host find their disks.
#
# On btrfs with the layout of setup.sh, the storage is a subvolume of its own
# on the top level. It is therefore not part of the boot snapshots: a snapshot
# does not fill up with disk images, and restoring the system does not roll
# back the disks of the VMs. The subvolume is mounted here on every boot
# instead of through fstab, so that it is still mounted after a restore from a
# snapshot older than the subvolume.
#
# Files already stored in a plain folder are never moved automatically.
set -euo pipefail

STORAGE="/var/lib/hyparvisor/storage"
FOLDERS=(disks iso backups)
OWNER="hyparvisor"
ROOT_SUBVOLUME="@"
SUBVOLUME="@hyparvisor-storage"

top=""

on_exit() {
  local status=$?
  trap - EXIT
  if [ -n "$top" ]; then
    umount "$top" || true
    rmdir "$top" || true
  fi
  exit "$status"
}
trap on_exit EXIT

# The folders Hyparvisor stores into, owned by Hyparvisor. QEMU reads ISOs
# directly, libvirt hands disk images to QEMU when a VM starts.
prepare_folders() {
  local folder
  mkdir -p "$STORAGE"
  for folder in "${FOLDERS[@]}"; do mkdir -p "$STORAGE/$folder"; done
  chown "$OWNER:$OWNER" "$STORAGE" "${FOLDERS[@]/#/$STORAGE/}"
  chmod 755 "$STORAGE" "${FOLDERS[@]/#/$STORAGE/}"
  # Copy-on-write fragments disk images. Only applies to new files.
  if [ "$(findmnt -no FSTYPE -T "$STORAGE")" = "btrfs" ]; then
    chattr +C "$STORAGE/disks" 2>/dev/null || true
  fi
}

# Whether the folder contains files, not counting the empty folders above.
has_files() {
  [ -d "$STORAGE" ] && [ -n "$(find "$STORAGE" -mindepth 1 -not -type d -print -quit)" ]
}

if [ "$(id -u)" != 0 ]; then
  echo >&2 "storage-setup: Must be run as root."
  exit 1
fi

if mountpoint -q "$STORAGE"; then
  prepare_folders
  echo "$STORAGE is already mounted."
  exit 0
fi

if [ "$(findmnt -no FSTYPE /)" != "btrfs" ]; then
  prepare_folders
  echo "The root file system is not btrfs, $STORAGE is a plain folder."
  exit 0
fi

source="$(findmnt -no SOURCE /)"
device="${source%%[*}"
top="$(mktemp -d /run/hyparvisor-storage.XXXXXX)"
mount -o subvolid=5 "$device" "$top"

if [ ! -d "$top/$ROOT_SUBVOLUME" ]; then
  prepare_folders
  echo "No $ROOT_SUBVOLUME subvolume on the top level, $STORAGE is a plain folder."
  exit 0
fi

if [ ! -d "$top/$SUBVOLUME" ]; then
  if has_files; then
    prepare_folders
    echo "$STORAGE already contains files, they are not moved automatically." \
      "It stays a plain folder and is part of the boot snapshots."
    exit 0
  fi
  btrfs -q subvolume create "$top/$SUBVOLUME"
  echo "Created subvolume $SUBVOLUME."
fi

mkdir -p "$STORAGE"
mount -o "subvol=/$SUBVOLUME" "$device" "$STORAGE"
prepare_folders
echo "Mounted subvolume $SUBVOLUME at $STORAGE."
