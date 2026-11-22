#!/bin/bash
# Changes the basic settings of the host for the system page: the host name,
# the time zone and whether the clock is synchronized over the network.
#
# Hyparvisor may run this with sudo, so every value is checked here: a host
# name of letters, digits and dashes, a time zone timedatectl knows, and
# "on" or "off".
set -euo pipefail

die() {
  echo >&2 "host-settings: $1"
  exit 1
}

usage() {
  echo "Usage: $0 hostname <name> | timezone <zone> | ntp on|off"
  exit 2
}

[ "$(id -u)" = 0 ] || die "Must be run as root."
[ $# = 2 ] || usage

case "$1" in
hostname)
  # One DNS label: up to 63 characters, no dash at either end.
  [[ "$2" =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$ ]] \
    || die "A host name has up to 63 letters, digits and dashes, and does not start or end with a dash."
  hostnamectl set-hostname "$2"
  ;;
timezone)
  timedatectl list-timezones | grep -qxF -- "$2" || die "Unknown time zone $2."
  timedatectl set-timezone "$2"
  ;;
ntp)
  case "$2" in
  on) timedatectl set-ntp true ;;
  off) timedatectl set-ntp false ;;
  *) usage ;;
  esac
  ;;
*)
  usage
  ;;
esac
