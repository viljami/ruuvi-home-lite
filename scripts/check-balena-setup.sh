#!/usr/bin/env bash
# Runs balena/setup.sh against a fake balena CLI that keeps a fleet's
# services and variables in files, and fails the way CLI 26 does.
set -euo pipefail
cd "$(dirname "$0")/.."
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/bin"
export FAKE="$WORK"

cat >"$WORK/bin/balena" <<'FAKE_CLI'
#!/usr/bin/env bash
set -euo pipefail
# With --json, CLI 26 prints errors as JSON on stdout.
fail() {
  printf '{\n  "error": {\n    "message": "%s"\n  }\n}\n' "$1"
  exit 1
}
service=""
prev=""
for arg in "$@"; do
  [ "$prev" = --service ] && service="$arg"
  prev="$arg"
done
if [ -n "$service" ] && ! grep -qx -- "$service" "$FAKE/services"; then
  fail "Service \"$service\" not found for fleet \"me/home\""
fi
case "$1 ${2:-}" in
"version ") echo "balena-cli/26.3.5 linux-x64 node-v24.11.0" ;;
"whoami ") ;;
"fleet list") printf '[\n  {\n    "slug": "me/home",\n    "device_type": "raspberrypi5"\n  }\n]\n' ;;
"device list") printf '[\n  {\n    "uuid": "abc"\n  }\n]\n' ;;
"env list")
  [ ! -e "$FAKE/offline" ] || fail "fetch failed"
  awk -v s="$service" '
    BEGIN { printf "[" }
    s == "" || $1 == s || $1 == "*" {
      printf "%s\n  {\n    \"id\": %d,\n    \"name\": \"%s\",\n    \"value\": \"%s\",\n    \"fleet\": \"me/home\",\n    \"serviceName\": \"%s\"\n  }", (n++ ? "," : ""), NR, $2, $3, $1
    }
    END { print "\n]" }' "$FAKE/vars"
  ;;
"env set") echo "$service $3 $(printenv "$3")" >>"$FAKE/vars" ;;
"push me/home")
  touch "$FAKE/pushed"
  printf '%s\n' nats edgewit ruuvi-app cloud-import >"$FAKE/services"
  ;;
*) fail "unexpected: $*" ;;
esac
FAKE_CLI
chmod +x "$WORK/bin/balena"

# Runs the wizard with the answers in $1; sets OUT and CODE.
wizard() {
  rm -f "$WORK/pushed"
  CODE=0
  OUT="$(printf '%b' "$1" | PATH="$WORK/bin:$PATH" balena/setup.sh 2>&1)" || CODE=$?
}
check() {
  local what="$1"
  shift
  if "$@"; then
    echo "ok: $what"
  else
    printf 'FAILED: %s (exit code %s). Output:\n%s\n' "$what" "$CODE" "$OUT" >&2
    exit 1
  fi
}
says() { grep -qF -- "$1" <<<"$OUT"; }
has_var() { grep -q "^$1 $2 ." "$WORK/vars"; }

# A fleet from before the cloud importer: it has no cloud-import service.
printf '%s\n' nats edgewit ruuvi-app >"$WORK/services"
cat >"$WORK/vars" <<'VARS'
nats NATS_GATEWAY_PASS kgateway
nats NATS_BACKEND_PASS kbackend
ruuvi-app NATS_PASS kbackend
ruuvi-app ADMIN_PASSWORD kadmin123
ruuvi-app WEB_HTTPS false
edgewit OPENSEARCH_INITIAL_ADMIN_PASSWORD kedgewit
ruuvi-app EDGEWIT_PASSWORD kedgewit
VARS
wizard '1\ny\nn\nn\n'
check "older fleet: finishes" [ "$CODE" -eq 0 ]
check "older fleet: seen as an update" says "Update: me/home already runs"
check "older fleet: pushed" [ -e "$WORK/pushed" ]
check "older fleet: new service gets its password" has_var cloud-import NATS_PASS
check "older fleet: gateway password kept" [ "$(grep -c NATS_GATEWAY_PASS "$WORK/vars")" -eq 1 ]

# An empty fleet: no services until the first push.
: >"$WORK/services"
: >"$WORK/vars"
wizard '1\ny\n\n\nn\nn\nn\n'
check "empty fleet: finishes" [ "$CODE" -eq 0 ]
check "empty fleet: seen as a fresh install" says "Fresh install into me/home"
check "empty fleet: gateway password set" has_var nats NATS_GATEWAY_PASS

# The variables cannot be read: say why, and push nothing.
touch "$WORK/offline"
wizard '1\ny\n'
check "CLI error: stops" [ "$CODE" -ne 0 ]
check "CLI error: shows the reason" says "fetch failed"
check "CLI error: pushes nothing" [ ! -e "$WORK/pushed" ]
