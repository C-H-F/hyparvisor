#!/bin/bash
# Sets the server Hyparvisor updates itself from: a pacman repository
# [hyparvisor] with the package hyparvisor, such as the latest GitHub
# release or "bun run serve" on a build machine. The system update then
# updates Hyparvisor as well.
#
#   update-server.sh set <url> signed|unsigned
#   update-server.sh off
#   update-server.sh uninstall
#
# uninstall is off while pacman runs, from the removal of the package.
# sudoers does not allow it to Hyparvisor.
#
# Hyparvisor may run this with sudo, so the URL is checked here: http or
# https, a host, an optional port and path, nothing pacman would read as
# something else. "unsigned" accepts packages without a signature, for
# test builds only: whoever controls the server or the network in between
# can then install anything as root.
set -euo pipefail

PACMAN_CONF=/etc/pacman.conf
REPO_CONF=/etc/pacman.d/hyparvisor-update.conf

die() {
  echo >&2 "update-server: $1"
  exit 1
}

usage() {
  echo "Usage: $0 set <url> signed|unsigned | off | uninstall"
  exit 2
}

[ "$(id -u)" = 0 ] || die "Must be run as root."
[ $# -ge 1 ] || usage

# pacman reads its configuration while it runs.
if [ "$1" != uninstall ] && [ -e /var/lib/pacman/db.lck ]; then
  die "pacman is running, try again when it is done."
fi

REPO_TOOL=/usr/lib/hyparvisor/scripts/pacman-repo.sh

# pacman-repo.sh adds and removes the block in pacman.conf, and only if it
# looks the way Hyparvisor writes it. Its reason, without its name.
repo() {
  local out rc=0
  out="$("$REPO_TOOL" "$1" hyparvisor "$REPO_CONF" 2>&1)" || rc=$?
  REPO_MESSAGE="${out#pacman-repo: }"
  return "$rc"
}

case "$1" in
set)
  [ $# = 3 ] || usage
  url="${2%/}"
  [[ "$url" =~ ^https?://([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?(/[A-Za-z0-9._~%/-]*)?$ ]] \
    || die "$2 is not an http or https address of a server."
  case "$3" in
  signed) siglevel="Required DatabaseOptional" ;;
  unsigned) siglevel="Never" ;;
  *) usage ;;
  esac
  existed=false
  [ ! -e "$REPO_CONF" ] || existed=true
  tmp="$(mktemp "$REPO_CONF.XXXXXX")"
  cat >"$tmp" <<EOF
# Written by Hyparvisor (System → Settings → Hyparvisor updates).
# The repository [hyparvisor] in $PACMAN_CONF includes this file.
SigLevel = $siglevel
Server = $url
EOF
  chmod 644 "$tmp"
  mv -f -- "$tmp" "$REPO_CONF"
  if ! repo add; then
    # Nothing includes it then.
    [ "$existed" = true ] || rm -f -- "$REPO_CONF"
    die "$REPO_MESSAGE"
  fi
  ;;
off | uninstall)
  [ $# = 1 ] || usage
  if ! repo remove; then
    # pacman.conf still includes the file: it stays, so pacman keeps working.
    if [ "$1" = uninstall ]; then
      echo >&2 "⚠️ Warning: $REPO_MESSAGE"
      exit 0
    fi
    die "$REPO_MESSAGE"
  fi
  rm -f -- "$REPO_CONF" /var/lib/pacman/sync/hyparvisor.db /var/lib/pacman/sync/hyparvisor.db.sig
  ;;
*)
  usage
  ;;
esac
