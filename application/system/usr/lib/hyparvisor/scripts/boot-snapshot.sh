#!/bin/bash
# Manages bootable snapshots of the root file system.
#
# A snapshot consists of a writable btrfs snapshot of @, a copy of the kernel
# and initramfs on /boot and an entry in the boot menu. The boot loader cannot
# read btrfs, so the kernel of each snapshot has to stay on /boot. Everything
# except the last step is the same for systemd-boot and Syslinux.
#
# With systemd-boot every entry counts its boot attempts (boot assessment).
# After TRIES failed attempts the next entry in the menu is started. Syslinux
# does not support this, there the entries can only be selected manually.
#
# hyparvisor-update.service runs "pre-update" before every update, Hyparvisor
# also before installing or removing features. It creates
# a snapshot only on the first update after a boot: until the next boot, the
# system on disk has not proven that it boots, so the last snapshot stays the
# way back. pacman itself is not changed, updates outside of Hyparvisor do not
# create snapshots.
#
# While running from a snapshot, the main system can be tried again ("retry")
# or be replaced by the running snapshot ("restore"). "mount-main" mounts the
# main system read-only to look for the cause.
set -euo pipefail
shopt -s nullglob

BOOT_DIR="/boot"
SNAPSHOT_DIR="$BOOT_DIR/snapshots"
ENTRIES_DIR="$BOOT_DIR/loader/entries"
LOADER_CONF="$BOOT_DIR/loader/loader.conf"
SYSLINUX_CFG="$BOOT_DIR/syslinux/syslinux.cfg"
SYSLINUX_BEGIN="# BEGIN HYPARVISOR SNAPSHOTS"
SYSLINUX_END="# END HYPARVISOR SNAPSHOTS"
KERNEL="vmlinuz-linux-lts"
INITRAMFS="initramfs-linux-lts.img"
ROOT_SUBVOLUME="@"
SNAPSHOT_SUBVOLUMES="@snapshots"
# The main system replaced by "restore", kept to look for the cause.
BROKEN_PREFIX="@broken-"
MAIN_MOUNT="/run/hyparvisor/main-system"
KEEP=3
TRIES=3

top=""
created_id=""

die() {
  echo >&2 "boot-snapshot: $1"
  exit 1
}

usage() {
  echo "Usage: $0 create | pre-update | list | remove <id> | arm | retry | restore | mount-main"
  exit 2
}

on_exit() {
  local status=$?
  trap - EXIT
  if [ -n "$created_id" ]; then
    echo >&2 "boot-snapshot: Removing incomplete snapshot $created_id"
    rm -rf "${SNAPSHOT_DIR:?}/.tmp-$created_id" "${SNAPSHOT_DIR:?}/$created_id" || true
    btrfs -q subvolume delete "$top/$SNAPSHOT_SUBVOLUMES/$created_id" || true
  fi
  if [ -n "$top" ]; then
    umount "$top" || true
    rmdir "$top" || true
  fi
  exit "$status"
}
trap on_exit EXIT

require_root() {
  [ "$(id -u)" = 0 ] || die "Must be run as root."
}

require_btrfs() {
  [ "$(findmnt -no FSTYPE /)" = "btrfs" ] || die "The root file system is not btrfs."
}

detect_loader() {
  if [ -f "$LOADER_CONF" ]; then
    echo "systemd-boot"
  elif [ -f "$SYSLINUX_CFG" ]; then
    echo "syslinux"
  else
    die "No supported boot loader configuration found on $BOOT_DIR."
  fi
}

# Prints the subvolume the system is running from, for example @ or
# @snapshots/20261104-120000.
current_subvolume() {
  local fsroot
  fsroot="$(findmnt -no FSROOT /)"
  echo "${fsroot#/}"
}

mount_top_level() {
  local source
  source="$(findmnt -no SOURCE /)"
  top="$(mktemp -d /run/hyparvisor-snapshot.XXXXXX)"
  mount -o subvolid=5 "${source%%[*}" "$top"
}

# Prints all snapshot ids, newest first.
list_ids() {
  local dir
  [ -d "$SNAPSHOT_DIR" ] || return 0
  for dir in "$SNAPSHOT_DIR"/*/; do
    [ -d "$dir" ] || continue
    basename "$dir"
  done | sort -r
}

# Prints the kernel command line of the running system for the given snapshot.
snapshot_options() {
  local id="$1" token options=""
  # shellcheck disable=SC2013
  for token in $(cat /proc/cmdline); do
    case "$token" in
      BOOT_IMAGE=*|initrd=*|rootflags=*) ;;
      *) options+="$token " ;;
    esac
  done
  echo "${options}rootflags=subvol=$SNAPSHOT_SUBVOLUMES/$id"
}

# Prints the entry files of a snapshot, with or without boot counter.
snapshot_entry_files() {
  local id="$1"
  printf '%s\n' "$ENTRIES_DIR/hyparvisor-snapshot-$id.conf" "$ENTRIES_DIR/hyparvisor-snapshot-$id+"*.conf \
    | while read -r file; do [ ! -e "$file" ] || echo "$file"; done
}

write_systemd_boot_entries() {
  local title="$1" id file name
  mkdir -p "$ENTRIES_DIR"
  # Existing entries are kept, so that their boot counters are not reset.
  for file in "$ENTRIES_DIR"/hyparvisor-snapshot-*.conf; do
    name="$(basename "$file" .conf)"
    name="${name#hyparvisor-snapshot-}"
    [ -d "$SNAPSHOT_DIR/${name%%+*}" ] || rm -f "$file"
  done
  for id in $(list_ids); do
    [ -z "$(snapshot_entry_files "$id")" ] || continue
    cat <<EOF > "$ENTRIES_DIR/.hyparvisor-snapshot-$id.tmp"
title $title Snapshot $id
sort-key hyparvisor-2
version $id
linux /snapshots/$id/$KERNEL
initrd /snapshots/$id/$INITRAMFS
options $(cat "$SNAPSHOT_DIR/$id/options")
EOF
    mv "$ENTRIES_DIR/.hyparvisor-snapshot-$id.tmp" "$ENTRIES_DIR/hyparvisor-snapshot-$id+$TRIES.conf"
  done
}

# Gives the main entry TRIES new attempts. A successful boot removes the
# counter, so it has to be armed again before every update.
arm_main_entry() {
  local file files=()
  for file in "$ENTRIES_DIR"/hyparvisor.conf "$ENTRIES_DIR"/hyparvisor+*.conf; do
    [ ! -e "$file" ] || files+=("$file")
  done
  [ "${#files[@]}" = 1 ] || die "Expected one main boot entry in $ENTRIES_DIR, found ${#files[@]}."
  [ "${files[0]}" = "$ENTRIES_DIR/hyparvisor+$TRIES.conf" ] || mv "${files[0]}" "$ENTRIES_DIR/hyparvisor+$TRIES.conf"
  # Older installations select the main entry as default. That would start it
  # even after it was marked as bad.
  sed -i '/^default hyparvisor\.conf$/d' "$LOADER_CONF"
  echo "Armed boot counter of the main entry ($TRIES attempts)"
}

write_syslinux_entries() {
  local title="$1" id block result
  grep -qxF "$SYSLINUX_BEGIN" "$SYSLINUX_CFG" && grep -qxF "$SYSLINUX_END" "$SYSLINUX_CFG" \
    || die "$SYSLINUX_CFG does not contain the snapshot markers."
  block="$(mktemp)"
  result="$SYSLINUX_CFG.new"
  for id in $(list_ids); do
    cat <<EOF >> "$block"
LABEL hyparvisorsnapshot$id
  MENU LABEL $title Snapshot $id
  LINUX ../snapshots/$id/$KERNEL
  INITRD ../snapshots/$id/$INITRAMFS
  APPEND $(cat "$SNAPSHOT_DIR/$id/options")

EOF
  done
  sed -e "/^$SYSLINUX_BEGIN\$/,/^$SYSLINUX_END\$/{/^$SYSLINUX_BEGIN\$/!{/^$SYSLINUX_END\$/!d}}" \
    -e "/^$SYSLINUX_BEGIN\$/r $block" "$SYSLINUX_CFG" > "$result"
  rm -f "$block"
  mv "$result" "$SYSLINUX_CFG"
}

write_entries() {
  local title
  title="$(cat /etc/hostname 2>/dev/null || echo hyparvisor)"
  case "$(detect_loader)" in
    systemd-boot) write_systemd_boot_entries "$title" ;;
    syslinux) write_syslinux_entries "$title" ;;
  esac
}

delete_snapshot() {
  local id="$1"
  rm -rf "${SNAPSHOT_DIR:?}/$id"
  write_entries
  btrfs -q subvolume delete "$top/$SNAPSHOT_SUBVOLUMES/$id"
  echo "Removed snapshot $id"
}

# Removes old snapshots until the given number of bytes is free on /boot.
ensure_boot_space() {
  local needed="$1" oldest
  while [ "$(df --output=avail -B1 "$BOOT_DIR" | tail -n 1)" -lt "$needed" ]; do
    oldest="$(list_ids | tail -n 1)"
    [ -n "$oldest" ] || die "Not enough free space on $BOOT_DIR."
    delete_snapshot "$oldest"
  done
}

cmd_create() {
  local id needed extra
  require_root
  require_btrfs
  detect_loader > /dev/null
  [ "$(current_subvolume)" = "$ROOT_SUBVOLUME" ] \
    || die "Snapshots can only be created while running from $ROOT_SUBVOLUME."
  [ -f "$BOOT_DIR/$KERNEL" ] || die "$BOOT_DIR/$KERNEL not found."
  [ -f "$BOOT_DIR/$INITRAMFS" ] || die "$BOOT_DIR/$INITRAMFS not found."

  id="$(date +%Y%m%d-%H%M%S)"
  [ ! -e "$SNAPSHOT_DIR/$id" ] || die "Snapshot $id already exists."

  mount_top_level
  [ -d "$top/$ROOT_SUBVOLUME" ] || die "Subvolume $ROOT_SUBVOLUME not found."

  needed=$(( $(stat -c %s "$BOOT_DIR/$KERNEL") + $(stat -c %s "$BOOT_DIR/$INITRAMFS") + 1048576 ))
  ensure_boot_space "$needed"

  mkdir -p "$top/$SNAPSHOT_SUBVOLUMES" "$SNAPSHOT_DIR"
  created_id="$id"
  btrfs -q subvolume snapshot "$top/$ROOT_SUBVOLUME" "$top/$SNAPSHOT_SUBVOLUMES/$id"

  # The final name only appears after all files were written completely.
  mkdir "$SNAPSHOT_DIR/.tmp-$id"
  cp "$BOOT_DIR/$KERNEL" "$BOOT_DIR/$INITRAMFS" "$SNAPSHOT_DIR/.tmp-$id/"
  snapshot_options "$id" > "$SNAPSHOT_DIR/.tmp-$id/options"
  sync
  mv "$SNAPSHOT_DIR/.tmp-$id" "$SNAPSHOT_DIR/$id"
  write_entries
  sync
  created_id=""
  echo "Created snapshot $id"

  for extra in $(list_ids | tail -n +$(( KEEP + 1 ))); do
    delete_snapshot "$extra"
  done
  [ "$(detect_loader)" != "systemd-boot" ] || arm_main_entry
  sync
}

# Seconds since the epoch of a snapshot id, which is a local time.
snapshot_epoch() {
  local id="$1"
  date -d "${id:0:8} ${id:9:2}:${id:11:2}:${id:13:2}" +%s
}

boot_epoch() {
  awk '/^btime /{ print $2 }' /proc/stat
}

# Before an update: a snapshot of the system that booted, if there is none
# since the boot yet.
cmd_pre_update() {
  local newest
  require_root
  if [ "$(findmnt -no FSTYPE /)" != "btrfs" ]; then
    echo "The root file system is not btrfs, updating without snapshot."
    return 0
  fi
  if [ ! -f "$LOADER_CONF" ] && [ ! -f "$SYSLINUX_CFG" ]; then
    echo "No supported boot loader found, updating without snapshot."
    return 0
  fi
  # An update would change the snapshot and replace the kernel of the main
  # system on /boot. The main system has to be repaired first.
  [ "$(current_subvolume)" = "$ROOT_SUBVOLUME" ] \
    || die "Running from $(current_subvolume). Repair the main system on the Recovery page before updating."
  newest="$(list_ids | head -n 1)"
  if [ -n "$newest" ] && [ "$(snapshot_epoch "$newest")" -ge "$(boot_epoch)" ]; then
    echo "Keeping snapshot $newest: the system was not restarted since, so it is still the last one that booted."
    [ "$(detect_loader)" != "systemd-boot" ] || arm_main_entry
    sync
    return 0
  fi
  cmd_create
}

cmd_arm() {
  require_root
  if [ "$(detect_loader)" != "systemd-boot" ]; then
    echo "Boot counting is only supported with systemd-boot."
    return 0
  fi
  arm_main_entry
  sync
}

# Prints the id of the running snapshot, or fails on the main system.
running_snapshot() {
  local current
  current="$(current_subvolume)"
  [[ "$current" == "$SNAPSHOT_SUBVOLUMES/"* ]] || die "Not running from a snapshot."
  echo "${current#"$SNAPSHOT_SUBVOLUMES"/}"
}

# Boots the main system again, e.g. if it only failed because the check
# after the boot timed out.
cmd_retry() {
  require_root
  running_snapshot > /dev/null
  if [ "$(detect_loader)" = "systemd-boot" ]; then
    arm_main_entry
  else
    echo "Syslinux starts the main system by default."
  fi
  sync
}

# Replaces the main system by a copy of the running snapshot. The main system
# is kept as @broken-<time>, the snapshot itself stays unchanged.
cmd_restore() {
  local id broken old
  require_root
  require_btrfs
  id="$(running_snapshot)"
  [ -f "$SNAPSHOT_DIR/$id/$KERNEL" ] && [ -f "$SNAPSHOT_DIR/$id/$INITRAMFS" ] \
    || die "The kernel of snapshot $id is missing on $BOOT_DIR."
  ! mountpoint -q "$MAIN_MOUNT" || umount "$MAIN_MOUNT"
  mount_top_level
  [ -d "$top/$ROOT_SUBVOLUME" ] || die "Subvolume $ROOT_SUBVOLUME not found."
  # Only the last broken system is kept.
  for old in "$top/$BROKEN_PREFIX"*; do
    btrfs -q subvolume delete --recursive "$old"
    echo "Removed $(basename "$old")"
  done
  broken="$BROKEN_PREFIX$(date +%Y%m%d-%H%M%S)"
  mv "$top/$ROOT_SUBVOLUME" "$top/$broken"
  btrfs -q subvolume snapshot "$top/$SNAPSHOT_SUBVOLUMES/$id" "$top/$ROOT_SUBVOLUME"
  # The kernel is on /boot, not in the subvolume. The one on /boot belongs to
  # the broken system.
  cp "$SNAPSHOT_DIR/$id/$KERNEL" "$BOOT_DIR/.$KERNEL.tmp"
  cp "$SNAPSHOT_DIR/$id/$INITRAMFS" "$BOOT_DIR/.$INITRAMFS.tmp"
  sync
  mv "$BOOT_DIR/.$KERNEL.tmp" "$BOOT_DIR/$KERNEL"
  mv "$BOOT_DIR/.$INITRAMFS.tmp" "$BOOT_DIR/$INITRAMFS"
  [ "$(detect_loader)" != "systemd-boot" ] || arm_main_entry
  sync
  echo "Restored the main system from snapshot $id. The broken one was kept as $broken."
}

# Mounts the main system read-only and prints where.
cmd_mount_main() {
  local source
  require_root
  require_btrfs
  running_snapshot > /dev/null
  if ! mountpoint -q "$MAIN_MOUNT"; then
    source="$(findmnt -no SOURCE /)"
    mkdir -p "$MAIN_MOUNT"
    mount -o ro,subvol="/$ROOT_SUBVOLUME" "${source%%[*}" "$MAIN_MOUNT"
  fi
  echo "$MAIN_MOUNT"
}

cmd_list() {
  local id marker current
  current="$(current_subvolume)"
  for id in $(list_ids); do
    marker=" "
    [ "$current" != "$SNAPSHOT_SUBVOLUMES/$id" ] || marker="*"
    echo "$marker $id"
  done
}

cmd_remove() {
  local id="${1:-}"
  require_root
  require_btrfs
  [[ "$id" =~ ^[0-9]{8}-[0-9]{6}$ ]] || usage
  [ -d "$SNAPSHOT_DIR/$id" ] || die "Snapshot $id not found."
  [ "$(current_subvolume)" != "$SNAPSHOT_SUBVOLUMES/$id" ] \
    || die "Snapshot $id is currently running."
  mount_top_level
  delete_snapshot "$id"
  sync
}

case "${1:-}" in
  create) cmd_create ;;
  pre-update) cmd_pre_update ;;
  list) cmd_list ;;
  remove) cmd_remove "${2:-}" ;;
  arm) cmd_arm ;;
  retry) cmd_retry ;;
  restore) cmd_restore ;;
  mount-main) cmd_mount_main ;;
  *) usage ;;
esac
