#!/usr/bin/env bash
# Makes the self-signed certificate for MQTT over TLS, valid for 10 years:
#
#   scripts/mqtt-cert.sh DIR ADDRESS [OTHER_NAME...]
#
# Writes DIR/server.crt, which also goes to the gateway, and the private key
# DIR/server.key, which stays here. ADDRESS is what the gateway has as its
# server: it refuses the certificate when the two differ. Used by install.sh
# and balena/setup.sh.
set -euo pipefail

DIR="${1:?usage: mqtt-cert.sh DIR ADDRESS [OTHER_NAME...]}"
ADDRESS="${2:?usage: mqtt-cert.sh DIR ADDRESS [OTHER_NAME...]}"
shift

# An IP address goes in twice. Standard TLS clients look for it as an IP
# entry; mbed TLS before 3.5, the library family of the gateway, knows only
# DNS entries and would refuse a certificate without one.
san=""
for name in "$@"; do
  [[ "$name" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] ||
    { echo "Not an IPv4 address or host name: $name" >&2; exit 1; }
  san+=",DNS:$name"
  [[ "$name" =~ ^[0-9]+(\.[0-9]+){3}$ ]] && san+=",IP:$name"
done

# A config file and not -addext, which older OpenSSL and LibreSSL lack.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cat >"$work/req.cnf" <<CNF
[req]
prompt = no
distinguished_name = name
x509_extensions = extensions
[name]
CN = $ADDRESS
[extensions]
basicConstraints = critical, CA:TRUE
subjectAltName = ${san#,}
CNF
umask 077
openssl req -x509 -nodes -newkey rsa:2048 -sha256 -days 3650 -config "$work/req.cnf" \
  -keyout "$work/server.key" -out "$work/server.crt" 2>"$work/log" ||
  { cat "$work/log" >&2; exit 1; }
mkdir -p "$DIR"
chmod 755 "$DIR"
mv "$work/server.key" "$DIR/server.key"
mv "$work/server.crt" "$DIR/server.crt"
chmod 644 "$DIR/server.crt"
