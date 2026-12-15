#!/usr/bin/env sh
# Creates the secrets for docker-compose.edgewit.yml. Never overwrites
# existing ones. Both outputs are git-ignored.
set -eu
cd "$(dirname "$0")/.."

random() { openssl rand -hex 24; }

mkdir -p secrets
chmod 700 secrets
if [ ! -f secrets/edgewit_token ]; then
  random > secrets/edgewit_token
  chmod 600 secrets/edgewit_token
  echo "Created secrets/edgewit_token"
fi

if [ ! -f .env.edgewit ]; then
  umask 077
  cat > .env.edgewit <<ENV
# NATS users: the gateway publishes over MQTT, the backend ingests.
NATS_GATEWAY_PASS=$(random)
NATS_INGEST_PASS=$(random)
# Disk JetStream may use in total; the RUUVI stream drops its oldest messages first.
JETSTREAM_MAX_FILE_STORE=50G

# Retention: Edgewit months and JetStream days (both 3 years by default).
RETENTION_MONTHS=36
JETSTREAM_MAX_AGE_DAYS=1095
# Store at most one reading per tag per this many seconds (0 = every advert).
SAMPLE_SECONDS=10

# Optional: password for renaming sensors in the web UI.
# ADMIN_PASSWORD=
ENV
  echo "Created .env.edgewit (the gateway password is NATS_GATEWAY_PASS)"
fi
