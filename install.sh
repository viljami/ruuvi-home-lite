#!/usr/bin/env bash
# Ruuvi Home Lite installer for a Raspberry Pi 5 (or any 64-bit Linux).
#
#   curl -fsSL https://raw.githubusercontent.com/viljami/ruuvi-home-lite/main/install.sh | sudo bash
#
# It checks the machine, installs Docker if it is missing, writes the
# configuration with random passwords to /opt/ruuvi-home-lite, pulls the
# published images and starts NATS, Edgewit and the app. Running it again
# upgrades to the newest release and keeps all data and passwords.
#
# Run `sudo bash install.sh --help` for the options.
set -euo pipefail

REPO="viljami/ruuvi-home-lite"
APP_IMAGE="ghcr.io/viljami/ruuvi-home-lite"
# The files an install needs, as paths in the repository.
FILES="docker-compose.yml docker-compose.https.yml docker-compose.analysis.yml deploy/nats/nats.conf deploy/nats/nats-tls.conf scripts/setup.sh scripts/mqtt-cert.sh scripts/mqtt-check.sh scripts/ruuvi-login.sh install.sh"
HEALTH_TRIES=60 # 5 s apart
MIN_DISK_GB=240 # what a "256 GB" SSD shows after partitioning

DIR="/opt/ruuvi-home-lite"
VERSION=""
ACTION="install"
ASSUME_YES=0
PURGE=0
SOURCE=""
IMAGE=""
MQTT_ADDRESS=""

usage() {
  cat <<'USAGE'
Usage: sudo bash install.sh [options]

Install or upgrade (the default):
  --version REF   Release tag (v1.2.3) or branch (main). Default: the newest
                  release, or main when there is none.
  --dir DIR       Install directory. Default: /opt/ruuvi-home-lite
  --yes           Answer yes to every question (needed without a terminal)

Manage an install:
  --status        Show the containers and the app's health
  --reindex       Rebuild Edgewit by replaying the JetStream stream
  --mqtt-tls      Switch MQTT over TLS on, or make a certificate for another
                  address when it is on. The gateway then needs new settings,
                  which this prints.
  --mqtt-address ADDRESS
                  With --mqtt-tls: this machine's IPv4 address or host name, as
                  the gateway will have it. Default: asks
  --mqtt-tls-off  Go back to plain MQTT on port 1883
  --mqtt-check    Check the MQTT port, the login and the gateway's connection
  --cloud-login   Log in to Ruuvi Cloud and fill gaps from its history
  --cloud-logout  Stop that and forget the login. Imported readings are kept.
  --cloud-remove  Log out and also delete every reading imported from it
  --analysis      Let OpenSearch Dashboards on a PC or Mac read the readings:
                  makes a read-only user, prints its new password, and opens
                  Edgewit to this machine only (reach it over SSH)
  --analysis-off  Remove those users and close Edgewit again
  --mail          Name the mail server (SMTP) that alert mail goes out through.
                  Asks for it; the address to mail is set in the dashboard
  --mail-off      Forget the mail server: no alert mail
  --uninstall     Stop and remove the containers. Data and settings are kept.
  --purge         With --uninstall: also delete all data, settings and DIR

Development and CI:
  --source DIR    Take the files from this checkout instead of downloading
  --image IMAGE   Use this app image, already present locally (not pulled)

Piped from curl, pass options after `bash -s --`:
  curl -fsSL https://raw.githubusercontent.com/viljami/ruuvi-home-lite/main/install.sh | sudo bash -s -- --version v1.2.3
USAGE
}

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mWarning:\033[0m %s\n' "$*" >&2; }
die() {
  printf '\033[31mError:\033[0m %s\n' "$*" >&2
  exit 1
}

# Asks a yes/no question on the terminal, also when the script is piped.
confirm() {
  [ "$ASSUME_YES" = 1 ] && return 0
  if ! { : </dev/tty; } 2>/dev/null; then
    die "$1 Run again with --yes to answer yes without a terminal."
  fi
  local answer
  printf '%s [y/N] ' "$1" >/dev/tty
  read -r answer </dev/tty
  case "$answer" in y | Y | yes | YES) return 0 ;; *) return 1 ;; esac
}

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --version) VERSION="${2:?--version needs a value}"; shift ;;
      --dir) DIR="${2:?--dir needs a value}"; shift ;;
      --yes | -y) ASSUME_YES=1 ;;
      --status) ACTION="status" ;;
      --reindex) ACTION="reindex" ;;
      --mqtt-tls) ACTION="mqtt_tls" ;;
      --mqtt-address) MQTT_ADDRESS="${2:?--mqtt-address needs a value}"; shift ;;
      --mqtt-tls-off) ACTION="mqtt_tls_off" ;;
      --mqtt-check) ACTION="mqtt_check" ;;
      --cloud-login) ACTION="cloud_login" ;;
      --cloud-logout) ACTION="cloud_logout" ;;
      --cloud-remove) ACTION="cloud_remove" ;;
      --analysis) ACTION="analysis" ;;
      --analysis-off) ACTION="analysis_off" ;;
      --mail) ACTION="mail" ;;
      --mail-off) ACTION="mail_off" ;;
      --uninstall) ACTION="uninstall" ;;
      --purge) PURGE=1 ;;
      --source) SOURCE="${2:?--source needs a directory}"; shift ;;
      --image) IMAGE="${2:?--image needs a value}"; shift ;;
      -h | --help) usage; exit 0 ;;
      *) usage >&2; die "Unknown option: $1" ;;
    esac
    shift
  done
  if [ "$PURGE" = 1 ] && [ "$ACTION" != "uninstall" ]; then
    die "--purge goes with --uninstall."
  fi
  if [ -n "$MQTT_ADDRESS" ] && [ "$ACTION" != "mqtt_tls" ]; then
    die "--mqtt-address goes with --mqtt-tls."
  fi
}

compose() { (cd "$DIR" && docker compose "$@"); }

check_system() {
  [ "$(id -u)" = 0 ] || die "Run as root: curl ... | sudo bash"
  [ "$(uname -s)" = "Linux" ] || die "Linux is required."

  case "$(uname -m)" in
    aarch64 | arm64 | x86_64 | amd64) ;;
    *) die "A 64-bit system is required (found $(uname -m)). On a Raspberry Pi, install the 64-bit Raspberry Pi OS." ;;
  esac
  # A 32-bit userland on a 64-bit kernel still reports aarch64 above.
  if [ "$(getconf LONG_BIT 2>/dev/null || echo 64)" != 64 ]; then
    die "A 64-bit operating system is required. On a Raspberry Pi, install the 64-bit Raspberry Pi OS."
  fi

  local model=""
  if [ -r /proc/device-tree/model ]; then
    model="$(tr -d '\0' </proc/device-tree/model)"
  fi
  case "$model" in
    "Raspberry Pi 5"*) say "Found $model" ;;
    "Raspberry Pi"*) warn "Found $model. Ruuvi Home Lite is tested on a Raspberry Pi 5." ;;
    *) say "Found $(uname -m) Linux" ;;
  esac

  local mem_kb
  mem_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
  if [ "${mem_kb:-0}" -lt 1900000 ]; then
    warn "Less than 2 GB of RAM. Edgewit and NATS may run out of memory."
  fi

  command -v curl >/dev/null || die "curl is required: apt-get install -y curl"
}

ensure_docker() {
  if ! command -v docker >/dev/null; then
    confirm "Docker is not installed. Install it with Docker's official script (get.docker.com)?" ||
      die "Docker is required. See https://docs.docker.com/engine/install/"
    say "Installing Docker"
    local script
    script="$(mktemp)"
    curl -fsSL https://get.docker.com -o "$script"
    sh "$script"
    rm -f "$script"
  fi
  if command -v systemctl >/dev/null && [ -d /run/systemd/system ]; then
    systemctl enable --now docker >/dev/null 2>&1 || true
  fi
  docker info >/dev/null 2>&1 || die "Docker is installed but not running. Start it: systemctl start docker"
  docker compose version >/dev/null 2>&1 ||
    die "The Docker Compose plugin is missing. Install it: apt-get install -y docker-compose-plugin"
}

# All data lives in Docker volumes, so the disk under Docker's data
# directory is the one that fills up.
check_disk() {
  local root device size_kb avail_kb
  root="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)"
  [ -d "$root" ] || root="/"
  read -r device size_kb avail_kb < <(df -Pk "$root" | awk 'NR == 2 {print $1, $2, $4}')
  # Decimal GB, as disks are sold.
  local size_gb=$((size_kb * 1024 / 1000000000)) avail_gb=$((avail_kb * 1024 / 1000000000))
  say "Docker data in $root on $device: $avail_gb GB free of $size_gb GB"
  case "$device" in
    /dev/mmcblk*) warn "Docker's data is on the SD card. Three years of readings need an SSD; SD cards wear out." ;;
  esac
  if [ "$size_gb" -lt "$MIN_DISK_GB" ]; then
    warn "The disk is smaller than 256 GB. 20 RuuviTags need about 210 GB for 3 years (README, Disk use). Lower JETSTREAM_MAX_FILE_STORE in $DIR/.env to fit."
  fi
}

# Sets VERSION (a git ref) and TAG (the image tag published for it).
resolve_version() {
  if [ -z "$VERSION" ] && [ -z "$SOURCE" ]; then
    VERSION="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null |
      sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n 1 || true)"
    [ -n "$VERSION" ] || VERSION="main"
  fi
  VERSION="${VERSION:-main}"
  case "$VERSION" in
    v[0-9]*) TAG="${VERSION#v}" ;;
    *) TAG="$VERSION" ;;
  esac
}

# Writes the install files into DIR. Each file goes to a staging copy first,
# so a failed download leaves the installed one untouched.
fetch_files() {
  local file target
  mkdir -p "$DIR"
  for file in $FILES; do
    target="$DIR/$file"
    mkdir -p "$(dirname "$target")"
    if [ -n "$SOURCE" ]; then
      cp "$SOURCE/$file" "$target.new"
    else
      curl -fsSL "https://raw.githubusercontent.com/$REPO/$VERSION/$file" -o "$target.new" ||
        die "Could not download $file for version $VERSION."
    fi
    mv "$target.new" "$target"
  done
  chmod 755 "$DIR"/scripts/*.sh "$DIR/install.sh"
}

# Sets KEY=VALUE in DIR/.env, replacing an existing line for KEY.
set_env() {
  local key="$1" value="$2" env="$DIR/.env"
  if grep -q "^$key=" "$env"; then
    sed -i "s|^$key=.*|$key=$value|" "$env"
  else
    printf '%s=%s\n' "$key" "$value" >>"$env"
  fi
}

# The dashboard's admin password, for renaming sensors: asked once, typed
# or random for Enter (random without a terminal or with --yes). One that
# .env already has is kept.
admin_password() {
  grep -q '^ADMIN_PASSWORD=' "$DIR/.env" && return 0
  local pass=""
  if [ "$ASSUME_YES" != 1 ] && { : </dev/tty; } 2>/dev/null; then
    printf 'Admin password for renaming sensors (Enter for a random one): ' >/dev/tty
    read -r -s pass </dev/tty
    echo >/dev/tty
  fi
  if [ -z "$pass" ]; then
    pass="$(openssl rand -hex 8 2>/dev/null || od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
  fi
  [[ "$pass" =~ ^[A-Za-z0-9._~-]{8,}$ ]] ||
    die "use 8 or more letters, digits or . _ ~ - for the admin password"
  set_env ADMIN_PASSWORD "$pass"
}

# HTTPS for the dashboard: asked once (no without a terminal or with --yes)
# and kept in .env as WEB_HTTPS. With it the app makes a self-signed
# certificate on first start, serves https on port 443 and sends http on
# port 80 there.
web_https() {
  local answer=""
  if ! grep -q '^WEB_HTTPS=' "$DIR/.env"; then
    if [ "$ASSUME_YES" != 1 ] && { : </dev/tty; } 2>/dev/null; then
      printf 'Serve the dashboard over HTTPS with a self-signed certificate? [y/N] ' >/dev/tty
      read -r answer </dev/tty
    fi
    case "$answer" in
    y | Y | yes | YES) set_env WEB_HTTPS true ;;
    *) set_env WEB_HTTPS false ;;
    esac
  fi
  if ! grep -q '^WEB_HTTPS=true$' "$DIR/.env"; then
    # Switched off after it was on: back to plain http on port 80.
    if grep -q '^COMPOSE_FILE=.*https' "$DIR/.env"; then
      set_env WEB_PORT 80
      set_compose_files
    fi
    return 0
  fi
  set_env WEB_PORT 443
  set_compose_files
  grep -q '^WEB_HOSTNAME=' "$DIR/.env" ||
    set_env WEB_HOSTNAME "$(hostname),$(hostname).local,$(host_address)"
}

env_value() { sed -n "s/^$1=//p" "$DIR/.env" 2>/dev/null | tail -n 1; }

# COMPOSE_FILE in .env: docker-compose.yml and the files that what is
# switched on adds. No line at all when that is docker-compose.yml alone.
set_compose_files() {
  local files="docker-compose.yml"
  [ "$(env_value WEB_HTTPS)" = true ] && files="$files:docker-compose.https.yml"
  [ "$(env_value ANALYSIS)" = true ] && files="$files:docker-compose.analysis.yml"
  if [ "$files" = docker-compose.yml ]; then
    sed -i '/^COMPOSE_FILE=/d' "$DIR/.env"
  else
    set_env COMPOSE_FILE "$files"
  fi
}

mqtt_tls_enabled() { [ "$(env_value MQTT_TLS)" = true ]; }

# MQTT over TLS: asked once (no without a terminal or with --yes) and kept
# in .env as MQTT_TLS. --mqtt-tls and --mqtt-tls-off change it later.
mqtt_tls_question() {
  local answer=""
  [ -z "$(env_value MQTT_TLS)" ] || return 0
  if [ "$ASSUME_YES" != 1 ] && { : </dev/tty; } 2>/dev/null; then
    cat >/dev/tty <<'TEXT'
MQTT over TLS encrypts the gateway's password and readings on your network.
You upload a certificate to the gateway for it; on an existing install no
readings arrive until you have done that. You can switch it on later too.
TEXT
    printf 'Use MQTT over TLS? [y/N] ' >/dev/tty
    read -r answer </dev/tty
  fi
  case "$answer" in
  y | Y | yes | YES) mqtt_tls_on ;;
  *) set_env MQTT_TLS false ;;
  esac
}

# Makes the certificate and sets .env. A certificate that already is for the
# address stays: the gateway has a copy of it.
mqtt_tls_on() {
  local address="$MQTT_ADDRESS" default cert="$DIR/mqtt-tls/server.crt"
  if [ -z "$address" ]; then
    default="$(env_value MQTT_TLS_ADDRESS)"
    default="${default:-$(host_address)}"
    if [ "$ASSUME_YES" != 1 ] && { : </dev/tty; } 2>/dev/null; then
      printf "This machine's address, exactly as the gateway will have it [%s]: " "$default" >/dev/tty
      read -r address </dev/tty
    fi
    address="${address:-$default}"
  fi
  if [ "$address" != "$(env_value MQTT_TLS_ADDRESS)" ] ||
    [ ! -f "$DIR/mqtt-tls/server.key" ] ||
    ! openssl x509 -in "$cert" -noout -checkend 2592000 >/dev/null 2>&1; then
    command -v openssl >/dev/null || die "openssl is required: apt-get install -y openssl"
    say "Making a certificate for $address"
    bash "$DIR/scripts/mqtt-cert.sh" "$DIR/mqtt-tls" "$address" "$(hostname)" "$(hostname).local" ||
      die "Could not make the certificate. MQTT is unchanged."
    set_env MQTT_TLS_ADDRESS "$address"
  fi
  set_env MQTT_TLS true
  set_env MQTT_PORT 8883
}

configure() {
  # Creates .env and secrets/edgewit_token with random passwords, only when
  # they do not exist yet.
  sh "$DIR/scripts/setup.sh" >/dev/null
  admin_password
  web_https
  mqtt_tls_question
  set_env COMPOSE_PROJECT_NAME ruuvi-home-lite
  set_env RUUVI_IMAGE "${IMAGE:-$APP_IMAGE:$TAG}"
}

start() {
  if [ -n "$IMAGE" ]; then
    say "Pulling NATS and Edgewit (app image $IMAGE is local)"
    compose pull --quiet nats edgewit
  else
    say "Pulling images for $VERSION"
    compose pull --quiet
  fi
  say "Starting"
  compose up -d --remove-orphans
}

# The dashboard's host port: WEB_PORT in .env, 3000 for installs older than it.
web_port() {
  local port
  port="$(sed -n 's/^WEB_PORT=//p' "$DIR/.env" 2>/dev/null | tail -n 1)"
  echo "${port:-3000}"
}

health() {
  local port
  port="$(web_port)"
  curl -fsk "https://localhost:$port/api/health" 2>/dev/null || curl -fs "http://localhost:$port/api/health" 2>/dev/null
}

# The dashboard's address, without a port when it is the scheme's default.
dashboard_url() {
  local port
  port="$(web_port)"
  case "$port" in
  80) echo "http://$1" ;;
  443) echo "https://$1" ;;
  *) echo "http://$1:$port" ;;
  esac
}

wait_healthy() {
  say "Waiting for the app to report healthy"
  local tries=0
  while [ "$tries" -lt "$HEALTH_TRIES" ]; do
    if health >/dev/null; then
      return 0
    fi
    tries=$((tries + 1))
    sleep 5
  done
  compose ps >&2 || true
  compose logs --tail=30 >&2 || true
  die "The app did not become healthy. The logs are above; see also: cd $DIR && docker compose logs"
}

host_address() {
  local address
  address="$(hostname -I 2>/dev/null | awk '{print $1}')"
  echo "${address:-$(hostname)}"
}

# What to type into the gateway, for the MQTT in use.
gateway_settings() {
  local address password
  address="$(host_address)"
  password="$(env_value NATS_GATEWAY_PASS)"
  if mqtt_tls_enabled; then
    address="$(env_value MQTT_TLS_ADDRESS)"
    cat <<SETTINGS
Copy the certificate to the computer you set up the gateway from. Run there:

  scp ${SUDO_USER:-<user>}@$address:$DIR/mqtt-tls/server.crt ruuvi-mqtt.crt

Ruuvi Gateway settings (gateway web UI, Cloud options, MQTT):

  Transport      MQTT over SSL  (first: the address then starts with mqtts://)
  Server         $address  (exactly this, or the gateway refuses the certificate)
  Port           8883
  Username       gateway
  Password       $password
  Certificate    tick "Use custom SSL certificate for the server" and upload
                 ruuvi-mqtt.crt. Leave the client certificate off.
SETTINGS
  else
    cat <<SETTINGS
Ruuvi Gateway settings (gateway web UI, Cloud options, MQTT):

  Transport      MQTT over TCP
  Server         $address
  Port           1883
  Username       gateway
  Password       $password
SETTINGS
  fi
  cat <<SETTINGS
  Topic prefix   ruuvi/<gateway MAC> (the default)
  Data format    Raw (not Decoded: the app decodes the raw data itself)
  Interval       0 (send every advertisement)

Then confirm that the gateway is connected:

  sudo bash $DIR/install.sh --mqtt-check
SETTINGS
}

summary() {
  local address admin https_note
  address="$(host_address)"
  admin="$(sed -n 's/^ADMIN_PASSWORD=//p' "$DIR/.env" | tail -n 1)"
  admin="${admin:-off (set ADMIN_PASSWORD in $DIR/.env)}"
  https_note=""
  grep -q '^WEB_HTTPS=true$' "$DIR/.env" &&
    https_note="
              The certificate is self-signed: your browser warns once."
  cat <<SUMMARY

Ruuvi Home Lite $VERSION is running.

  Dashboard   $(dashboard_url "$address")$https_note
  Admin       $admin (the gear button; for renaming sensors)

$(gateway_settings)

Manage it:

  sudo bash $DIR/install.sh --status      containers and health
  sudo bash $DIR/install.sh               upgrade to the newest release
  sudo bash $DIR/install.sh --reindex     rebuild Edgewit from the stream
  sudo bash $DIR/install.sh --mqtt-tls    encrypt the gateway's MQTT (--mqtt-tls-off: undo)
  sudo bash $DIR/install.sh --cloud-login fill gaps from Ruuvi Cloud history
  cd $DIR && sudo docker compose logs -f  follow the logs

Settings are in $DIR/.env. Local changes to the compose file belong in
$DIR/docker-compose.override.yml, which an upgrade does not replace.
SUMMARY
}

# Edgewit 2's data volume. Edgewit 3 uses a new one, which the app fills
# from the stream; the old one is kept so that going back stays possible.
OLD_EDGEWIT_VOLUME=ruuvi-home-lite_edgewit_data

old_edgewit_note() {
  docker volume inspect "$OLD_EDGEWIT_VOLUME" >/dev/null 2>&1 || return 0
  cat <<NOTE
Edgewit 3 is rebuilding its data from the stream (--status shows the
progress). Edgewit 2's data is still in the volume $OLD_EDGEWIT_VOLUME;
once the dashboard shows your history, free the space with:

  sudo docker volume rm $OLD_EDGEWIT_VOLUME

NOTE
}

# After an update that keeps more of each reading, the app writes the stored
# readings again in the background. Says so, with how much there is to do.
backfill_note() {
  local status left
  status="$(health)" || return 0
  grep -q '"backfill":{"state":"running"' <<<"$status" || return 0
  left="$(sed -n 's/.*"backfill":{"state":"running","done":\([0-9]*\),"target":\([0-9]*\).*/\1 \2/p' <<<"$status")"
  cat <<NOTE
This version keeps more of each reading, so the stored readings are being
updated in the background${left:+ (message ${left% *} of ${left#* })}. With years of history this
can take hours. Nothing is deleted and the dashboard, the gateway and a
Ruuvi Cloud import keep working meanwhile; the new values appear in older
history when it is done. --status shows the progress.

NOTE
}

require_install() {
  [ -f "$DIR/docker-compose.yml" ] || die "No install in $DIR."
}

do_install() {
  check_system
  ensure_docker
  resolve_version
  say "Installing Ruuvi Home Lite $VERSION into $DIR"
  check_disk
  fetch_files
  configure
  start
  wait_healthy
  summary
  old_edgewit_note
  backfill_note
}

do_status() {
  require_install
  compose ps
  health || echo "The app does not answer on port $(web_port)."
  echo
  backfill_note
  if cloud_enabled; then
    echo "Ruuvi Cloud import, the newest messages:"
    compose logs --no-log-prefix --tail=3 cloud-import
  fi
}

do_mqtt_tls() {
  require_install
  [ -f "$DIR/deploy/nats/nats-tls.conf" ] || die "Upgrade first: sudo bash $DIR/install.sh"
  mqtt_tls_on
  # Also when only the certificate changed, which Compose does not see.
  compose up -d --force-recreate --no-deps nats
  wait_healthy
  say "MQTT over TLS is on. Set up the gateway now: until then no readings arrive."
  echo
  gateway_settings
}

# Keeps the certificate, so switching on again needs no new upload.
do_mqtt_tls_off() {
  require_install
  set_env MQTT_TLS false
  set_env MQTT_PORT 1883
  compose up -d --no-deps nats
  wait_healthy
  say "MQTT is plain again. Change the gateway back:"
  echo
  gateway_settings
}

# Follows the gateway's way in, so the first FAIL is the thing to fix.
do_mqtt_check() {
  require_install
  local connection problem
  if mqtt_tls_enabled; then
    say "MQTT over TLS on port 8883"
    MQTT_PASSWORD="$(env_value NATS_GATEWAY_PASS)" bash "$DIR/scripts/mqtt-check.sh" \
      "$(env_value MQTT_TLS_ADDRESS)" "$DIR/mqtt-tls/server.crt" localhost || exit 1
  else
    say "Plain MQTT on port 1883"
  fi
  # NATS's own list of connections. Its objects are pretty-printed, one field
  # a line; the gateway is the only MQTT client.
  connection="$(compose exec -T nats wget -qO- 'http://127.0.0.1:8222/connz?auth=1' |
    awk '/^ *"ip":/ { gsub(/[",]/, ""); ip = $2 }
      /^ *"mqtt_client":/ { gsub(/[",]/, ""); print $2 " from " ip }')" || connection=""
  if [ -n "$connection" ]; then
    echo "  ok    the gateway is connected: $connection"
    echo "  New readings: the dashboard's cards show how old each one is."
    return 0
  fi
  echo "  FAIL  no gateway is connected"
  problem="$(compose logs --no-log-prefix --since 15m nats 2>&1 | grep -iE 'TLS handshake error|authentication error' | tail -n 3)" || true
  if [ -n "$problem" ]; then
    echo "  These tried in the last 15 minutes and failed:"
    printf '%s\n' "$problem"
    echo "  A TLS handshake error is the certificate: upload it to the gateway again and"
    echo "  compare the gateway's server setting with the one above, letter by letter."
  else
    echo "  Nothing has tried in the last 15 minutes: check the gateway's server and port."
  fi
  exit 1
}

cloud_enabled() { grep -q '^COMPOSE_PROFILES=cloud$' "$DIR/.env"; }

# The token goes to a file that only the importer's container gets.
do_cloud_login() {
  require_install
  [ -f "$DIR/scripts/ruuvi-login.sh" ] || die "Upgrade first: sudo bash $DIR/install.sh"
  local token
  token="$(bash "$DIR/scripts/ruuvi-login.sh")" || exit 1
  sh "$DIR/scripts/setup.sh" >/dev/null
  printf '%s\n' "$token" >"$DIR/secrets/ruuvi_cloud_token"
  set_env COMPOSE_PROFILES cloud
  compose up -d
  compose up -d --force-recreate --no-deps cloud-import # reads the new login
  say "Filling gaps from Ruuvi Cloud, newest first. --status shows the progress."
}

do_cloud_logout() {
  require_install
  compose --profile cloud rm --stop --force cloud-import
  : >"$DIR/secrets/ruuvi_cloud_token"
  sed -i '/^COMPOSE_PROFILES=cloud$/d' "$DIR/.env"
  say "Logged out of Ruuvi Cloud. The readings it filled in are kept."
}

do_reindex() {
  require_install
  confirm "Delete Edgewit's indices and replay the whole stream?" || exit 0
  reindex
}

reindex() {
  compose stop ruuvi-app
  compose run --rm --no-deps ruuvi-app node cli/reindex.js
  compose start ruuvi-app
  say "The app is replaying the stream; --status shows the progress."
}

# Gateway readings stay; Edgewit is rebuilt without the imported ones.
do_cloud_remove() {
  require_install
  confirm "Delete every reading imported from Ruuvi Cloud and rebuild Edgewit?" || exit 0
  do_cloud_logout
  compose run --rm --no-deps ruuvi-app node cli/cloud-purge.js
  docker volume rm ruuvi-home-lite_cloud_state >/dev/null 2>&1 || true
  reindex
}

# Alert mail (README, "Alerts"). The app sends through the owner's own mail
# server; its password goes to a file that only the app's container gets.
ask() {
  local answer=""
  printf '%s' "$1" >/dev/tty
  read -r answer </dev/tty
  printf '%s' "${answer:-${2:-}}"
}

MAIL_KEYS="SMTP_HOST SMTP_PORT SMTP_USER MAIL_FROM DASHBOARD_URL"

do_mail() {
  require_install
  grep -q smtp_password "$DIR/docker-compose.yml" || die "Upgrade first: sudo bash $DIR/install.sh"
  { : </dev/tty; } 2>/dev/null || die "--mail asks for the mail server: run it in a terminal"
  local host port user pass from url plain='^[^[:space:]|&\\]+$'
  url="http://$(host_address)"
  [ "$(env_value WEB_HTTPS)" = true ] && url="https://$(host_address)"
  host="$(ask 'Mail server (SMTP), for example smtp.gmail.com: ')"
  [[ "$host" =~ ^[A-Za-z0-9.-]+$ ]] || die "That is not a server name"
  port="$(ask 'Port (Enter for 587): ' 587)"
  [[ "$port" =~ ^[0-9]{1,5}$ ]] || die "The port is a number"
  user="$(ask 'User name, usually your email address: ')"
  [[ "$user" =~ $plain ]] || die "The user name cannot hold spaces, | & or \\"
  printf 'Password (an app password, where the provider has them): ' >/dev/tty
  read -r -s pass </dev/tty
  echo >/dev/tty
  [ -n "$pass" ] || die "The password is empty"
  from="$(ask "Sender address (Enter for $user): " "$user")"
  [[ "$from" =~ $plain ]] || die "The sender is one address"
  url="$(ask "The dashboard's address, for links in the mail (Enter for $url): " "$url")"
  [[ "$url" =~ ^https?://[^[:space:]\|\&\\]+$ ]] || die "The address starts with http:// or https://"
  sh "$DIR/scripts/setup.sh" >/dev/null
  printf '%s\n' "$pass" >"$DIR/secrets/smtp_password"
  set_env SMTP_HOST "$host"
  set_env SMTP_PORT "$port"
  set_env SMTP_USER "$user"
  set_env MAIL_FROM "$from"
  set_env DASHBOARD_URL "$url"
  compose up -d
  say "Mail goes out through $host. Now open the dashboard, sign in behind the gear and set the address for alerts: it gets a test mail at once."
}

do_mail_off() {
  require_install
  local key
  for key in $MAIL_KEYS; do sed -i "/^$key=/d" "$DIR/.env"; done
  [ -d "$DIR/secrets" ] && : >"$DIR/secrets/smtp_password"
  compose up -d
  say "The mail server is forgotten: no alert mail."
}

# OpenSearch Dashboards on a PC or Mac (analysis/README.md). Edgewit gets
# a port on this machine's loopback only, for an SSH tunnel, and users that
# can read the readings and nothing else. Run again for new passwords.
do_analysis() {
  require_install
  [ -f "$DIR/docker-compose.analysis.yml" ] || die "Upgrade first: sudo bash $DIR/install.sh"
  set_env ANALYSIS true
  set_compose_files
  compose up -d
  say "Edgewit now answers on 127.0.0.1:9200 of this machine only."
  # Edgewit restarts for its new port: wait until it answers.
  local users="" try
  for try in $(seq 30); do
    users="$(compose exec -T ruuvi-app node cli/analysis-users.js 2>/dev/null)" && break
    [ "$try" = 30 ] && die "Could not create the users. Is the app running? See --status."
    sleep 2
  done
  printf '%s\n' "$users"
  cat <<NOTE

Keep these passwords: they are not stored here. On the PC or Mac:
  1. ssh -N -L 9200:127.0.0.1:9200 <you>@$(host_address)
  2. Follow https://github.com/$REPO/tree/main/analysis#readme
NOTE
}

do_analysis_off() {
  require_install
  compose exec -T ruuvi-app node cli/analysis-users.js remove ||
    die "Could not remove the users. Is the app running? See --status."
  set_env ANALYSIS false
  set_compose_files
  compose up -d
  say "Edgewit is closed again. Saved dashboards are kept in Edgewit."
}

do_uninstall() {
  require_install
  if [ "$PURGE" = 1 ]; then
    confirm "Delete ALL readings, sensor names, passwords and $DIR? This cannot be undone." || exit 0
    compose --profile cloud down --volumes --remove-orphans
    docker volume rm "$OLD_EDGEWIT_VOLUME" >/dev/null 2>&1 || true
    rm -rf "$DIR"
    say "Removed Ruuvi Home Lite and all of its data."
  else
    compose --profile cloud down --remove-orphans
    say "Stopped and removed the containers. Data volumes and $DIR are kept; run install.sh again to start."
  fi
}

main() {
  parse_args "$@"
  case "$ACTION" in
    install) do_install ;;
    status) do_status ;;
    reindex) do_reindex ;;
    mqtt_tls) do_mqtt_tls ;;
    mqtt_tls_off) do_mqtt_tls_off ;;
    mqtt_check) do_mqtt_check ;;
    cloud_login) do_cloud_login ;;
    cloud_logout) do_cloud_logout ;;
    cloud_remove) do_cloud_remove ;;
    analysis) do_analysis ;;
    analysis_off) do_analysis_off ;;
    mail) do_mail ;;
    mail_off) do_mail_off ;;
    uninstall) do_uninstall ;;
  esac
}

# Everything runs from here, so a download cut short runs nothing.
main "$@"
