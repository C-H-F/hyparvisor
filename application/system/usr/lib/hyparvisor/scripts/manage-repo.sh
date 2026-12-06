#!/bin/bash
# The repositories of Hyparvisor in pacman, for the installation and removal
# of Hyparvisor: the only times pacman.conf is changed. Its block
#
#   [hyparvisor-local]
#   Include = /etc/pacman.d/hyparvisor.conf
#
# includes a file that belongs to Hyparvisor. It holds the repository of the
# features, [hyparvisor-local], and the update server, [hyparvisor], which
# update-server.sh writes. pacman-repo.sh only changes the block Hyparvisor
# wrote.
#
#   manage-repo.sh install   adds what is missing; keeps what is there
#   manage-repo.sh reset     an empty repository of the features
#   manage-repo.sh remove    removes it all again
#
# remove leaves a section it did not write, and then also the files it
# includes, so pacman keeps working: exit code 3.
set -uo pipefail

REPO_CONF=/etc/pacman.d/hyparvisor.conf
SERVER_CONF=/etc/hyparvisor/update-server.conf
REPO_DIR=/var/lib/hyparvisor/repo
REPO_DB="$REPO_DIR/hyparvisor-local.db"
REPO_TOOL=/usr/lib/hyparvisor/scripts/pacman-repo.sh
UPDATE_SERVER=/usr/lib/hyparvisor/scripts/update-server.sh
# Older versions kept a copy of pacman.conf before they changed it, and
# wrote the repositories into files of their own.
PACMAN_CONF_BACKUP=/etc/pacman.conf.bak.hyparvisor
OLD_REPO_FILES=(/etc/pacman.d/hyparvisor-repo.conf /etc/pacman.d/hyparvisor-update.conf)

# An empty repository owned by root: pacman fails on a repository without a
# database, and repo-add writes none without packages.
reset_repo() {
  rm -rf -- "$REPO_DIR"
  install -d -m 755 -o root -g root "$REPO_DIR"
  bsdtar -czf "$REPO_DB.tar.gz" --files-from /dev/null
  ln -s "$(basename "$REPO_DB").tar.gz" "$REPO_DB"
}

case "${1:-}" in
install)
  [ -f "$REPO_DB" ] || reset_repo
  # Anew, with the update server that was chosen, if any.
  "$UPDATE_SERVER" write || exit 1
  "$REPO_TOOL" add hyparvisor-local "$REPO_CONF"
  ;;
reset)
  reset_repo
  ;;
remove)
  "$REPO_TOOL" remove hyparvisor-local "$REPO_CONF"
  rc=$?
  rm -f -- "$PACMAN_CONF_BACKUP"
  # Unless a section left in pacman.conf still includes them
  for old in "${OLD_REPO_FILES[@]}"; do
    grep -qF "$old" /etc/pacman.conf 2>/dev/null || rm -f -- "$old"
  done
  [ "$rc" = 0 ] || exit "$rc"
  rm -rf -- "$REPO_DIR"
  rm -f -- "$REPO_CONF" "$SERVER_CONF"
  rmdir /etc/hyparvisor 2>/dev/null || true
  # The copies of the databases pacman synced
  rm -f -- /var/lib/pacman/sync/hyparvisor-local.db /var/lib/pacman/sync/hyparvisor-local.db.sig \
    /var/lib/pacman/sync/hyparvisor.db /var/lib/pacman/sync/hyparvisor.db.sig
  ;;
*)
  echo "Usage: $0 install | reset | remove"
  exit 2
  ;;
esac
