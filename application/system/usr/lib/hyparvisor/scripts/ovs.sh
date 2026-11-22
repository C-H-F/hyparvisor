#!/bin/bash
# Runs ovs-vsctl for the virtual switches of Hyparvisor.
#
# Hyparvisor may run this with sudo. ovs-vsctl itself can write files as
# root (--log-file), use other databases (--db) and open the switch to the
# network (set-manager), so only the commands and options Hyparvisor uses
# are passed on: bridges, ports and interfaces, nothing else.
set -euo pipefail

die() {
  echo >&2 "ovs: $1"
  exit 1
}

[ "$(id -u)" = 0 ] || die "Must be run as root."

# Global options, before the first command.
GLOBAL='^--(timeout=[0-9]{1,3}|format=json|columns=[A-Za-z0-9_,]+)$'
# Options of a single command.
LOCAL='^--(if-exists|may-exist)$'
COMMANDS=' add-br add-port del-br del-port br-exists port-to-br list-ports list-br show list get set remove clear find '
TABLE_COMMANDS=' list get set remove clear find '
TABLES=' bridge port interface '

# Each command starts after "--", or with the first argument that is not a
# global option.
expect=command
global=true
table_next=false
for arg in "$@"; do
  if [ "$arg" = -- ]; then
    expect=command
    global=false
    table_next=false
    continue
  fi
  if [ "$expect" = command ]; then
    if [[ "$arg" == -* ]]; then
      if $global && [[ "$arg" =~ $GLOBAL ]]; then continue; fi
      [[ "$arg" =~ $LOCAL ]] || die "Option $arg is not allowed."
      global=false
      continue
    fi
    [[ "$COMMANDS" == *" $arg "* ]] || die "Command $arg is not allowed."
    [[ "$TABLE_COMMANDS" != *" $arg "* ]] || table_next=true
    expect=arguments
    global=false
    continue
  fi
  [[ "$arg" != -* ]] || die "Option $arg is not allowed here."
  if $table_next; then
    [[ "$TABLES" == *" ${arg,,} "* ]] || die "Table $arg is not allowed."
    table_next=false
  fi
done
[ "$expect" = arguments ] || die "No command given."

exec /usr/bin/ovs-vsctl "$@"
