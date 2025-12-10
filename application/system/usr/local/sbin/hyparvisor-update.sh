#!/bin/bash
set -euo pipefail

LOGDIR=/var/log/hyparvisor
LOGFILE="$LOGDIR/update.log"

mkdir -p "$LOGDIR"

{
  echo "===== $(date --iso-8601=seconds) : Update started ====="
  pacman -Syu --noconfirm
  pacman -Sc --noconfirm
  echo "===== $(date --iso-8601=seconds) : Update completed ====="
} >> "$LOGFILE" 2>&1
