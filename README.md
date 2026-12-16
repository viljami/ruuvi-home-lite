# Ruuvi Home Lite

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/Node.js-22+-green.svg)](https://nodejs.org/)

A self-hosted dashboard for RuuviTag sensors behind a Ruuvi Gateway. Every
gateway message is kept for 3 years in a [NATS](https://nats.io) JetStream
stream, the source of truth. The backend indexes every reading into
[Edgewit](https://github.com/viljami/edgewit), an OpenSearch-compatible search
engine, and the dashboard draws from Edgewit queries plus a live WebSocket
stream. It is built for a Raspberry Pi 5 with an SSD.

![Ruuvi Home Lite Dashboard](docs/assets/images/screenshot-dark.png)

**Local network only.** Never expose it to the internet. See
[`SECURITY.md`](SECURITY.md).

## How it works

```
Ruuvi Gateway --MQTT--> NATS (MQTT listener, port 1883)
                         |  stream RUUVI: every message, 3 years
                         |  bucket ruuvi_sensor_names: sensor names
                         v
                      backend --_bulk--> Edgewit (monthly indices, 3 years)
                         |
                         v
                      dashboard (port 3000): Edgewit queries + live WebSocket
```

- **The stream is the source of truth.** NATS turns MQTT topic
  `ruuvi/<gateway>/<tag>` into subject `ruuvi.<gateway>.<tag>`, and the
  `RUUVI` stream stores every message on disk with S2 compression.
- **Edgewit is a search index, not storage.** It holds only what can be
  rebuilt from the stream, so it is never backed up or snapshotted. To fix it
  or move to an Edgewit with breaking changes, delete its indices and replay
  the stream (`make reindex`).
- **Every reading is stored.** There is no sampling. The dashboard asks Edgewit
  for aggregates (average, minimum, maximum) at a bucket size that fits the
  time range on screen (see [Dashboard views](#dashboard-views)).
- **Nothing acknowledged is lost.** The backend acks a stream message only
  after Edgewit has stored its reading. Each reading has a deterministic id
  (`<tag>-<timestamp>-<measurementSequence>`), so a redelivery or a replay
  never creates duplicates.
- **Sensor names** live in a NATS key-value bucket, because they are typed in
  by people and must survive a rebuild of Edgewit.

## Install on a Raspberry Pi 5

You need a 64-bit Raspberry Pi OS, Docker with the Compose plugin, and an SSD
for the Docker data (see [Disk use](#disk-use)). All images run on
`linux/arm64` and `linux/amd64`.

```bash
git clone https://github.com/viljami/ruuvi-home-lite.git
cd ruuvi-home-lite
make up       # first run creates .env and secrets/ with random passwords
make status   # containers and /api/health
```

The dashboard is on `http://<pi-address>:3000`.

### Ruuvi Gateway settings

In the gateway's web UI, under Cloud options, choose **MQTT**:

| Setting | Value |
| --- | --- |
| Server | the Pi's address |
| Port | `1883` (transport TCP) |
| Username | `gateway` |
| Password | `NATS_GATEWAY_PASS` from `.env` |
| Topic prefix | `ruuvi/<gateway MAC>` (the default) |
| Data format | Raw, or Raw and decoded |
| Sending interval | `0`, so every advertisement is sent |

**Delivery.** The gateway publishes with MQTT QoS 0 and a clean session. Its
firmware has no QoS setting, and it drops a batch that fails to publish. A
reading the gateway sends while NATS is down is lost, so keep NATS running.
Once NATS has received a message, JetStream keeps it. The gateway's retained
`gw_status` messages are stored in the stream and skipped by the indexer.
Gaps can be counted from each tag's `measurementSequence`.

## Retention

| Store | Default | How it expires |
| --- | --- | --- |
| JetStream stream `RUUVI` | 3 years (`JETSTREAM_MAX_AGE_DAYS=1095`) | NATS drops messages older than `max_age`. With `JETSTREAM_MAX_BYTES`, the oldest messages go first when the stream is full. |
| Edgewit readings and rollups | 36 months (`RETENTION_MONTHS=36`) | Readings go into one index per UTC month, `ruuvi-readings-YYYY.MM`, and hourly rollups into `ruuvi-hourly-YYYY.MM`. A daily job deletes the months that fell out of the window. |

OpenSearch does this with Index State Management: a policy deletes an index
once it reaches a set age, usually with rollover and aliases. Edgewit has no
ISM, rollover, aliases or `_delete_by_query` yet, so the backend deletes whole
monthly indices itself. A replay skips readings older than the retention
window instead of creating months that would be deleted again.

## Dashboard views

| View | Bucket | Points per sensor | Reads |
| --- | --- | --- | --- |
| Hour | 1 minute | 60 | every reading |
| Day | 15 minutes | 96 | every reading |
| Week | 1 hour | 168 | hourly rollups |
| Month | 6 hours | 120 | hourly rollups |
| Year | 1 day | 365 | hourly rollups |

Each point shows the average, minimum and maximum of the readings in its
bucket. A day holds about 1.35 million readings for 20 tags, and Edgewit
aggregates about 7 to 8 million readings per second, so the long views read
hourly rollups instead (`ruuvi-hourly-YYYY.MM`): one document per sensor per
hour with the count, sum, minimum and maximum of temperature and humidity.
The backend rolls up the hours that got new readings every 10 seconds, and at
startup it compares readings and rollups hour by hour, so a crash or a replay
leaves no stale hour. Averages from rollups are weighted by the readings in
each hour, so they equal the averages of the readings.

## Rebuild Edgewit from the stream

```bash
make reindex
```

This stops the app, deletes every readings and rollup index and the stream's
ingest consumer, and starts the app again. The app then creates the consumer
from the first message, writes every reading back and rolls them up. Sensor
names are kept. Progress shows in `GET /api/health` as
`ingest.consumerPending` and `rollupPendingHours`.

## Disk use

Measured on 4 x86 cores with synthetic data for 20 RuuviTags. Each tag sends
an advertisement about every 1.3 s, which is about 15.6 messages per second,
1.35 million a day and 490 million a year. The M4 soak on a Pi repeats these
numbers with real gateway data.

| Store | Per message | Per year, 20 tags | 3 years |
| --- | --- | --- | --- |
| JetStream, S2 compressed | ~46 B | ~23 GB | ~70 GB |
| Edgewit | ~95 B | ~47 GB | ~140 GB |

Plan on at least 256 GB of SSD for 20 tags and 3 years. Set
`JETSTREAM_MAX_FILE_STORE` below the free space, so JetStream drops its oldest
messages before the disk fills up.

## Settings

`make setup` writes `.env` and never overwrites it. [`.env.example`](.env.example)
lists every variable.

| Variable | Default | Meaning |
| --- | --- | --- |
| `NATS_GATEWAY_PASS` | random | MQTT password of the gateway, user `gateway` |
| `NATS_BACKEND_PASS` | random | NATS password of the backend, user `backend` |
| `JETSTREAM_MAX_FILE_STORE` | `200G` | Disk JetStream may use in total |
| `JETSTREAM_MAX_BYTES` | `-1` | Cap for the `RUUVI` stream in bytes (-1 = none) |
| `JETSTREAM_MAX_AGE_DAYS` | `1095` | Days of messages kept in the stream (0 = forever) |
| `RETENTION_MONTHS` | `36` | Months of readings kept in Edgewit |
| `ADMIN_PASSWORD` | unset | Enables renaming sensors in the dashboard |

The Edgewit token is in `secrets/edgewit_token`. Edgewit has no published
port: only the app talks to it.

## Operations

| Command | What it does |
| --- | --- |
| `make up` / `make down` | Start or stop NATS, Edgewit and the app. Data volumes are kept. |
| `make logs` | Follow the logs |
| `make status` | Containers and `GET /api/health`: Edgewit and NATS health, ingest counters and consumer lag |
| `make reindex` | Rebuild Edgewit from the stream |

**HTTPS.** The app serves HTTP unless it finds `web-server.crt` and
`web-server.key` in its `web_certs` volume (`/app/certs`). You can also put
the Nginx configuration in [`nginx/`](nginx/README.md) in front of it for a
local subdomain.

## Development

```bash
npm install
make build
make test               # unit tests
make test-integration   # real NATS and Edgewit; see packages/backend/tests-integration/README.md
make dev                # watch mode
```

| Package | Contents |
| --- | --- |
| `packages/backend` | NATS ingester, Edgewit queries, hourly rollups, retention job, WebSocket and HTTP server, `reindex` CLI |
| `packages/frontend` | Dashboard: custom elements and a canvas chart |
| `packages/shared` | Types for sensor data and WebSocket messages |

Edgewit gaps found while building this are listed in
[`docs/edgewit-findings.md`](docs/edgewit-findings.md).
