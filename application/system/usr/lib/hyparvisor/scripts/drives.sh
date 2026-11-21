#!/bin/bash
# Mounts drives into the storage of Hyparvisor, so that ISOs, disk images and
# backups can be stored on them. Mounted drives are remembered in CONFIG and
# mounted again on every boot by hyparvisor-storage.service, before libvirt.
#
# "format" erases a whole drive and creates one partition with a new file
# system on it.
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
  echo "Usage: $0 mount <uuid> <name> | unmount <uuid> | mount-all | format <drive> <file system> <label>"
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
    ext2|ext3|ext4|xfs|btrfs|f2fs) echo "$fstype noatime" ;;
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
    ext2|ext3|ext4|xfs|btrfs|f2fs)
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

# GPT partition types: Linux file system, or Microsoft basic data for the
# file systems Windows and macOS read.
PART_LINUX="0FC63DAF-8483-4772-8E79-3D69D8477DE4"
PART_MICROSOFT="EBD0A0A2-B9E5-4433-87C0-68B6B72699C7"

# Erases the drive and creates one partition with the file system. Prints
# the UUID of the new file system.
cmd_format() {
  local drive="${1:-}" fstype="${2:-}" label="${3:-}" max type part uuid
  require_root
  [[ "$drive" =~ ^/dev/[A-Za-z0-9/_-]+$ ]] || die "Invalid drive: $drive"
  [ "$(lsblk -ndo TYPE "$drive" 2>/dev/null)" = "disk" ] || die "$drive is not a drive."
  [[ "$label" =~ ^[A-Za-z0-9][A-Za-z0-9_-]*$ ]] \
    || die "The name may only contain letters, digits, - and _."
  case "$fstype" in
    ext4) max=16; type="$PART_LINUX" ;;
    btrfs) max=32; type="$PART_LINUX" ;;
    xfs) max=12; type="$PART_LINUX" ;;
    f2fs) max=32; type="$PART_LINUX" ;;
    fat32) max=11; type="$PART_MICROSOFT"; label="${label^^}" ;;
    exfat) max=15; type="$PART_MICROSOFT" ;;
    ntfs) max=32; type="$PART_MICROSOFT" ;;
    *) die "The file system $fstype is not supported." ;;
  esac
  [ "${#label}" -le "$max" ] || die "The name may have at most $max characters for $fstype."
  check_not_system "$drive"
  # Also refuses drives mounted into the storage: unmount them first.
  [ -z "$(lsblk -nro MOUNTPOINT "$drive" | tr -d '[:space:]')" ] \
    || die "$drive is mounted. Unmount it first."
  # Forget the old file systems, so that they are not mounted on boot.
  while read -r uuid; do
    [ -z "$uuid" ] || forget "$uuid"
  done < <(lsblk -nro UUID "$drive")

  wipefs -aq "$drive"
  printf 'label: gpt\n,,%s\n' "$type" | sfdisk --quiet --wipe always --wipe-partitions always "$drive"
  udevadm settle
  part="$(lsblk -nrpo NAME,TYPE "$drive" | awk '$2 == "part" { print $1; exit }')"
  [ -n "$part" ] || die "The new partition on $drive did not appear."
  case "$fstype" in
    ext4) mkfs.ext4 -q -F -L "$label" "$part" ;;
    btrfs) mkfs.btrfs -q -f -L "$label" "$part" ;;
    xfs) mkfs.xfs -q -f -L "$label" "$part" ;;
    f2fs) mkfs.f2fs -q -f -l "$label" "$part" ;;
    fat32) mkfs.fat -F 32 -n "$label" "$part" > /dev/null ;;
    exfat) mkfs.exfat -L "$label" "$part" > /dev/null ;;
    ntfs) mkfs.ntfs -Q -q -F -L "$label" "$part" ;;
  esac
  udevadm settle
  blkid -s UUID -o value "$part"
}

case "${1:-}" in
  format) cmd_format "${2:-}" "${3:-}" "${4:-}" ;;
  mount) cmd_mount "${2:-}" "${3:-}" ;;
  unmount) cmd_unmount "${2:-}" ;;
  mount-all) cmd_mount_all ;;
  *) usage ;;
esac
