#!/bin/bash
# The system update and the check for updates, which go on without the
# repository [hyparvisor] while its server cannot be reached: pacman stops
# as soon as one database cannot be downloaded, so a build machine that is
# switched off would otherwise also hold back the updates of Arch Linux.
# Leaving out [hyparvisor] is no partial upgrade: Arch is updated as a
# whole, only Hyparvisor stays at its version until the server is back.
#
#   system-update.sh run     the update, as root (hyparvisor-update.service)
#   system-update.sh check   like checkupdates, as any user: "<name> <old> ->
#                            <new>" lines, exit 2 if there are none
#
# Each server that cannot be reached is reported on stderr as
# "unreachable <url>", before anything else is done.
set -euo pipefail

REPO=hyparvisor
# PACMAN_CONF: another file, for tests.
PACMAN_CONF="${PACMAN_CONF:-/etc/pacman.conf}"

die() {
  echo >&2 "system-update: $1"
  exit 1
}

# The servers of [hyparvisor]; none if pacman.conf has no such repository.
servers() {
  pacman-conf --config "$PACMAN_CONF" --repo="$REPO" Server 2>/dev/null || true
}

# Succeeds if [hyparvisor] is not configured, or one of its servers serves
# its database. Otherwise prints the servers as "unreachable <url>".
reachable() {
  local list server
  list="$(servers)"
  [ -n "$list" ] || return 0
  while IFS= read -r server; do
    # One byte is enough to know; -L for the redirects of release downloads.
    if curl -fsL -o /dev/null --max-time 20 -r 0-0 "$server/$REPO.db"; then
      return 0
    fi
  done <<<"$list"
  while IFS= read -r server; do
    echo >&2 "unreachable $server"
  done <<<"$list"
  return 1
}

# Writes pacman.conf without the section [hyparvisor] to $1.
without_repo() {
  awk -v name="[$REPO]" '
    /^[[:space:]]*\[/ { section = $0; gsub(/[[:space:]]/, "", section); skip = (section == name) }
    !skip
  ' "$PACMAN_CONF" >"$1"
  pacman-conf --config "$1" >/dev/null || die "pacman.conf without [$REPO] is not valid."
}

TMP=""
cleanup() {
  [ -z "$TMP" ] || rm -rf -- "$TMP"
}
trap cleanup EXIT

# The configuration to use: pacman.conf, or a copy without [hyparvisor]
# while its server cannot be reached.
choose_config() {
  CONF="$PACMAN_CONF"
  if ! reachable; then
    TMP="$(mktemp -d)"
    CONF="$TMP/pacman.conf"
    without_repo "$CONF"
    UNREACHABLE=true
  else
    UNREACHABLE=false
  fi
}

case "${1:-}" in
run)
  [ "$(id -u)" = 0 ] || die "Must be run as root."
  # The messages go to the log of the update as well.
  choose_config 2>&1
  if [ "$UNREACHABLE" = true ]; then
    echo "⚠️ The update server of Hyparvisor cannot be reached: the system is updated without it, Hyparvisor stays at its version."
  fi
  pacman --config "$CONF" -Sy --needed --noconfirm archlinux-keyring
  pacman --config "$CONF" -Syu --noconfirm
  ;;
check)
  choose_config
  if [ "$UNREACHABLE" = false ]; then
    exec checkupdates --nocolor
  fi
  # What checkupdates does, with the copy of pacman.conf: a database of its
  # own, so the one of pacman is not touched.
  dbpath="$(pacman-conf DBPath)"
  db="${TMPDIR:-/tmp}/checkup-db-without-$REPO-$UID"
  mkdir -p "$db"
  ln -sfn "${dbpath%/}/local" "$db/local"
  if ! out="$(fakeroot -- pacman -Sy --disable-sandbox-filesystem --config "$CONF" --dbpath "$db" --logfile /dev/null 2>&1)"; then
    rm -f -- "$db/db.lck"
    echo >&2 "$out"
    die "Cannot fetch updates"
  fi
  updates="$(pacman -Qu --config "$CONF" --dbpath "$db" 2>/dev/null | grep -v '\[.*\]' || true)"
  [ -n "$updates" ] || exit 2
  printf '%s\n' "$updates"
  ;;
*)
  echo "Usage: $0 run | check"
  exit 2
  ;;
esac
