#!/usr/bin/env bash
# Ruuvi Home Lite on balenaCloud, for a Raspberry Pi 5 running balenaOS.
# Run it from a computer with the balena CLI (22 or newer):
#
#   balena/setup.sh [fleet]
#
# It logs in if needed, lets you pick one of your fleets or create one
# (or uses the fleet named), offers to move a device into it, pushes this
# folder as a release, and sets the passwords as service variables. Running it again on the same fleet is an update: it
# pushes a new release and only adds variables that are missing, never
# changing one that is set.
set -euo pipefail
cd "$(dirname "$0")"

FLEET="${1:-}"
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

# The named fields of each object in a balena `--json` list, tab-separated,
# one object per line. The CLI pretty-prints a flat list of objects, one
# field per line (indented by two spaces in CLI 26, four in older ones);
# null and numbers come out unquoted. Colour codes are dropped in case the
# CLI adds them.
records() {
  awk -v want="$*" '
    BEGIN { n = split(want, names, " ") }
    { gsub(/\033\[[0-9;]*m/, "") }
    /^[ \t]*\{[ \t]*$/ { split("", v); next }
    /^[ \t]*\},?[ \t]*$/ {
      line = ""
      for (i = 1; i <= n; i++) line = line (i > 1 ? "\t" : "") v[names[i]]
      print line
      next
    }
    match($0, /^[ \t]*"[a-z_]+": /) {
      field = substr($0, 1, RLENGTH)
      sub(/^[ \t]*"/, "", field)
      sub(/": $/, "", field)
      val = substr($0, RLENGTH + 1)
      sub(/,[ \t]*$/, "", val)
      gsub(/^"|"$/, "", val)
      v[field] = val
    }'
}

# Asks $2 for a number from 1 to $1; prints it, or nothing for Enter.
pick() {
  local answer
  read -r -p "$2 " answer
  [ -z "$answer" ] && return 0
  [[ "$answer" =~ ^[0-9]+$ ]] && [ "$answer" -ge 1 ] && [ "$answer" -le "$1" ] || die "no choice $answer"
  echo "$answer"
}

# Sets FLEET: the fleet named on the command line (created if missing), or
# one picked from the account's fleets, or a new one.
choose_fleet() {
  if [ -n "$FLEET" ]; then
    if ! balena fleet "$FLEET" >/dev/null 2>&1; then
      confirm "Fleet $FLEET does not exist. Create it for the Raspberry Pi 5?" || exit 0
      balena fleet create "$FLEET" --type "$DEVICE_TYPE"
    fi
    return 0
  fi
  local fleets=() types=() slug type choice i
  while IFS=$'\t' read -r slug type; do
    fleets+=("$slug")
    types+=("$type")
  done < <(NO_COLOR=1 balena fleet list --json | records slug device_type)
  if [ "${#fleets[@]}" -gt 0 ]; then
    say "Your fleets"
    for i in "${!fleets[@]}"; do
      printf '  %d) %s (%s)\n' "$((i + 1))" "${fleets[$i]}" "${types[$i]}"
    done
    choice="$(pick "${#fleets[@]}" "Use which fleet? Number, or Enter to create a new one:")"
    if [ -n "$choice" ]; then
      FLEET="${fleets[$((choice - 1))]}"
      type="${types[$((choice - 1))]}"
      if [ "$type" != "$DEVICE_TYPE" ]; then
        confirm "$FLEET is for $type, not $DEVICE_TYPE. Use it anyway?" || exit 0
      fi
      return 0
    fi
  fi
  read -r -p "Name of the new fleet [ruuvi-home-lite]: " FLEET
  FLEET="${FLEET:-ruuvi-home-lite}"
  balena fleet create "$FLEET" --type "$DEVICE_TYPE"
}

# When FLEET has no device, offers to move one of the account's others in.
choose_device() {
  local members uuids=() labels=() uuid name type fleet choice i
  members="$(balena device list --fleet "$FLEET" --json 2>/dev/null || true)"
  if grep -q '"uuid"' <<<"$members"; then
    return 0
  fi
  while IFS=$'\t' read -r uuid name type fleet; do
    uuids+=("$uuid")
    labels+=("$name ($type), in $fleet")
  done < <(NO_COLOR=1 balena device list --json | records uuid device_name device_type fleet)
  if [ "${#uuids[@]}" -eq 0 ]; then
    cat <<TEXT
No device yet. Download balenaOS from the fleet's page in the dashboard,
flash it and boot the Pi: it joins $FLEET by itself.
TEXT
    return 0
  fi
  say "$FLEET has no device. Your devices:"
  for i in "${!uuids[@]}"; do
    printf '  %d) %s %s\n' "$((i + 1))" "${uuids[$i]:0:7}" "${labels[$i]}"
  done
  choice="$(pick "${#uuids[@]}" "Move which device into $FLEET? Number, or Enter for none:")"
  if [ -n "$choice" ]; then
    balena device move "${uuids[$((choice - 1))]}" --fleet "$FLEET"
  fi
}

# The gateway's MQTT password: typed, to keep the one the gateway already
# has, or random for Enter. NATS reads it as a bare word in its config, so
# it must start with a letter and hold no spaces or quotes.
gateway_password() {
  local pass
  read -r -s -p "Gateway MQTT password (Enter for a random one): " pass
  echo >&2
  if [ -z "$pass" ]; then
    random
    return 0
  fi
  [[ "$pass" =~ ^[A-Za-z][A-Za-z0-9._~-]{7,}$ ]] ||
    die "use 8 or more letters, digits or . _ ~ -, starting with a letter"
  printf '%s' "$pass"
}

# The dashboard's admin password, for renaming sensors: typed, or random
# for Enter.
admin_password() {
  local pass
  read -r -s -p "Admin password for renaming sensors (Enter for a random one): " pass
  echo >&2
  if [ -z "$pass" ]; then
    openssl rand -hex 8
    return 0
  fi
  [[ "$pass" =~ ^[A-Za-z0-9._~-]{8,}$ ]] ||
    die "use 8 or more letters, digits or . _ ~ - for the admin password"
  printf '%s' "$pass"
}

# Sets a service variable without putting the value on the command line:
# `balena env set NAME` reads the value from its own environment.
set_var() {
  local service="$1" name="$2" value="$3"
  env "$name=$value" balena env set "$name" --fleet "$FLEET" --service "$service" --quiet
}

# The fleet's service variables, as "service<TAB>name<TAB>value<TAB>id" lines.
VARS=""
load_vars() {
  local service
  VARS=""
  for service in nats edgewit ruuvi-app cloud-import; do
    VARS+="$(NO_COLOR=1 balena env list --fleet "$FLEET" --service "$service" --json 2>/dev/null |
      records name value id | awk -v s="$service" '{ print s "\t" $0 }')"$'\n'
  done
}

# The value of variable $2 of service $1, or nothing.
var() {
  awk -F'\t' -v s="$1" -v n="$2" '$1 == s && $2 == n { print $3; exit }' <<<"$VARS"
}

# Deletes variable $2 of service $1, if it is set.
remove_var() {
  local id
  id="$(awk -F'\t' -v s="$1" -v n="$2" '$1 == s && $2 == n { print $4; exit }' <<<"$VARS")"
  [ -n "$id" ] || return 0
  say "Removing $2 from $1"
  balena env rm "$id" --service --yes
  CHANGED=1
}

# Edgewit 3 has users and roles in place of Edgewit 2's token, and stops at
# startup while EDGEWIT_AUTH_TOKEN is set. The token becomes the password of
# the user admin, which Edgewit 3 creates on its first start.
migrate_edgewit_token() {
  local token
  token="$(var edgewit EDGEWIT_AUTH_TOKEN)"
  token="${token:-$(var ruuvi-app EDGEWIT_TOKEN)}"
  [ -n "$token" ] || return 0
  say "Edgewit 3: the Edgewit token becomes the admin password"
  set_missing edgewit OPENSEARCH_INITIAL_ADMIN_PASSWORD "$token"
  set_missing ruuvi-app EDGEWIT_PASSWORD "$token"
  remove_var edgewit EDGEWIT_AUTH_TOKEN
  remove_var ruuvi-app EDGEWIT_TOKEN
  load_vars
}

# Sets variable $2 of service $1 to $3 unless it is set: never overwrites.
CHANGED=0
set_missing() {
  [ -n "$(var "$1" "$2")" ] && return 0
  say "Setting $2 for $1"
  set_var "$1" "$2" "$3"
  CHANGED=1
}

# Variables $2 of service $1 and $4 of service $3 must hold the same value.
set_pair() {
  local first second
  first="$(var "$1" "$2")"
  second="$(var "$3" "$4")"
  if [ -n "$first" ] && [ -n "$second" ] && [ "$first" != "$second" ]; then
    echo "Warning: $1 $2 and $3 $4 differ; give them the same value." >&2
  fi
  first="${first:-${second:-$(random)}}"
  set_missing "$1" "$2" "$first"
  set_missing "$3" "$4" "$first"
}

command -v balena >/dev/null ||
  die "the balena CLI is missing: https://github.com/balena-io/balena-cli/blob/master/INSTALL.md"
command -v openssl >/dev/null || die "openssl is missing"
# `balena version` prints "26.3.3" or "balena-cli/26.3.3 darwin-arm64 node-v24.23.0".
version="$(balena version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)"
major="${version%%.*}"
[ "${major:-0}" -ge 22 ] || die "balena CLI ${version:-of unknown version} is too old: 22 or newer is needed"

if ! balena whoami >/dev/null 2>&1; then
  say "Logging in to balenaCloud"
  balena login
fi

choose_fleet
choose_device

# An earlier run left the passwords in the fleet: this run is an update.
# An update pushes the new code and sets no variable that already exists,
# so passwords and anything you changed stay (only Edgewit 2's token is
# replaced, see migrate_edgewit_token); the readings live in NATS's volume,
# which a new release keeps, and Edgewit is rebuilt from them when its
# volume is new.
load_vars
if [ -n "$(var nats NATS_GATEWAY_PASS)" ]; then
  say "Update: $FLEET already runs Ruuvi Home Lite"
  echo "This pushes the code in this folder as a new release. Variables that"
  echo "are set stay as they are, and the stored readings are kept."
  confirm "Update $FLEET?" || exit 0
else
  say "Fresh install into $FLEET"
  confirm "Push Ruuvi Home Lite to $FLEET and create its passwords?" || exit 0
fi

say "Pushing a release to $FLEET (balena builds NATS and pulls the other images)"
balena push "$FLEET"

# Service variables need the services, which the first release created.
# Each pair shares one value: a half that is set gives its value to the
# other, and a missing pair gets a new one.
load_vars
GATEWAY_PASS=""
if [ -z "$(var nats NATS_GATEWAY_PASS)" ]; then
  GATEWAY_PASS="$(gateway_password)"
  set_missing nats NATS_GATEWAY_PASS "$GATEWAY_PASS"
fi
ADMIN_PASS=""
if [ -z "$(var ruuvi-app ADMIN_PASSWORD)" ]; then
  ADMIN_PASS="$(admin_password)"
  set_missing ruuvi-app ADMIN_PASSWORD "$ADMIN_PASS"
fi
WEB_HTTPS="$(var ruuvi-app WEB_HTTPS)"
if [ -z "$WEB_HTTPS" ]; then
  WEB_HTTPS=false
  confirm "Serve the dashboard over HTTPS with a self-signed certificate?" && WEB_HTTPS=true
  set_missing ruuvi-app WEB_HTTPS "$WEB_HTTPS"
fi
set_pair nats NATS_BACKEND_PASS ruuvi-app NATS_PASS
set_pair nats NATS_CLOUD_PASS cloud-import NATS_PASS
migrate_edgewit_token
set_pair edgewit OPENSEARCH_INITIAL_ADMIN_PASSWORD ruuvi-app EDGEWIT_PASSWORD
if [ -z "$(var cloud-import RUUVI_CLOUD_TOKEN)" ] &&
  confirm "Fill gaps from your Ruuvi Cloud history? You need your Ruuvi account's email."; then
  CLOUD_TOKEN="$(../scripts/ruuvi-login.sh)" || CLOUD_TOKEN=""
  if [ -n "$CLOUD_TOKEN" ]; then
    set_missing cloud-import RUUVI_CLOUD_TOKEN "$CLOUD_TOKEN"
  else
    echo "Not logged in; run the wizard again to try once more." >&2
  fi
fi
if [ "$CHANGED" -eq 0 ]; then
  say "All variables were already set; none changed"
fi

if [ "$WEB_HTTPS" = true ]; then
  DASHBOARD="https://<device address> (self-signed: the browser warns once)"
else
  DASHBOARD="http://<device address> (or :3000)"
fi
cat <<TEXT

Done. Once the device has downloaded the release:
  Dashboard:  $DASHBOARD
  Gateway:    MQTT to <device address>, port 1883, user "gateway",
              data format Raw (not Decoded: the app decodes the raw data),
              sending interval 0
TEXT
if [ -n "$GATEWAY_PASS" ]; then
  echo "  Gateway password: $GATEWAY_PASS"
else
  echo "  Gateway password: balena env list --fleet $FLEET --service nats"
fi
if [ -n "$ADMIN_PASS" ]; then
  echo "  Admin password (the gear button, for renaming sensors): $ADMIN_PASS"
else
  echo "  Admin password: balena env list --fleet $FLEET --service ruuvi-app"
fi
echo "  The device address is in the dashboard, or: balena device list --fleet $FLEET"
