#!/bin/bash
# Confirms that Hyparvisor answers HTTP requests after a boot. Only then is the
# boot entry marked as good by systemd-bless-boot. See
# hyparvisor-boot-check.service.
#
# The port is taken from the running process, so it does not matter whether it
# was set with HYPARVISOR_PORT, an EnvironmentFile or --port.
set -u

SERVICE="hyparvisor.service"
# Total time to wait for Hyparvisor, in seconds.
TIMEOUT=120

# Prints "<host> <port>" of the first TCP socket the service listens on.
listen_address() {
  local pid
  pid="$(systemctl show -p MainPID --value "$SERVICE")"
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
  ss -Hltnp 2>/dev/null | awk -v pid="pid=$pid," '
    index($0, pid) {
      address = $4
      port = address
      sub(/.*:/, "", port)
      host = substr(address, 1, length(address) - length(port) - 1)
      gsub(/[][]/, "", host)
      if (host == "*" || host == "0.0.0.0" || host == "::") host = "127.0.0.1"
      print host, port
      exit
    }'
}

# Sends a HTTP request and succeeds on any answer below 500.
http_ok() {
  local host="$1" port="$2" status
  exec 3<>"/dev/tcp/$host/$port" || return 1
  printf 'GET / HTTP/1.0\r\nHost: localhost\r\n\r\n' >&3
  read -r -t 5 _ status _ <&3
  exec 3<&-
  [[ "$status" =~ ^[1-4][0-9][0-9]$ ]]
}

if ! systemctl -q is-enabled "$SERVICE"; then
  echo "$SERVICE is not enabled, nothing to check."
  exit 0
fi

while (( SECONDS < TIMEOUT )); do
  if systemctl -q is-active "$SERVICE"; then
    read -r host port < <(listen_address) || true
    if [[ "${port:-}" =~ ^[0-9]+$ ]] && http_ok "$host" "$port" 2>/dev/null; then
      echo "OK: Hyparvisor answers on $host:$port."
      exit 0
    fi
  fi
  sleep 2
done

echo >&2 "Hyparvisor did not answer HTTP requests within $TIMEOUT seconds."
exit 1
