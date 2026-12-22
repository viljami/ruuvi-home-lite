#!/usr/bin/env bash
# Logs in to Ruuvi Cloud with an emailed code and prints the access token.
# Used by install.sh and balena/setup.sh; questions go to the terminal, so
# stdout holds only the token.
# https://docs.ruuvi.com/communicate-with-ruuvi-cloud/cloud/user-api/register-user
set -euo pipefail

API="${RUUVI_CLOUD_URL:-https://network.ruuvi.com}"

die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}
# The string value of field $1 in the JSON on stdin (Ruuvi sends compact or
# spaced JSON; the values asked for hold no quotes).
field() { tr -d '\n' | sed -n "s/.*\"$1\" *: *\"\([^\"]*\)\".*/\1/p"; }

{ : </dev/tty; } 2>/dev/null || die "logging in to Ruuvi Cloud needs a terminal"

printf 'Email of your Ruuvi account: ' >/dev/tty
read -r email </dev/tty
[[ "$email" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]] || die "that is not an email address"

answer="$(printf '{"email":"%s"}' "$email" |
  curl -sS --max-time 30 -H 'Content-Type: application/json' --data-binary @- "$API/register")" ||
  die "could not reach Ruuvi Cloud"
[ "$(field result <<<"$answer")" = success ] ||
  die "Ruuvi Cloud did not send a code ($(field code <<<"$answer"))"

for _ in 1 2 3; do
  printf 'Code from the email Ruuvi sent you: ' >/dev/tty
  read -r code </dev/tty
  answer="$(curl -sS --max-time 30 -G --data-urlencode "token=$code" --data-urlencode "email=$email" "$API/verify")" ||
    die "could not reach Ruuvi Cloud"
  token="$(field accessToken <<<"$answer")"
  if [ -n "$token" ]; then
    printf '%s\n' "$token"
    exit 0
  fi
  printf 'That code did not work (%s).\n' "$(field code <<<"$answer")" >/dev/tty
done
die "not logged in"
