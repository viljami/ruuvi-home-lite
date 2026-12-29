#!/usr/bin/env sh
# Creates the secrets and settings for docker-compose.yml. Never overwrites
# existing ones. Both outputs are git-ignored.
set -eu
cd "$(dirname "$0")/.."

# "k" and 48 hex characters; od is the fallback where openssl is not
# installed. NATS parses an environment variable in its config as a value, so
# a password starting with a digit would be read as a number and NATS would
# not start; the letter keeps it a string.
random() { printf 'k%s' "$(openssl rand -hex 24 2>/dev/null || od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"; }

mkdir -p secrets
chmod 700 secrets
if [ ! -f secrets/edgewit_token ]; then
  random > secrets/edgewit_token
  echo "Created secrets/edgewit_token"
fi
# Edgewit and the app read the token as their own non-root users, so the
# file is world-readable; the 700 directory keeps other host users out.
chmod 644 secrets/edgewit_token

# The Ruuvi Cloud login (scripts/ruuvi-login.sh); empty is not logged in.
# Compose wants the file to exist.
[ -f secrets/ruuvi_cloud_token ] || : > secrets/ruuvi_cloud_token
chmod 644 secrets/ruuvi_cloud_token

# The mail server's password for alert mail (install.sh --mail); empty until
# then. Compose wants the file to exist.
[ -f secrets/smtp_password ] || : > secrets/smtp_password
chmod 644 secrets/smtp_password

if [ ! -f .env ]; then
  umask 077
  cat > .env <<ENV
# NATS users: the Ruuvi Gateway publishes over MQTT, the backend ingests
# and keeps sensor names, and the importer adds Ruuvi Cloud history.
NATS_GATEWAY_PASS=$(random)
NATS_BACKEND_PASS=$(random)
NATS_CLOUD_PASS=$(random)

# Disk JetStream may use in total. Keep it below the free space on the SSD;
# 20 RuuviTags need about 23 GB a year here (README, "Disk use").
JETSTREAM_MAX_FILE_STORE=200G
# Cap for the RUUVI stream in bytes (-1 = only the total above). When full,
# the oldest messages are dropped first.
JETSTREAM_MAX_BYTES=-1

# Retention in days: Edgewit and JetStream (both 3 years by default).
RETENTION_DAYS=1095
JETSTREAM_MAX_AGE_DAYS=1095

# The dashboard's port on this host: 80 for http://<host>, or any free port.
# The installer's HTTPS question sets WEB_HTTPS, WEB_PORT=443 and
# COMPOSE_FILE (README, "HTTPS").
WEB_PORT=80

# Password for renaming sensors in the web UI (the gear button). The
# installer asks for it once; an empty value turns the admin login off.
# ADMIN_PASSWORD=
ENV
  echo "Created .env (the gateway's MQTT password is NATS_GATEWAY_PASS)"
fi

# An .env from before the Ruuvi Cloud importer lacks its NATS password.
if ! grep -q '^NATS_CLOUD_PASS=' .env; then
  printf '\n# NATS user of the Ruuvi Cloud importer\nNATS_CLOUD_PASS=%s\n' "$(random)" >> .env
fi
