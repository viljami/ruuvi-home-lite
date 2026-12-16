# Integration tests

`pipeline.test.ts` runs the whole path against real services:
Ruuvi Gateway payload over MQTT (QoS 0, clean session, retained `gw_status`,
as the gateway sends) → NATS MQTT listener → JetStream stream `RUUVI` →
ingester → Edgewit → dashboard queries. It also checks the sensor-name bucket
and a rebuild of Edgewit by replaying the stream. It is skipped unless
`MQTT_URL` and `EDGEWIT_URL` are set. It deletes and recreates the `RUUVI`
stream, so never point it at a production NATS.

```sh
# NATS with the repository's config (store_dir rewritten for a local run)
sed 's#store_dir: /data#store_dir: /tmp/nats-data#' deploy/nats/nats.conf > /tmp/nats.conf
JETSTREAM_MAX_FILE_STORE=1G NATS_GATEWAY_PASS=gw-test NATS_BACKEND_PASS=backend-test \
  nats-server -c /tmp/nats.conf &

# Edgewit with auth
echo -n test-token > /tmp/edgewit-token
EDGEWIT_DATA_DIR=/tmp/edgewit EDGEWIT_AUTH__ENABLED=true \
  EDGEWIT_AUTH__TOKEN_FILE=/tmp/edgewit-token edgewit &

NATS_URL=nats://localhost:4222 NATS_USER=backend NATS_PASS=backend-test \
MQTT_URL=mqtt://localhost:1883 MQTT_USER=gateway MQTT_PASS=gw-test \
EDGEWIT_URL=http://localhost:9200 EDGEWIT_TOKEN=test-token \
  npm run test:integration --workspace=@ruuvi-home/backend
```
