#!/bin/bash
# Mounts drives into the storage of Hyparvisor, so that ISOs, disk images and
# backups can be stored on them. Mounted drives are remembered in CONFIG and
# mounted again on every boot by hyparvisor-storage.service, before libvirt.
#
# Hyparvisor may run this with sudo and passes the arguments of the web
# interface, so they are checked here. Drives the system uses are refused:
# every drive with something mounted outside of DRIVES, or with active swap.
set -euo pipefail

CONFIG="/etc/hyparvisor/drives.conf"
DRIVES="/var/lib/hyparvisor/storage/drives"
OWNER="hyparvisor"

die() {
  echo >&2 "drives: $1"
  exit 1
}

usage() {
  echo "Usage: $0 mount <uuid> <name> | unmount <uuid> | mount-all"
  exit 2
}

require_root() {
  [ "$(id -u)" = 0 ] || die "Must be run as root."
}

check_uuid() {
  [[ "$1" =~ ^[A-Za-z0-9-]{4,64}$ ]] || die "Invalid file system UUID: $1"
}

check_name() {
  [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]] || die "Invalid name: $1"
}

device_of() {
  blkid -U "$1" 2>/dev/null || die "No drive with the file system UUID $1."
}

# The whole disk a device belongs to, e.g. /dev/sdb for /dev/sdb1.
disk_of() {
  local device="$1" parent
  while parent="$(lsblk -ndo PKNAME "$device" 2>/dev/null)" && [ -n "$parent" ]; do
    device="/dev/$parent"
  done
  echo "$device"
}

# Refuses disks the system uses: anything mounted outside of DRIVES, swap
# included, which lsblk shows as [SWAP].
check_not_system() {
  local disk mountpoint
  disk="$(disk_of "$1")"
  while read -r mountpoint; do
    [ -n "$mountpoint" ] || continue
    [[ "$mountpoint" == "$DRIVES/"* ]] && continue
    die "$disk is used by the system (mounted at $mountpoint)."
  done < <(lsblk -nro MOUNTPOINT "$disk")
}

# Mount type and options, so that Hyparvisor can write to the drive.
# File systems without owners get them from the options, the others an ACL.
mount_options() {
  local fstype="$1" uid gid
  uid="$(id -u "$OWNER")"
  gid="$(id -g "$OWNER")"
  case "$fstype" in
    ext2|ext3|ext4|xfs|btrfs) echo "$fstype noatime" ;;
    vfat|exfat) echo "$fstype noatime,uid=$uid,gid=$gid,umask=022" ;;
    ntfs) echo "ntfs3 noatime,uid=$uid,gid=$gid,umask=022" ;;
    *) die "The file system ${fstype:-of the drive} is not supported." ;;
  esac
}

# Removes the line of a UUID from CONFIG, keeping the others.
forget() {
  local uuid="$1"
  [ -f "$CONFIG" ] || return 0
  awk -v uuid="$uuid" '$1 != uuid' "$CONFIG" > "$CONFIG.new"
  mv "$CONFIG.new" "$CONFIG"
}

remember() {
  local uuid="$1" name="$2"
  mkdir -p "$(dirname "$CONFIG")"
  forget "$uuid"
  echo "$uuid $name" >> "$CONFIG"
  chmod 644 "$CONFIG"
}

mount_drive() {
  local uuid="$1" name="$2" device fstype spec type options target
  device="$(device_of "$uuid")"
  check_not_system "$device"
  target="$DRIVES/$name"
  ! mountpoint -q "$target" || die "Something is already mounted at $target."
  fstype="$(blkid -s TYPE -o value "$device" || true)"
  # Assigned on its own, so that an unsupported file system stops here.
  spec="$(mount_options "$fstype")"
  read -r type options <<< "$spec"
  mkdir -p "$target"
  mount -t "$type" -o "$options" "$device" "$target"
  case "$type" in
    ext2|ext3|ext4|xfs|btrfs)
      # Gives Hyparvisor access without changing the owners on the drive.
      setfacl -m "u:$OWNER:rwx,d:u:$OWNER:rwx" "$target" \
        || echo >&2 "drives: Could not give $OWNER access to $target."
      ;;
  esac
  echo "Mounted $device at $target."
}

cmd_mount() {
  local uuid="${1:-}" name="${2:-}"
  require_root
  check_uuid "$uuid"
  check_name "$name"
  if awk -v uuid="$uuid" -v name="$name" '$1 != uuid && $2 == name { found = 1 } END { exit !found }' "$CONFIG" 2>/dev/null; then
    die "The name $name is already used by another drive."
  fi
  mount_drive "$uuid" "$name"
  remember "$uuid" "$name"
}

cmd_unmount() {
  local uuid="${1:-}" name target
  require_root
  check_uuid "$uuid"
  name="$(awk -v uuid="$uuid" '$1 == uuid { print $2 }' "$CONFIG" 2>/dev/null || true)"
  [ -n "$name" ] || die "The drive $uuid is not mounted by Hyparvisor."
  target="$DRIVES/$name"
  if mountpoint -q "$target"; then
    umount "$target" || die "$target is in use, for example by a running VM."
  fi
  rmdir "$target" 2>/dev/null || true
  forget "$uuid"
  echo "Unmounted $target."
}

# Mounts all remembered drives. A missing drive is no reason to stop the
# boot, it is mounted again once it is back and the host boots.
cmd_mount_all() {
  local uuid name
  require_root
  [ -f "$CONFIG" ] || return 0
  while read -r uuid name; do
    [ -n "$uuid" ] || continue
    if mountpoint -q "$DRIVES/$name"; then continue; fi
    ( mount_drive "$uuid" "$name" ) || echo >&2 "drives: Skipping $name ($uuid)."
  done < "$CONFIG"
}

case "${1:-}" in
  mount) cmd_mount "${2:-}" "${3:-}" ;;
  unmount) cmd_unmount "${2:-}" ;;
  mount-all) cmd_mount_all ;;
  *) usage ;;
esac
