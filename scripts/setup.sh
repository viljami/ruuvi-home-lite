#!/usr/bin/env sh
# Creates the secrets and settings for docker-compose.yml. Never overwrites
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

if [ ! -f .env ]; then
  umask 077
  cat > .env <<ENV
# NATS users: the Ruuvi Gateway publishes over MQTT, the backend ingests
# and keeps sensor names.
NATS_GATEWAY_PASS=$(random)
NATS_BACKEND_PASS=$(random)

# Disk JetStream may use in total. Keep it below the free space on the SSD;
# 20 RuuviTags need about 23 GB a year here (README, "Disk use").
JETSTREAM_MAX_FILE_STORE=200G
# Cap for the RUUVI stream in bytes (-1 = only the total above). When full,
# the oldest messages are dropped first.
JETSTREAM_MAX_BYTES=-1

# Retention: Edgewit months and JetStream days (both 3 years by default).
RETENTION_MONTHS=36
JETSTREAM_MAX_AGE_DAYS=1095

# Optional: password for renaming sensors in the web UI.
# ADMIN_PASSWORD=
ENV
  echo "Created .env (the gateway's MQTT password is NATS_GATEWAY_PASS)"
fi
