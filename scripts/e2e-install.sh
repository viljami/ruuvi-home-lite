#!/usr/bin/env bash
# End-to-end test of install.sh on a clean machine (CI runs it on arm64 and
# amd64). Installs from this checkout with a locally built app image, sends
# one Ruuvi Gateway message over MQTT, checks it is stored, then checks that
# a second run keeps the passwords, that --analysis makes a read-only user,
# that MQTT over TLS switches on and off, and that --uninstall --purge
# removes everything.
#
#   docker build -t ruuvi-home-lite:ci .
#   sudo scripts/e2e-install.sh ruuvi-home-lite:ci
#
# It uses ports 1883, 8883, 9200 and 80 and the Docker project ruuvi-home-lite, so
# never run it on a machine with a real install.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE="${1:?usage: e2e-install.sh APP_IMAGE}"
DIR="$(mktemp -d)/ruuvi-home-lite"
# The Edgewit an existing install updates from; set it when the pin moves.
OLD_EDGEWIT_IMAGE=ghcr.io/viljami/edgewit:19.7.0
GATEWAY="A1:B2:C3:D4:E5:F6"
TAG="C1:2B:3C:4D:5E:6F"
BLE="0201061BFF990405124148FBBE780064FFC003DCA93621128FEF2E0A68DC30"

install() { bash install.sh --yes --source "$PWD" --image "$IMAGE" --dir "$DIR"; }
fingerprint() { sha256sum "$DIR/.env" "$DIR/secrets/edgewit_token"; }
stored() { curl -fs "http://localhost:$(sed -n 's/^WEB_PORT=//p' "$DIR/.env")/api/health" | sed -n 's/.*"stored":\([0-9]*\).*/\1/p'; }
fail() {
  echo "FAIL: $*" >&2
  (cd "$DIR" && docker compose logs --tail=50) >&2 || true
  exit 1
}

echo "--- First install, with the Edgewit of the previous release"
EDGEWIT_IMAGE="$OLD_EDGEWIT_IMAGE" install
before="$(fingerprint)"
grep -qE '^ADMIN_PASSWORD=[0-9a-f]{16}$' "$DIR/.env" || fail "no random admin password in .env"

echo "--- A gateway message over MQTT is stored"
password="$(sed -n 's/^NATS_GATEWAY_PASS=//p' "$DIR/.env")"
now="$(date +%s)"
message="{\"gw_mac\":\"$GATEWAY\",\"rssi\":-73,\"aoa\":[],\"gwts\":$now,\"ts\":$now,\"data\":\"$BLE\",\"coords\":\"\"}"
docker run --rm --network host eclipse-mosquitto:2 mosquitto_pub \
  -h localhost -p 1883 -u gateway -P "$password" -i "$GATEWAY" \
  -t "ruuvi/$GATEWAY/$TAG" -m "$message"
for _ in $(seq 30); do
  [ "$(stored)" = 1 ] && break
  sleep 2
done
[ "$(stored)" = 1 ] || fail "the reading was not stored"

echo "--- A second run updates Edgewit, keeps the reading and changes no password"
install
[ "$(docker inspect -f '{{.Config.Image}}' ruuvi-edgewit)" != "$OLD_EDGEWIT_IMAGE" ] || fail "Edgewit was not updated"
for _ in $(seq 30); do
  [ "$(stored)" = 1 ] && break
  sleep 2
done
[ "$(stored)" = 1 ] || fail "the reading is gone after the Edgewit update"
[ "$(fingerprint)" = "$before" ] || fail "a second run changed .env or the Edgewit password"
[ "$(stat -c %a "$DIR/secrets")" = 700 ] || fail "secrets/ is not 700"
[ "$(stat -c %a "$DIR/.env")" = 600 ] || fail ".env is not 600"

echo "--- --status"
grep -q '"healthy":true' <<<"$(bash "$DIR/install.sh" --dir "$DIR" --status)" || fail "--status is not healthy"

echo "--- --mqtt-tls: the gateway's TLS settings work, plain MQTT and a missing certificate do not"
bash "$DIR/install.sh" --dir "$DIR" --mqtt-tls --yes
address="$(sed -n 's/^MQTT_TLS_ADDRESS=//p' "$DIR/.env")"
[ "$(stat -c %a "$DIR/mqtt-tls/server.key")" = 600 ] || fail "server.key is not 600"
publish() {
  docker run --rm -i --network host -v "$DIR/mqtt-tls/server.crt:/server.crt:ro" eclipse-mosquitto:2 mosquitto_pub \
    -h "$address" -u gateway -P "$password" -i "$GATEWAY" -t "ruuvi/$GATEWAY/$TAG" "$@"
}
publish -p 1883 -m "$message" 2>/dev/null && fail "plain MQTT still works"
publish -p 8883 --tls-use-os-certs -m "$message" 2>/dev/null && fail "TLS works without the certificate"
later=$((now + 1))
{
  echo "{\"gw_mac\":\"$GATEWAY\",\"rssi\":-73,\"aoa\":[],\"gwts\":$later,\"ts\":$later,\"data\":\"$BLE\",\"coords\":\"\"}"
  sleep 30 # stay connected for --mqtt-check
} | publish -p 8883 --cafile /server.crt -l &
for _ in $(seq 10); do
  check="$(bash "$DIR/install.sh" --dir "$DIR" --mqtt-check 2>&1)" && break
  sleep 2
done
grep -q "ok    the gateway is connected: $GATEWAY" <<<"$check" || fail "--mqtt-check: $check"
wait
for _ in $(seq 30); do
  [ "$(stored)" = 2 ] && break
  sleep 2
done
[ "$(stored)" = 2 ] || fail "the reading sent over TLS was not stored"
certificate="$(sha256sum "$DIR/mqtt-tls/server.crt")"
install
[ "$(sha256sum "$DIR/mqtt-tls/server.crt")" = "$certificate" ] || fail "an upgrade changed the certificate"
[ "$(sed -n 's/^MQTT_TLS=//p' "$DIR/.env")" = true ] || fail "an upgrade switched MQTT over TLS off"
bash "$DIR/install.sh" --dir "$DIR" --mqtt-tls-off
docker run --rm --network host eclipse-mosquitto:2 mosquitto_pub -h localhost -p 1883 \
  -u gateway -P "$password" -i "$GATEWAY" -t "ruuvi/$GATEWAY/$TAG" -m "$message" || fail "plain MQTT does not work after --mqtt-tls-off"

echo "--- The Ruuvi Cloud importer starts, and --cloud-remove leaves gateway readings"
# Without a login: CI must not call Ruuvi Cloud.
echo "COMPOSE_PROFILES=cloud" >>"$DIR/.env"
(cd "$DIR" && docker compose up -d)
for _ in $(seq 15); do
  grep -q "Not logged in" <<<"$(docker logs ruuvi-cloud-import 2>&1)" && break
  sleep 2
done
grep -q "Not logged in" <<<"$(docker logs ruuvi-cloud-import 2>&1)" || fail "the importer did not start"
[ -z "$(docker exec ruuvi-home printenv NATS_CLOUD_PASS)" ] || fail "the app has the importer's password"
purge="$(bash "$DIR/install.sh" --dir "$DIR" --cloud-remove --yes 2>&1)" || fail "--cloud-remove: $purge"
grep -q "Deleted 0 imported readings" <<<"$purge" || fail "--cloud-remove: $purge"
for _ in $(seq 60); do
  [ "$(stored)" = 2 ] && break
  sleep 2
done
[ "$(stored)" = 2 ] || fail "the gateway readings did not come back after --cloud-remove"

echo "--- --analysis makes a user that reads the readings and changes nothing"
edgewit() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
[ "$(edgewit http://127.0.0.1:9200)" = 000 ] || fail "Edgewit has a port before --analysis"
analysis="$(bash "$DIR/install.sh" --dir "$DIR" --analysis)" || fail "--analysis: $analysis"
viewer="$(sed -n 's/^Password: *//p' <<<"$analysis")"
[ -n "$viewer" ] || fail "--analysis printed no password"
grep -q '^DASHBOARDS_SERVER_PASSWORD=' <<<"$analysis" || fail "--analysis printed no server password"
for _ in $(seq 30); do
  [ "$(edgewit -u "analyst:$viewer" http://127.0.0.1:9200/ruuvi-readings/_count)" = 200 ] && break
  sleep 2
done
[ "$(edgewit -u "analyst:$viewer" http://127.0.0.1:9200/ruuvi-readings/_count)" = 200 ] || fail "analyst cannot read the readings"
grep -Eq '"count":[1-9]' <<<"$(curl -s -u "analyst:$viewer" http://127.0.0.1:9200/ruuvi-readings/_count)" || fail "the reading is gone after --analysis"
[ "$(edgewit -u "analyst:$viewer" -X DELETE http://127.0.0.1:9200/ruuvi-readings)" = 403 ] || fail "analyst may delete the readings"
[ "$(edgewit -u "analyst:$viewer" -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:9200/ruuvi-readings/_doc)" = 403 ] || fail "analyst may write readings"
grep -q '^9200/tcp -> 127.0.0.1:9200$' <<<"$(docker port ruuvi-edgewit)" || fail "Edgewit's port is not on loopback only"
bash "$DIR/install.sh" --dir "$DIR" --analysis-off
[ "$(edgewit http://127.0.0.1:9200)" = 000 ] || fail "Edgewit still has a port after --analysis-off"
for _ in $(seq 30); do
  grep -q '"healthy":true' <<<"$(bash "$DIR/install.sh" --dir "$DIR" --status)" && break
  sleep 2
done
grep -q '"healthy":true' <<<"$(bash "$DIR/install.sh" --dir "$DIR" --status)" || fail "not healthy after --analysis-off"

echo "--- --uninstall --purge removes everything"
bash "$DIR/install.sh" --dir "$DIR" --uninstall --purge --yes
[ ! -e "$DIR" ] || fail "$DIR still exists"
if grep -q '^ruuvi-home-lite_' <<<"$(docker volume ls --format '{{.Name}}')"; then
  fail "data volumes are left"
fi

echo "PASS"
