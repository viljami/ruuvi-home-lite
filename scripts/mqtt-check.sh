#!/usr/bin/env bash
# Checks MQTT over TLS the way the gateway uses it, one step at a time:
#
#   MQTT_PASSWORD=... scripts/mqtt-check.sh ADDRESS CERTIFICATE [CONNECT_TO]
#
# ADDRESS is the gateway's server setting and CERTIFICATE the file uploaded
# to it. CONNECT_TO is where to connect instead of ADDRESS (install.sh uses
# localhost). Without MQTT_PASSWORD the login is skipped. Exits 1 at the
# first step that fails.
set -euo pipefail

ADDRESS="${1:?usage: mqtt-check.sh ADDRESS CERTIFICATE [CONNECT_TO]}"
CERT="${2:?usage: mqtt-check.sh ADDRESS CERTIFICATE [CONNECT_TO]}"
TARGET="${3:-$ADDRESS}:8883"

ok() { printf '  ok    %s\n' "$*"; }
fail() {
  printf '  FAIL  %s\n' "$*"
  exit 1
}
# macOS has no timeout command.
limited() { if command -v timeout >/dev/null; then timeout 15 "$@"; else "$@"; fi; }
byte() { printf '%b' "\\x$(printf '%02x' "$1")"; }
# A string as MQTT sends it: two bytes of length, then the text.
text() {
  byte $((${#1} / 256))
  byte $((${#1} % 256))
  printf '%s' "$1"
}

[ -r "$CERT" ] || fail "cannot read the certificate $CERT"
openssl x509 -in "$CERT" -noout -checkend 0 >/dev/null || fail "the certificate has expired"
# DNS entries: the ones every gateway firmware understands.
names="$(openssl x509 -in "$CERT" -noout -text | tr ',' '\n' | sed -n 's/^ *DNS:\([^ ]*\) *$/\1/p')"
grep -qixF -- "$ADDRESS" <<<"$names" ||
  fail "the certificate is for $(tr '\n' ' ' <<<"$names")and not for $ADDRESS"
ok "the certificate is valid for $ADDRESS"

answer="$(limited openssl s_client -connect "$TARGET" -CAfile "$CERT" -verify_return_error </dev/null 2>&1)" || true
# "Verify return code: 0" also ends a connection that never got a certificate.
grep -q 'BEGIN CERTIFICATE' <<<"$answer" || fail "no TLS answer from $TARGET"
grep -q 'Verify return code: 0 ' <<<"$answer" || fail "$TARGET uses another certificate than $CERT"
ok "$TARGET answers with that certificate"

[ -n "${MQTT_PASSWORD:-}" ] || exit 0
# An MQTT 3.1.1 CONNECT as user gateway: clean session, 1 s keep-alive, so
# the server hangs up soon after its answer. 0 as the answer's last byte is
# a login. The client id must not be the gateway's: that would disconnect it.
client="ruuvi-check-$$"
length=$((10 + 2 + ${#client} + 2 + 7 + 2 + ${#MQTT_PASSWORD}))
connack="$({
  byte 16
  while [ "$length" -ge 128 ]; do
    byte $((length % 128 + 128))
    length=$((length / 128))
  done
  byte "$length"
  text MQTT
  printf '\x04\xc2\x00\x01'
  text "$client"
  text gateway
  text "$MQTT_PASSWORD"
  sleep 3
} | limited openssl s_client -connect "$TARGET" -CAfile "$CERT" -verify_return_error -quiet 2>/dev/null |
  od -An -tx1 | tr -d ' \n')" || true
[ "$connack" = 20020000 ] || fail "the login as gateway was refused: the password is not the one NATS has"
ok "the user gateway can log in"
