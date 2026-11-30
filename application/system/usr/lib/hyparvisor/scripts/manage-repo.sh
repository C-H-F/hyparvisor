#!/bin/bash
# Adds and removes the repository of the features, [hyparvisor-local], in
# pacman.conf, for the installation and removal of Hyparvisor.
# pacman-repo.sh only changes the block Hyparvisor wrote.
#
#   manage-repo.sh install | remove
#
# remove leaves a section it did not write, and then also the files it
# includes, so pacman keeps working: exit code 3.

REPO_CONF="/etc/pacman.d/hyparvisor-repo.conf"
REPO_DIR="/var/lib/hyparvisor/repo"
REPO_TOOL="/usr/lib/hyparvisor/scripts/pacman-repo.sh"
# Older versions kept a copy of pacman.conf before they changed it.
PACMAN_CONF_BACKUP="/etc/pacman.conf.bak.hyparvisor"

case "$1" in
install)
  "$REPO_TOOL" add hyparvisor-local "$REPO_CONF"
  ;;
remove)
  "$REPO_TOOL" remove hyparvisor-local "$REPO_CONF"
  rc=$?
  rm -f -- "$PACMAN_CONF_BACKUP"
  [ "$rc" = 0 ] || exit "$rc"
  rm -rf -- "$REPO_DIR"
  # The copy of the repository database pacman synced
  rm -f -- /var/lib/pacman/sync/hyparvisor-local.db /var/lib/pacman/sync/hyparvisor-local.db.sig
  ;;
*)
  echo "Usage: $0 install|remove"
  exit 2
  ;;
esac
