#!/bin/bash
# /usr/lib/hyparvisor/scripts/manage-repo.sh
# (Ich habe es umbenannt, da es jetzt mehr als nur "ensure" macht)

# --- SINGLE SOURCE OF TRUTH ---
PACMAN_CONF="/etc/pacman.conf"
REPO_CONF="/etc/pacman.d/hyparvisor-repo.conf"
SECTION_LINE="[hyparvisor-local]"
INCLUDE_LINE="Include = $REPO_CONF"
# ------------------------------

PACMAN_CONF_BACKUP="$PACMAN_CONF.bak.hyparvisor"
CMD="$1"

add_repo() {
  # Idempotenz-Check
  if grep -Fq "$SECTION_LINE" "$PACMAN_CONF"; then
    exit 0
  fi

  # Backup
  cp "$PACMAN_CONF" "$PACMAN_CONF_BACKUP"

  if ! grep -Fq "$SECTION_LINE" "$PACMAN_CONF"; then
    echo "" >> "$PACMAN_CONF"
    echo "$SECTION_LINE" >> "$PACMAN_CONF"
    echo "$INCLUDE_LINE" >> "$PACMAN_CONF"
  fi

  # Sync
  pacman -Sy
}

remove_repo() {
  # Delete include line ('Include = ...')
  if grep -Fq "$INCLUDE_LINE" "$PACMAN_CONF"; then
    sed -i "\#$INCLUDE_LINE#d" "$PACMAN_CONF"
  fi

  # Delete section header ('[hyparvisor-local]')
  if grep -Fq "$SECTION_LINE" "$PACMAN_CONF"; then
    # Escape brackets für sed: [ -> \[
    SAFE_PATTERN=$(echo "$SECTION_LINE" | sed 's/\[/\\\[/g; s/\]/\\\]/g')
    sed -i "/^$SAFE_PATTERN$/d" "$PACMAN_CONF"
  fi

  # Clean up empty lines at the end
  sed -i -e :a -e '/^\n*$/{$d;N;};/\n$/ba' "$PACMAN_CONF"

  # Remove backup file of PACMAN_CONF (from the installation)
  if [ -f "$PACMAN_CONF_BACKUP" ]; then
    rm -f "$PACMAN_CONF_BACKUP"
  fi
}

case "$CMD" in
  "install")
    add_repo
    ;;
  "remove")
    remove_repo
    ;;
  *)
    echo "Usage: $0 {install|remove}"
    exit 1
    ;;
esac
