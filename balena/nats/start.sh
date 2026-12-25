#!/bin/sh
# Starts NATS on balena, where everything comes from service variables.
set -eu

# NATS refuses to start while a variable of its config is unset. A fleet from
# before NATS_CLOUD_PASS gets a random one, which lets nobody in, until
# balena/setup.sh sets it.
NATS_CLOUD_PASS="${NATS_CLOUD_PASS:-k$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')}"
export NATS_CLOUD_PASS

conf=nats.conf
if [ "${MQTT_TLS:-}" = true ]; then
  # setup.sh sets the certificate before MQTT_TLS.
  mkdir -p /etc/nats-tls
  (
    umask 077
    printf '%s' "$MQTT_TLS_CERT" | base64 -d >/etc/nats-tls/server.crt
    printf '%s' "$MQTT_TLS_KEY" | base64 -d >/etc/nats-tls/server.key
  )
  conf=nats-tls.conf
fi
exec nats-server -c "/etc/nats/$conf"
