#!/bin/bash
# Reads the files libvirt keeps for a VM outside of its disks, for backups:
# the UEFI variables (NVRAM) and the state of the emulated TPM. They belong
# to libvirt-qemu or tss and are not readable by Hyparvisor.
#
# Hyparvisor may run this with sudo, so only files below ALLOWED are read,
# after resolving symbolic links.
set -euo pipefail

ALLOWED=(/var/lib/libvirt/qemu/nvram /var/lib/libvirt/swtpm)

die() {
  echo >&2 "vm-state: $1"
  exit 1
}

usage() {
  echo "Usage: $0 list <file or folder> | cat <file>"
  exit 2
}

# Prints the resolved path, if it is below one of ALLOWED.
allowed_path() {
  local path
  path="$(realpath -e -- "$1" 2>/dev/null)" || die "$1 does not exist."
  for root in "${ALLOWED[@]}"; do
    case "$path" in
    "$root"/*)
      echo "$path"
      return
      ;;
    esac
  done
  die "$1 is not a file of libvirt."
}

[ "$(id -u)" = 0 ] || die "Must be run as root."
[ $# = 2 ] || usage

case "$1" in
list)
  # "<size><tab><modified><tab><path>" for the file or every file in the
  # folder, the time in seconds. Links are not followed.
  path="$(allowed_path "$2")"
  if [ -d "$path" ]; then
    find "$path" -type f -printf '%s\t%T@\t%p\n'
  elif [ -f "$path" ]; then
    stat -c $'%s\t%Y\t%n' -- "$path"
  else
    die "$2 is not a file."
  fi
  ;;
cat)
  path="$(allowed_path "$2")"
  [ -f "$path" ] || die "$2 is not a file."
  cat -- "$path"
  ;;
*)
  usage
  ;;
esac
