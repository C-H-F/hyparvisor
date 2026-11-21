#!/bin/bash
# Reads and writes the files libvirt keeps for a VM outside of its disks, for
# backups and restores: the UEFI variables (NVRAM) and the state of the
# emulated TPM. They belong to libvirt-qemu or tss and are not readable by
# Hyparvisor.
#
# Hyparvisor may run this with sudo, so only files below ALLOWED are read or
# written, after resolving symbolic links.
set -euo pipefail

NVRAM=/var/lib/libvirt/qemu/nvram
TPM_STATE=/var/lib/libvirt/swtpm
ALLOWED=("$NVRAM" "$TPM_STATE")

die() {
  echo >&2 "vm-state: $1"
  exit 1
}

usage() {
  echo "Usage: $0 list <file or folder> | cat <file> | write <file>"
  exit 2
}

# Prints the resolved path, if it is below one of ALLOWED. "-m" allows a
# path that does not exist yet.
allowed_path() {
  local path
  path="$(realpath "${2:--e}" -- "$1" 2>/dev/null)" || die "$1 does not exist."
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
write)
  # Replaces the file by stdin. The owner is the one libvirt uses, it
  # would change it when starting the VM anyway.
  path="$(allowed_path "$2" -m)"
  [ ! -e "$path" ] || [ -f "$path" ] || die "$2 is not a file."
  case "$path" in
  "$TPM_STATE"/*) owner=tss ;;
  *) owner=libvirt-qemu ;;
  esac
  id -u "$owner" >/dev/null 2>&1 || owner=root
  folder="$(dirname -- "$path")"
  # New folders get the owner too, like swtpm/<uuid>/tpm2.
  until [ -d "$folder" ]; do
    missing="$folder"
    folder="$(dirname -- "$folder")"
  done
  mkdir -p -m 700 -- "$(dirname -- "$path")"
  [ -z "${missing:-}" ] || chown -R "$owner:" -- "$missing"
  temporary="$(mktemp -- "$path.XXXXXX")"
  cat >"$temporary"
  chmod 600 -- "$temporary"
  chown "$owner:" -- "$temporary"
  mv -f -- "$temporary" "$path"
  ;;
*)
  usage
  ;;
esac
