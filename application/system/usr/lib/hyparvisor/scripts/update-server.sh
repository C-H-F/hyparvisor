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
SECTION_LINE="[hyparvisor]"
INCLUDE_LINE="Include = $REPO_CONF"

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

# Changes pacman.conf as a whole, so a failure never leaves half of it.
edit_pacman_conf() {
  local tmp
  tmp="$(mktemp "$PACMAN_CONF.XXXXXX")"
  "$@" <"$PACMAN_CONF" >"$tmp" || {
    rm -f -- "$tmp"
    die "Could not change $PACMAN_CONF."
  }
  chmod 644 "$tmp"
  mv -f -- "$tmp" "$PACMAN_CONF"
}

# Also drops the empty lines at the end, which with_section added before.
without_section() {
  { grep -vFx -e "$SECTION_LINE" -e "$INCLUDE_LINE" || true; } \
    | awk 'NF { while (blank-- > 0) print ""; blank = 0; print; next } { blank++ }'
}

with_section() {
  without_section
  printf '\n%s\n%s\n' "$SECTION_LINE" "$INCLUDE_LINE"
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
  tmp="$(mktemp "$REPO_CONF.XXXXXX")"
  cat >"$tmp" <<EOF
# Written by Hyparvisor (System → Settings → Hyparvisor updates).
# The repository [hyparvisor] in $PACMAN_CONF includes this file.
SigLevel = $siglevel
Server = $url
EOF
  chmod 644 "$tmp"
  mv -f -- "$tmp" "$REPO_CONF"
  grep -Fqx "$SECTION_LINE" "$PACMAN_CONF" || edit_pacman_conf with_section
  ;;
off | uninstall)
  [ $# = 1 ] || usage
  if grep -Fqx -e "$SECTION_LINE" -e "$INCLUDE_LINE" "$PACMAN_CONF"; then
    edit_pacman_conf without_section
  fi
  rm -f -- "$REPO_CONF" /var/lib/pacman/sync/hyparvisor.db /var/lib/pacman/sync/hyparvisor.db.sig
  ;;
*)
  usage
  ;;
esac
