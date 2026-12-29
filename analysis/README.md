# Explore the readings with OpenSearch Dashboards

The dashboard on the Raspberry Pi shows what a home needs every day. For
the questions it does not answer (how did the bedroom's CO₂ look every
night last winter, which sensor loses the most readings, what happened
around 3 a.m. on Tuesday) you can point
[OpenSearch Dashboards](https://opensearch.org/docs/latest/dashboards/) at
the same data. Edgewit, where the readings are searched, answers
OpenSearch's API, so Dashboards works with it as it is.

Dashboards runs on **your PC or Mac, not on the Pi**. It needs more memory
than a Pi should give it, and you only need it now and then. It reads the
Pi's Edgewit through an SSH tunnel, signed in as a user that can read the
readings and nothing else.

```
your PC or Mac                                  Raspberry Pi
browser ── Dashboards (Docker) ── SSH tunnel ── Edgewit (127.0.0.1:9200)
```

## What you need

- Ruuvi Home Lite 3.2.0 or newer on the Pi, installed with `install.sh`.
- SSH access to the Pi (`ssh <you>@<the Pi's address>` works).
- Docker on the PC or Mac: [Docker Desktop](https://www.docker.com/products/docker-desktop/)
  on macOS and Windows, Docker Engine on Linux. About 2 GB of disk and 1 GB
  of memory while it runs.

## Set it up

**1. On the Pi**, make the users and open Edgewit to the Pi itself:

```sh
sudo bash /opt/ruuvi-home-lite/install.sh --analysis
```

It prints two passwords, once. Keep them:

```
DASHBOARDS_SERVER_PASSWORD=Rh1-…        for Dashboards itself
Sign in to Dashboards as: analyst
Password:                 Rh1-…        for you
```

Run it again whenever you want new passwords.

**2. On the PC or Mac**, open the tunnel and leave it running (Terminal on
macOS and Linux, PowerShell on Windows):

```sh
ssh -N -L 9200:127.0.0.1:9200 <you>@<the Pi's address>
```

On Linux, Docker's containers do not see the computer's own `127.0.0.1`, so
give the tunnel Docker's address as well:

```sh
ssh -N -L 172.17.0.1:9200:127.0.0.1:9200 <you>@<the Pi's address>
```

**3. Start Dashboards.** Download this folder (or clone the repository),
then in it:

```sh
cp .env.example .env        # put DASHBOARDS_SERVER_PASSWORD in it
docker compose up -d
```

The first start takes a minute or two. Open <http://localhost:5601> and
sign in as `analyst`.

**4. Load the starter dashboard.** In Dashboards: menu, _Dashboards
Management_, _Saved objects_, _Import_, choose `ruuvi-dashboards.ndjson`
from this folder. Then open _Dashboards_, _Ruuvi Home_: temperature, CO₂,
air quality score and water in the air per sensor, and a table of each
sensor's battery and signal. Change it, or build your own in _Visualize_
and _Discover_: the index pattern is `ruuvi-readings`, with `timestamp` as
its time.

When you are done: `docker compose down`, and stop the tunnel with Ctrl+C.
What you saved stays in Edgewit on the Pi, for the next time.

## What is in the data

One document per reading in `ruuvi-readings`:

| Field                                                        | What it is                                                    |
| ------------------------------------------------------------ | ------------------------------------------------------------- |
| `sensorMac`                                                  | the sensor's address, lowercase                               |
| `timestamp`                                                  | when it was measured                                          |
| `temperature`, `humidity`, `pressure`                        | °C, %, hPa                                                    |
| `dewPoint`, `absoluteHumidity`                               | °C and g/m³, worked out from the two above                    |
| `co2`, `pm1`, `pm25`, `pm4`, `pm10`                          | a Ruuvi Air's ppm and µg/m³                                   |
| `vocIndex`, `noxIndex`, `luminosity`                         | a Ruuvi Air's indexes and lux                                 |
| `airScore`                                                   | Ruuvi's air quality score, 0 (worst) to 100                   |
| `batteryVoltage`, `rssi`                                     | mV, and the gateway's signal strength in dBm                  |
| `measurementSequence`, `movementCounter`                     | the sensor's own counters                                     |
| `accelerationX`, `accelerationY`, `accelerationZ`, `txPower` | a RuuviTag's other values                                     |
| `gatewayMac`, `source`                                       | which gateway heard it; `cloud` when it came from Ruuvi Cloud |

Sensor names live in the app, not in the index: filter by `sensorMac` (the
address is on each sensor's page in the app). `ruuvi-hourly` holds the
hourly summaries the app's week, month and year views read.
`ruuvi-events` holds the unusual readings the app has marked, one document
per event: `sensorMac`, `kind` (`climate` or `air`), `start`, `end`, `score`
and, once named in the app, `label`, `cause`, `note` and `status`.

Edgewit also answers SQL and PPL, for example from a terminal on the PC or
Mac while the tunnel is open:

```sh
curl -u analyst http://localhost:9200/_plugins/_ppl -H 'content-type: application/json' \
  -d '{"query": "source=ruuvi-readings | stats max(co2) by sensorMac"}'
```

## How it is kept safe

- Edgewit listens on the Pi's own `127.0.0.1` only. Nothing on the network
  reaches it without an SSH login to the Pi, and the passwords cross the
  network inside SSH. It is not opened to the LAN: Edgewit speaks plain
  http there, and anyone on the network could read the passwords.
- `analyst` can read `ruuvi-*` and keep saved objects. It cannot write or
  delete readings, change settings or see users: the console in Dashboards
  answers 403 to those. The app's own `admin` user is never used here.
- Dashboards listens on your computer's `127.0.0.1` only.
- To close it all again, on the Pi:
  `sudo bash /opt/ruuvi-home-lite/install.sh --analysis-off`. The users are
  removed and Edgewit's port is closed. Saved dashboards are kept.

## Good to know

- Tested with OpenSearch Dashboards 3.10.0 and Edgewit 30.3.0: sign-in,
  Discover, visualizations, dashboards, saved objects and the console.
- Dashboards also has pages for alerting, anomaly detection and other
  plugins. They are not tested with Edgewit, and `analyst` may not change
  such things anyway. The app sets up what it needs of those itself.
- A rebuild of Edgewit (`install.sh --reindex`) replaces the readings
  indices and keeps your saved dashboards.
- The tunnel must be up before Dashboards can answer. If the page says it
  is not ready, check the tunnel, then `docker compose logs dashboards`.
