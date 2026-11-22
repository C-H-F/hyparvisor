#!/bin/bash
# Changes the network configuration of the host for the virtual switches:
# the systemd-networkd files of Hyparvisor, and the state of an interface.
#
# Hyparvisor may run this with sudo, so only files named 00-ovs-*.network or
# 99-hyparvisor-*.network in the two folders of systemd-networkd are written
# or removed, and only existing interfaces are changed.
set -euo pipefail

FILE='^/(run|etc)/systemd/network/(00-ovs|99-hyparvisor)-[A-Za-z0-9][A-Za-z0-9._-]{0,19}\.network$'
IFACE='^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$'

die() {
  echo >&2 "network: $1"
  exit 1
}

usage() {
  echo "Usage: $0 write <file> (content on stdin) | remove <file>"
  echo "       | link <interface> up|down | flush <interface>"
  echo "       | reconfigure <interface> | reload"
  exit 2
}

check_file() {
  [[ "$1" =~ $FILE ]] || die "$1 is not a network file of Hyparvisor."
}

check_iface() {
  [[ "$1" =~ $IFACE ]] || die "$1 is not an interface name."
  [ -e "/sys/class/net/$1" ] || die "There is no interface $1."
}

[ "$(id -u)" = 0 ] || die "Must be run as root."
[ $# -ge 1 ] || usage

case "$1" in
write)
  [ $# = 2 ] || usage
  check_file "$2"
  dir="$(dirname "$2")"
  install -d -m 755 "$dir"
  # Complete or not at all: networkd may read the file any time.
  tmp="$(mktemp "$dir/.hyparvisor.XXXXXX")"
  trap 'rm -f -- "$tmp"' EXIT
  cat >"$tmp"
  chown root:root "$tmp"
  chmod 644 "$tmp"
  mv -f -- "$tmp" "$2"
  trap - EXIT
  ;;
remove)
  [ $# = 2 ] || usage
  check_file "$2"
  rm -f -- "$2"
  ;;
link)
  [ $# = 3 ] || usage
  check_iface "$2"
  case "$3" in
  up | down) ip link set dev "$2" "$3" ;;
  *) usage ;;
  esac
  ;;
flush)
  [ $# = 2 ] || usage
  check_iface "$2"
  ip addr flush dev "$2"
  ;;
reconfigure)
  [ $# = 2 ] || usage
  check_iface "$2"
  networkctl reconfigure "$2"
  ;;
reload)
  [ $# = 1 ] || usage
  networkctl reload
  ;;
*)
  usage
  ;;
esac
