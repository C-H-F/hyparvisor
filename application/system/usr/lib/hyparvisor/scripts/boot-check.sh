#!/bin/bash
# Confirms that Hyparvisor is reachable after a boot. Only then is the boot
# entry marked as good by systemd-bless-boot. See hyparvisor-boot-check.service.
set -u

PORT="${HYPARVISOR_PORT:-80}"
ATTEMPTS=60

if ! systemctl -q is-enabled hyparvisor.service; then
  echo "hyparvisor.service is not enabled, nothing to check."
  exit 0
fi

for _ in $(seq "$ATTEMPTS"); do
  if systemctl -q is-active hyparvisor.service \
    && (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
    echo "OK: Hyparvisor is reachable on port $PORT."
    exit 0
  fi
  sleep 2
done

echo >&2 "Hyparvisor did not become reachable on port $PORT."
exit 1
