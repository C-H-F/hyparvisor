#!/bin/bash
# Sets the server Hyparvisor updates itself from: a pacman repository
# [hyparvisor] with the package hyparvisor, such as the latest GitHub
# release or "bun run serve" on a build machine. The system update then
# updates Hyparvisor as well.
#
#   update-server.sh set <url> signed|unsigned
#   update-server.sh off
#   update-server.sh check
#   update-server.sh write
#
# pacman.conf is only changed when Hyparvisor is installed or removed
# (manage-repo.sh): its block includes /etc/pacman.d/hyparvisor.conf, which
# belongs to Hyparvisor alone. This script writes that file. The chosen
# server is kept in /etc/hyparvisor/update-server.conf.
#
# check asks the server before an update or a check for updates. While it
# cannot be reached, hyparvisor.conf leaves out [hyparvisor], so pacman
# updates the rest of the system instead of failing; once the server
# answers again, check puts it back. A server that cannot be reached is
# reported on stdout as "unreachable <url> ...".
#
# write writes hyparvisor.conf from the chosen server, also while pacman
# runs: for manage-repo.sh during the installation. sudoers does not allow
# it to Hyparvisor.
#
# Hyparvisor may run this with sudo, so the URL is checked here: http or
# https, a host, an optional port and path, nothing pacman would read as
# something else. "unsigned" accepts packages without a signature, for
# test builds only: whoever controls the server or the network in between
# can then install anything as root.
set -euo pipefail

# PACMAN_D and STATE_DIR: other folders, for tests.
PACMAN_D="${PACMAN_D:-/etc/pacman.d}"
STATE_DIR="${STATE_DIR:-/etc/hyparvisor}"
REPO_CONF="$PACMAN_D/hyparvisor.conf"
SERVER_CONF="$STATE_DIR/update-server.conf"
LOCAL_REPO=/var/lib/hyparvisor/repo

die() {
  echo >&2 "update-server: $1"
  exit 1
}

usage() {
  echo "Usage: $0 set <url> signed|unsigned | off | check | write"
  exit 2
}

[ "$(id -u)" = 0 ] || [ -n "${PACMAN_D+x}" ] || die "Must be run as root."
[ $# -ge 1 ] || usage

pacman_running() {
  [ -e /var/lib/pacman/db.lck ]
}

# A value of the chosen server: SigLevel or Server.
value() {
  [ -f "$SERVER_CONF" ] || return 0
  sed -n "s/^$1 = //p" "$SERVER_CONF" | head -n 1
}

# Replaces a file as a whole, readable by everyone.
write_file() {
  local file="$1" tmp
  tmp="$(mktemp "$file.XXXXXX")"
  cat >"$tmp"
  chmod 644 "$tmp"
  mv -f -- "$tmp" "$file"
}

# hyparvisor.conf: the repository of the features, and the update server
# unless $1 is "without".
write_repo_conf() {
  local server siglevel
  server="$(value Server)"
  siglevel="$(value SigLevel)"
  {
    cat <<EOF
# Written by Hyparvisor, changes by hand are lost. /etc/pacman.conf includes
# it in [hyparvisor-local], the repository of the features.
SigLevel = Optional TrustAll
Server = file://$LOCAL_REPO
EOF
    if [ -n "$server" ]; then
      echo
      if [ "${1:-}" = without ]; then
        cat <<EOF
# The update server of Hyparvisor, $server, could not be
# reached: left out until it answers again, so pacman can update the rest.
EOF
      else
        cat <<EOF
# The update server of Hyparvisor (System → Settings → Hyparvisor updates)
[hyparvisor]
SigLevel = $siglevel
Server = $server
EOF
      fi
    fi
  } | write_file "$REPO_CONF"
}

# Whether the server serves its database. One byte is enough to know; -L
# for the redirects of release downloads.
reachable() {
  curl -fsL -o /dev/null --max-time 20 -r 0-0 "$1/hyparvisor.db"
}

case "$1" in
set)
  [ $# = 3 ] || usage
  # pacman reads its configuration while it runs.
  ! pacman_running || die "pacman is running, try again when it is done."
  url="${2%/}"
  [[ "$url" =~ ^https?://([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?(/[A-Za-z0-9._~%/-]*)?$ ]] \
    || die "$2 is not an http or https address of a server."
  case "$3" in
  signed) siglevel="Required DatabaseOptional" ;;
  unsigned) siglevel="Never" ;;
  *) usage ;;
  esac
  install -d -m 755 "$STATE_DIR"
  printf '%s\n' \
    "# The update server of Hyparvisor, written by Hyparvisor." \
    "SigLevel = $siglevel" \
    "Server = $url" | write_file "$SERVER_CONF"
  write_repo_conf
  ;;
off)
  [ $# = 1 ] || usage
  ! pacman_running || die "pacman is running, try again when it is done."
  rm -f -- "$SERVER_CONF"
  write_repo_conf
  rm -f -- /var/lib/pacman/sync/hyparvisor.db /var/lib/pacman/sync/hyparvisor.db.sig
  ;;
check)
  [ $# = 1 ] || usage
  # Only before pacman: while it runs, the file stays as it is.
  ! pacman_running || exit 0
  [ -f "$REPO_CONF" ] || die "$REPO_CONF is missing, reinstall Hyparvisor."
  server="$(value Server)"
  if [ -z "$server" ] || reachable "$server"; then
    write_repo_conf
  else
    write_repo_conf without
    echo "unreachable $server (pacman goes on without [hyparvisor] until it answers again)"
  fi
  ;;
write)
  [ $# = 1 ] || usage
  write_repo_conf
  ;;
*)
  usage
  ;;
esac
