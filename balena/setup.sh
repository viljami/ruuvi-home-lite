#!/usr/bin/env bash
# Ruuvi Home Lite on balenaCloud, for a Raspberry Pi 5 running balenaOS.
# Run it from a computer with the balena CLI (22 or newer):
#
#   balena/setup.sh [fleet]        (default fleet: ruuvi-home-lite)
#
# It logs in if needed, creates the fleet if missing, pushes this folder as
# a release, and sets the passwords and the Edgewit token as service
# variables. Running it again pushes a new release and keeps the passwords.
set -euo pipefail
cd "$(dirname "$0")"

FLEET="${1:-ruuvi-home-lite}"
DEVICE_TYPE=raspberrypi5

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}
confirm() {
  local answer
  read -r -p "$1 [y/N] " answer
  [[ "$answer" =~ ^[Yy] ]]
}
# "k" and 48 hex characters. NATS reads a variable in its config as a value,
# so a password starting with a digit would become a number; the letter
# keeps it a string (as in scripts/setup.sh).
random() { printf 'k%s' "$(openssl rand -hex 24)"; }

# Sets a service variable without putting the value on the command line:
# `balena env set NAME` reads the value from its own environment.
set_var() {
  local service="$1" name="$2" value="$3"
  env "$name=$value" balena env set "$name" --fleet "$FLEET" --service "$service" --quiet
}

command -v balena >/dev/null ||
  die "the balena CLI is missing: https://github.com/balena-io/balena-cli/blob/master/INSTALL.md"
command -v openssl >/dev/null || die "openssl is missing"
major="$(balena version | cut -d. -f1)"
[ "${major:-0}" -ge 22 ] || die "balena CLI $(balena version) is too old: 22 or newer is needed"

if ! balena whoami >/dev/null 2>&1; then
  say "Logging in to balenaCloud"
  balena login
fi

if ! balena fleet "$FLEET" >/dev/null 2>&1; then
  confirm "Fleet $FLEET does not exist. Create it for the Raspberry Pi 5?" || exit 0
  balena fleet create "$FLEET" --type "$DEVICE_TYPE"
fi

say "Pushing a release to $FLEET (balena builds NATS and pulls the other images)"
balena push "$FLEET"

# Service variables need the services, which the first release created.
nats_vars="$(balena env list --fleet "$FLEET" --service nats --json 2>/dev/null || true)"
if grep -q '"NATS_GATEWAY_PASS"' <<<"$nats_vars"; then
  say "Passwords are already set; keeping them"
  GATEWAY_PASS=""
else
  say "Setting random passwords and the Edgewit token"
  GATEWAY_PASS="$(random)"
  backend_pass="$(random)"
  token="$(random)"
  set_var nats NATS_GATEWAY_PASS "$GATEWAY_PASS"
  set_var nats NATS_BACKEND_PASS "$backend_pass"
  set_var ruuvi-app NATS_PASS "$backend_pass"
  set_var edgewit EDGEWIT_AUTH_TOKEN "$token"
  set_var ruuvi-app EDGEWIT_TOKEN "$token"
fi

devices="$(balena device list --fleet "$FLEET" --json 2>/dev/null || true)"
if ! grep -q '"uuid"' <<<"$devices"; then
  cat <<TEXT

No device in $FLEET yet. Either flash balenaOS downloaded from the fleet's
page in the dashboard, or move a Pi that runs balenaOS into it:
  balena device list
  balena device move <uuid> --fleet $FLEET
TEXT
fi

cat <<TEXT

Done. Once the device has downloaded the release:
  Dashboard:  http://<device address>:3000
  Gateway:    MQTT to <device address>, port 1883, user "gateway"
TEXT
if [ -n "$GATEWAY_PASS" ]; then
  echo "  Gateway password: $GATEWAY_PASS"
else
  echo "  Gateway password: balena env list --fleet $FLEET --service nats"
fi
echo "  The device address is in the dashboard, or: balena device list --fleet $FLEET"
