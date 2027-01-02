# Ruuvi Home Lite

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/Node.js-24+-green.svg)](https://nodejs.org/)

A self-hosted dashboard for RuuviTag and Ruuvi Air sensors behind a Ruuvi
Gateway. Every gateway message is kept for 3 years in a
[NATS](https://nats.io) JetStream stream, the source of truth. The backend
indexes every reading into [Edgewit](https://github.com/viljami/edgewit), an
OpenSearch-compatible search engine, and the dashboard draws from Edgewit
queries plus a live WebSocket stream. It is built for a Raspberry Pi 5 with
an SSD.

**Website: [viljami.github.io/ruuvi-home-lite](https://viljami.github.io/ruuvi-home-lite/)**,
with a quick start and screenshots.

![Ruuvi Home Lite: temperature and humidity of four rooms, with CO₂, PM2.5 and VOC lanes from two Ruuvi Airs](docs/assets/images/screenshot-dark.png)

**Local network only.** Never expose it to the internet. See
[`SECURITY.md`](SECURITY.md).

## Install

On a Raspberry Pi 5 with 64-bit Raspberry Pi OS, booting from an SSD of at
least 256 GB, run:

```bash
curl -fsSL https://raw.githubusercontent.com/viljami/ruuvi-home-lite/main/install.sh | sudo bash
```

The installer:

1. checks for a 64-bit OS, the Pi model, RAM and the disk Docker writes to
   (it warns about an SD card or a disk under 256 GB);
2. installs Docker with Docker's official script if it is missing (it asks
   first);
3. writes `/opt/ruuvi-home-lite` with the compose file, the NATS config and
   `.env` with random passwords, and asks for the admin password for
   renaming sensors (Enter for a random one; kept on later runs);
4. pulls the published images (nothing is built on the Pi), starts NATS,
   Edgewit and the app, and waits until the app is healthy;
5. prints the dashboard address and the settings to type into the Ruuvi
   Gateway (see [Ruuvi Gateway settings](#ruuvi-gateway-settings)).

To read it before running it:

```bash
curl -fsSLO https://raw.githubusercontent.com/viljami/ruuvi-home-lite/main/install.sh
less install.sh
sudo bash install.sh
```

It works the same on any 64-bit Linux (arm64 or amd64). The dashboard is on
`http://<pi-address>` (port 80; set `WEB_PORT` in `.env` for another).

### Upgrade and manage

| Command | What it does |
| --- | --- |
| `sudo bash /opt/ruuvi-home-lite/install.sh` | Upgrade to the newest release. Data and passwords are kept. |
| `sudo bash /opt/ruuvi-home-lite/install.sh --status` | Containers and `GET /api/health` |
| `sudo bash /opt/ruuvi-home-lite/install.sh --reindex` | [Rebuild Edgewit from the stream](#rebuild-edgewit-from-the-stream) |
| `sudo bash /opt/ruuvi-home-lite/install.sh --mqtt-tls` | [Encrypt the gateway's MQTT](#mqtt-over-tls); `--mqtt-tls-off` undoes it |
| `sudo bash /opt/ruuvi-home-lite/install.sh --mqtt-check` | Check the MQTT port, the login and the gateway's connection |
| `sudo bash /opt/ruuvi-home-lite/install.sh --cloud-login` | [Fill gaps from Ruuvi Cloud](#ruuvi-cloud-history) |
| `sudo bash /opt/ruuvi-home-lite/install.sh --uninstall` | Stop and remove the containers; data and settings stay |
| `sudo bash /opt/ruuvi-home-lite/install.sh --uninstall --purge` | Also delete every reading, sensor name and password |
| `cd /opt/ruuvi-home-lite && sudo docker compose logs -f` | Follow the logs |

`--version v1.2.3` installs a given release and `--help` lists every option.
The page behind the gear button shows the running version and its commit, such
as `3.2.0 (5fbc687)`.
Settings are in `/opt/ruuvi-home-lite/.env` (see [Settings](#settings)); run
the installer again after changing them. Put local changes to the compose file
in `docker-compose.override.yml` next to it, which an upgrade does not
replace.

### Install with balenaCloud

An alternative for a Raspberry Pi 5 that runs
[balenaOS](https://docs.balena.io/learn/getting-started/raspberrypi5): balena
builds and updates the services, and you manage the device from its
dashboard. [`balena/`](balena/) holds its own compose file, because balena
accepts only part of Compose (no secrets, `.env` files, bind mounts or
variables). It uses the same images from ghcr.io, pinned to a version, and
builds NATS with [`deploy/nats/nats.conf`](deploy/nats/nats.conf) inside.

On a computer with the [balena CLI](https://github.com/balena-io/balena-cli)
22 or newer, in a clone of this repository:

```bash
balena/setup.sh                # or: balena/setup.sh <fleet name>
```

The wizard:

1. logs in to balenaCloud if needed and lists your fleets: pick one, or
   press Enter to create one for the Raspberry Pi 5 (`balena/setup.sh
   <fleet>` skips the list and creates that fleet if it is missing);
2. when the fleet has no device, lists your devices and moves the one you
   pick into it, so a Pi already running balenaOS in another fleet works;
3. says whether this is a fresh install or an update (the fleet already
   has `NATS_GATEWAY_PASS`), and asks before going on;
4. pushes `balena/` as a release;
5. sets the service variables that are missing, and only those:
   `NATS_GATEWAY_PASS` and `NATS_BACKEND_PASS` on `nats`, `NATS_PASS` and
   `EDGEWIT_PASSWORD` on `ruuvi-app`, `OPENSEARCH_INITIAL_ADMIN_PASSWORD` on
   `edgewit` (Edgewit's user `admin`). On a fresh install it asks for the
   gateway's MQTT password (type the one your gateway already has, or press
   Enter for a random one) and makes a random backend password and Edgewit
   admin password. A fleet set up for Edgewit 2 has `EDGEWIT_AUTH_TOKEN` and
   `EDGEWIT_TOKEN` instead: the wizard copies the token into the two new
   variables and deletes the old ones, which Edgewit 3 refuses. It also asks for the dashboard's
   admin password, for renaming sensors (Enter for a random one), and sets
   it as `ADMIN_PASSWORD` on `ruuvi-app` when that is missing. It sets the
   importer's NATS password on `nats` and `cloud-import`, and offers to log in
   to [Ruuvi Cloud](#ruuvi-cloud-history) (`RUUVI_CLOUD_TOKEN` on
   `cloud-import`; remove that variable to log out);
6. prints the gateway's MQTT user and password and the device's addresses.

To update a running device to the latest code, pull this repository and run
the wizard again on the same fleet. An update never changes a variable that
is set, so your passwords and settings stay, and the readings stay in the
device's volumes. See [Upgrading from Edgewit 2](#upgrading-from-edgewit-2)
for the one release that changes more.

To change the gateway password later, set `NATS_GATEWAY_PASS` on `nats` in
the dashboard or with `balena env set NATS_GATEWAY_PASS <password> --fleet
<fleet> --service nats`; the service restarts with it.

Set the other
[settings](#settings), such as `RETENTION_DAYS` or `ADMIN_PASSWORD`, as
service variables on `ruuvi-app` (`JETSTREAM_MAX_FILE_STORE` on `nats`), in
the dashboard or with `balena env set <name> <value> --fleet <fleet> --service
<service>`. Use service variables, not fleet-wide ones: Edgewit refuses
`EDGEWIT_*` variables it does not know. To upgrade, change the image tags in
`balena/docker-compose.yml` and run the wizard again.
Logs are in the dashboard or `balena device logs <uuid>`.

The dashboard answers on `http://<device address>` (port 80) and, as before,
on port 3000. If you answered yes to the wizard's HTTPS question
(`WEB_HTTPS=true` on `ruuvi-app`), it is at `https://<device address>` and
plain HTTP sends you there (see **HTTPS** under Settings).
Balena takes no variables in `ports`, so to use another port, edit the
`ruuvi-app` ports in `balena/docker-compose.yml` and push again.

## How it works

```
Ruuvi Gateway --MQTT--> NATS (MQTT listener, port 1883, or 8883 with TLS)
                         |  stream RUUVI: every message, 3 years
                         |  bucket ruuvi_sensor_names: names, tags, colours
Ruuvi Cloud --cloud-import--^  (optional: history, only where there are gaps)
                         v
                      backend --_bulk--> Edgewit (one index, 3-year retention,
                         |                        hourly rollup job)
                         |
                         v
                      dashboard (port 80): Edgewit queries + live WebSocket
```

- **The stream is the source of truth.** NATS turns MQTT topic
  `ruuvi/<gateway>/<tag>` into subject `ruuvi.<gateway>.<tag>`, and the
  `RUUVI` stream stores every message on disk with S2 compression.
- **Edgewit is a search index, not storage.** It holds only what can be
  rebuilt from the stream, so it is never backed up or snapshotted. To fix it
  or move to an Edgewit with breaking changes, delete its indices and replay
  the stream (`install.sh --reindex`).
- **Every reading is stored.** There is no sampling. The dashboard asks Edgewit
  for aggregates (average, minimum, maximum) at a bucket size that fits the
  time range on screen (see [Dashboard views](#dashboard-views)).
- **Nothing acknowledged is lost.** The backend acks a stream message only
  after Edgewit has stored its reading. Each reading has a deterministic id
  (`<tag>-<timestamp>-<measurementSequence>`), so a redelivery or a replay
  never creates duplicates.
- **Sensor names, tags and colours** live in a NATS key-value bucket, because
  they must survive a rebuild of Edgewit. A sensor is given its colour the
  first time it is heard and keeps it for good, on every device: adding,
  removing or renaming sensors changes no other sensor's colour. There are 20
  colours, picked to be easy to tell apart on the dark background; only a
  home with more sensors than that has two with the same one.
- **Each reading is stored with what can be worked out from it**: the dew
  point and the water in the air (g/m³) from temperature and humidity, and
  [Ruuvi's air quality score](https://docs.ruuvi.com/ruuvi-air-firmware/ruuvi-indoor-air-quality-score-iaqs)
  from a Ruuvi Air's CO₂ and PM2.5. The gateway's signal strength (`rssi`),
  the gateway's address and whether the reading came from the gateway or from
  Ruuvi Cloud are kept too. Searches, summaries and OpenSearch-compatible
  tools can then use them like any measured value.

### Sensor pages and tags

The `›` on a sensor's card opens the sensor's own page (its address is
`#/sensor/<address>`, so the phone's back button closes it). It shows the
latest reading. The admin renames the sensor there and tags it with what it
measures: outdoor, bedroom, sauna and so on. Analyses read the tags, never
the name: a sensor named "ulko" is offered the tag outdoor, and nothing
compares rooms with the weather until one sensor has it.

### Sensor health

The dashboard checks every sensor once a minute and stays quiet while all is
well. When something needs attention, a `⚠` with the count appears in the
header and the sensor's card gets a dot. The button opens the health page
(`#/health`); the same facts are on each sensor's own page.

| It says | When | What to do |
| --- | --- | --- |
| No readings | nothing heard for 30 minutes | check the battery, or move the sensor closer |
| Battery low | under 2.5 V (2.3 V below 0 °C, 2.0 V at -20 °C) | replace the battery soon |
| Weak signal | under -85 dBm on average | move the sensor or the gateway |
| Rare readings | the gateway hears under half of what the sensor sends | move the sensor or the gateway |

When every sensor goes silent at once, the page says the gateway is the
likely cause instead of blaming each sensor. The share of readings heard
comes from the counter each Ruuvi sensor puts in its messages, over the last
24 hours; readings fetched from Ruuvi Cloud are left out. In the graph a
stretch without readings is drawn as a faint dotted bridge, not as a line
that looks measured.

### Air quality

A Ruuvi Air's air is graded as the Ruuvi app grades it, with Ruuvi's
[indoor air quality score](https://docs.ruuvi.com/ruuvi-air-firmware/ruuvi-indoor-air-quality-score-iaqs)
from CO₂ and PM2.5:

| Grade | Score | CO₂ (ppm) | PM2.5 (µg/m³) |
| --- | --- | --- | --- |
| Excellent | 90 to 100 | up to 600 | up to 6 |
| Good | 80 to 89 | up to 800 | up to 12 |
| Fair | 50 to 79 | up to 1400 | up to 30 |
| Poor | 10 to 49 | up to 2100 | up to 55 |
| Very poor | under 10 | over 2100 | over 55 |

In the graph the CO₂, PM2.5 and Air (the score) lanes keep a fixed scale, so
the same picture always means the same air, and the stretches worse than
good are tinted and named: a line inside a tint is air worth airing out. Good
air draws nothing extra. VOC and NOx are indexes against the sensor's own
last day, not amounts, so their lanes mark the usual level (100 and 1) with a
dotted line. A card names the grade only when it is fair or worse. The
sensor's page shows the grade now and, for each of the last seven days, how
many hours the air spent in each grade (days as on the device you look with).
While a Ruuvi Air calibrates, it is not graded.

### Unusual readings

Edgewit learns what is usual for each sensor and the dashboard marks what is
not: a sauna that heats up, a window left open, a spike of fine particles
from the frying pan. It uses the anomaly detection of the OpenSearch API
(random cut forest), with a model of its own for every sensor, so the sauna
is compared with the sauna and not with the fridge. Nothing leaves the Pi.

| Detector | Watches | For |
| --- | --- | --- |
| `ruuvi-climate` | temperature and humidity | every sensor |
| `ruuvi-air` | CO₂ and PM2.5 | Ruuvi Air |

A stretch of unusual readings is one event. In the graph it is a small
diamond in the sensor's colour at the top, with a line as long as the event;
tap it to open the event's page (`#/event/<id>`), which says what was
measured beside the sensor's average of the day before. The `◆` button in
the header shows how many events of the last seven days are still open and
lists them all (`#/events`); a sensor's own page lists its events too. While
nothing is unusual, nothing is drawn.

The detectors look at ten-minute averages. A new one first goes through the
last 30 days of readings, which takes a moment after the update, and needs a
day or two of readings before it knows a sensor. Readings fetched from Ruuvi
Cloud are left out, and the app does not look for events while a backfill
runs or while it catches up with stored readings. Events are kept in NATS with the rest of the app's state
(the newest 500), and copied to the `ruuvi-events` index for
[OpenSearch Dashboards](#explore-with-opensearch-dashboards).

An event is the home's to explain. Signed in as the admin (the gear button),
open an event and say what it was: pick a cause with a tap (sauna, cooking,
a window open and so on), give it a name and a note if you like, and mark it
resolved. A resolved event stays in the list and in the graph, as a hollow
diamond, and no longer counts in the header.

Some events are unusual to the detector and no news to you: the sauna heats
up every Friday. Open one such event, pick its cause and turn on **Expect
this from this sensor**. From then on, new events of that kind (climate or
air) from that sensor are marked resolved as they are found, with that
cause, and no alert is sent for them. They still show in the graph and in
the list, so a sauna that heats up on a Tuesday night is there to see. The
same button turns it off again.

### Alerts

The dashboard itself is the first place that tells: the `◆` and `⚠` buttons
in the header. Two more ways are off until you turn them on, behind the gear
button:

- **Notifications on this device.** The browser shows a notification when a
  sensor needs attention or measures something unusual, while the dashboard
  is open in a tab. Each device turns this on for itself. Browsers offer
  notifications only to a dashboard served over [HTTPS](#settings), and an
  iPhone only after the dashboard is added to the home screen.
- **Alerts by email.** The admin sets the address in the dashboard; a new
  address gets a test mail at once, so a typo shows right away. The mail goes
  out through your own mail server, which you name once on the Pi:

  ```sh
  sudo bash /opt/ruuvi-home-lite/install.sh --mail
  ```

  It asks for the server (SMTP), port, user name, password and sender. With
  Gmail, Fastmail, iCloud and the like, use an app password. The password is
  kept in `secrets/smtp_password`, which only the app's container reads, and
  the connection is always encrypted. `--mail-off` forgets the server. On
  balenaCloud set the variables `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
  `SMTP_PASSWORD`, `MAIL_FROM` and `DASHBOARD_URL` instead.

The same thing is told once: a battery that stays low for weeks is one mail,
and so is a signal that comes and goes within a day. Events found in the
past, when a new detector first looks back, are not told at all. The alert
address is the admin's and is shown to nobody else. Alert mail leaves your
network through your mail server, and only once you have set it up.

### Heating

Once one sensor is tagged outdoor, a `°C` button appears in the header and
opens the heating page (`#/heating`). It compares the rooms with the weather
that sensor measures. No heating power is measured, so the page compares
rooms and days; it is not an energy bill.

| It shows | From | Read it as |
| --- | --- | --- |
| Degree days of 7 and 30 days | each day's mean outdoor temperature below 17 °C | how hard the weather was on the heating: set a bill beside the degree days of its weeks |
| How far a room follows the weather | the room's daily mean against the outdoor daily mean over a month | a bar near empty: the heating holds the room steady. A long bar: little heating, or the heat escapes |
| How fast a room cools | stretches of three hours or more in which it lost a degree or more | the heating turned down, a fire gone out or a window open: a room that loses more per hour holds heat worse |
| Damp hours | hours of the week at 70 % humidity or more | air that needs airing or heating |
| Cold corner hours | hours in which an outer corner or window frame would have been at 80 % humidity or more | where mould starts: air more, or heat more |
| Air changes an hour | how fast a Ruuvi Air's CO₂ fell towards outdoor air in the last day | ventilation: homes aim for about half an air change an hour |

Sensors tagged outdoor, sauna, fridge, freezer or heating are not rooms and
are left out; when several are tagged outdoor, the first by address is the
weather. The rooms that follow the weather most are listed first. How a room
follows the weather needs five days with at least 3 °C between the coldest
and the warmest. The cold corner is an estimate with a temperature factor of
0.7: it is as far from the room's temperature as 30 % of the way to the
outdoor temperature.

## Ruuvi Cloud history

If your sensors also report to [Ruuvi Cloud](https://cloud.ruuvi.com/), the
app can fill the gaps in its own data from there: the time before it was
installed, outages, and tags the gateway did not hear. It is off until you
log in:

```bash
sudo bash /opt/ruuvi-home-lite/install.sh --cloud-login    # asks for your Ruuvi email and the code sent to it
sudo bash /opt/ruuvi-home-lite/install.sh --cloud-logout   # stops it; imported readings are kept
sudo bash /opt/ruuvi-home-lite/install.sh --cloud-remove   # stops it and deletes the imported readings
```

On balena, the wizard asks. In a clone, put the token that
`scripts/ruuvi-login.sh` prints in `secrets/ruuvi_cloud_token`, set
`COMPOSE_PROFILES=cloud` in `.env` and run `make up`.

A separate service, `cloud-import`, does the work. For each sensor your
account owns it looks for 15-minute slots without any reading and copies only
those from the cloud into the `RUUVI` stream, on `ruuvi.cloud.<tag>`. From
there they reach Edgewit like every other reading, at the time they were
measured, and survive a rebuild. It fetches your whole history once, then
checks the last day every hour and the last two weeks once a day.

- **How much there is** depends on your Ruuvi plan. Data older than a day comes
  at 15-minute resolution, so short spikes are missing, and Free plans keep no
  long history. Gaps the cloud has too stay gaps.
- **When it is ready**, the log of `cloud-import` says "History import is
  ready" (`--status` shows its newest lines). Until then it says how far back it
  has come, or that your Ruuvi plan has no history.
- **Not live.** Imported readings show up in the history views. The week,
  month and year views can take up to 6 hours
  ([rollups](#dashboard-views)). A tag only the cloud knows gets a card, with
  the age of its newest reading.
- **Permissions.** Only `cloud-import` has the Ruuvi login. Its NATS user can
  publish cloud readings and nothing else; the app itself cannot publish
  readings.
- **Try it first** without storing anything, after logging in:
  `cd /opt/ruuvi-home-lite && sudo docker compose run --rm cloud-import node cloud-import.js --dry-run`
- **After a change of Ruuvi plan**, delete the volume
  `ruuvi-home-lite_cloud_state` (with the service stopped) to fetch the longer
  history.

`--cloud-remove` runs `node cli/cloud-purge.js` in the app's image, which purges
`ruuvi.cloud.*` from the stream, and then
[rebuilds Edgewit](#rebuild-edgewit-from-the-stream). Gateway readings stay.

## Ruuvi Gateway settings

The installer prints these with the real address and password. In the
gateway's web UI, under Cloud options, choose **MQTT**:

| Setting | Value |
| --- | --- |
| Server | the Pi's address |
| Port | `1883` (transport TCP), or `8883` with [MQTT over TLS](#mqtt-over-tls) |
| Username | `gateway` (exactly this; NATS knows no other gateway user) |
| Password | `NATS_GATEWAY_PASS` (from `.env`, or the `nats` service variables on balena) |
| Topic prefix | `ruuvi/<gateway MAC>` (the default) |
| Data format | **Raw** (Raw and decoded also works; Decoded alone does not) |
| Sending interval | `0`, so every advertisement is sent |

**Data format.** Choose Raw. The app decodes each message's `data` field (the
tag's BLE advertisement) itself, and the stream keeps that raw payload, so a
later version can decode it again, for example new fields of a new tag
format. Raw and decoded works too, but every message is larger and the
decoded part is not used. Decoded alone has no `data` field, so the app
skips every reading.

**Delivery.** The gateway publishes with MQTT QoS 0 and a clean session. Its
firmware has no QoS setting, and it drops a batch that fails to publish. A
reading the gateway sends while NATS is down is lost, so keep NATS running.
Once NATS has received a message, JetStream keeps it. The gateway's retained
`gw_status` messages are stored in the stream and skipped by the indexer.
Gaps can be counted from each tag's `measurementSequence`.

**Time.** A reading is stored at the time the gateway heard it (`ts`), not when
it arrived. Readings up to 14 days late are accepted; older ones, and ones
more than an hour ahead of the clock, stay in the stream but are not shown.
Every sensor card shows how old its newest reading is.

**Sensors.** The app decodes Ruuvi's data formats 5 (RuuviTag), 3 (older
RuuviTag firmware), and 6 and E1 (Ruuvi Air: PM1.0 to PM10, CO2, VOC and
NOx indices, light, and a flag while its sensors calibrate). A Ruuvi Air
sends every measurement in both 6 and E1; once a sensor's E1 is heard, its
format 6 copies are skipped, as Ruuvi recommends. Messages in other formats
stay in the stream, so a later version can index them with a rebuild
([below](#rebuild-edgewit-from-the-stream)). A Ruuvi Air's card shows CO2
and PM2.5, every air quality value on hover, and the air's grade when it is
worse than good (see [Air quality](#air-quality)). Chips in the header (in a footer on phones and upright tablets) choose what the chart draws:
temperature, humidity, and each Air value a sensor has sent. The Air values
are drawn under the temperature lines on the same time axis, one lane per
value with its own scale and a small marker per reading (circles for CO2,
squares for PM, triangles for VOC and NOx, diamonds for light). The choice,
and the sensors highlighted in the chart, are remembered in the browser, so
each device keeps its own after a page refresh. The week, month and year views read the
Air averages from the hourly rollups; a rollup job from an earlier version
is rebuilt once to add them.

## MQTT over TLS

Plain MQTT sends the gateway's password and readings over your network in
clear text. With TLS they are encrypted, and the gateway checks that it talks
to your server and no other. The setup makes a self-signed certificate, valid
for 10 years, which you upload to the gateway once.

TLS on port 8883 **replaces** plain MQTT on 1883. From step 2 until the
gateway is set up in step 4 no readings arrive, so do them in one go. Each step
ends with a check: go on when it holds.

**1. Prepare.** Give the server a fixed IP address (a DHCP reservation in your
router) and update the gateway to the newest firmware, which has had several
TLS fixes.
*Check:* the dashboard shows fresh readings over plain MQTT, if this is an
existing install.

**2. Switch TLS on.** A new install asks. The first upgrade to a version with
this feature may still run the old installer, which does not ask. At any later
time, run:

```bash
sudo bash /opt/ruuvi-home-lite/install.sh --mqtt-tls     # install.sh
balena/setup.sh --mqtt-tls <fleet>                       # balena, from an updated clone
```

It asks for the server's address. Type exactly what you will type into the
gateway, normally the IP address.
*Check:* with install.sh, `sudo bash /opt/ruuvi-home-lite/install.sh
--mqtt-check` prints three `ok` lines (certificate, TLS, login) and then `FAIL
no gateway is connected`, which is right at this point. With balena, run the
`scripts/mqtt-check.sh` command that the wizard prints, once the device has
the new release.

**3. Get the certificate** onto the computer you open the gateway's web page
with. The installer prints the `scp` command for it; the balena wizard saves the
file on your computer and prints where.
*Check:* the file starts with `-----BEGIN CERTIFICATE-----`. Never copy
`server.key`: it is secret and the gateway does not need it.

**4. Set up the gateway**, in its web page under Cloud options, MQTT:

| Setting | Value |
| --- | --- |
| Transport | MQTT over SSL. Set it first: it changes the port, and the address then starts with `mqtts://`, not `mqtt://` |
| Server | the address from step 2, letter by letter |
| Port | `8883` |
| Username, password | as before |
| Use client SSL certificate | off |
| Use custom SSL certificate for the server | on, and upload the file from step 3 |
| Topic prefix, data format, interval | [as before](#ruuvi-gateway-settings) |

*Check:* the gateway tests the connection when you go on, and accepts it.

**5. Confirm.** *Check:* `--mqtt-check` now ends with `ok the gateway is
connected`, and the sensor cards on the dashboard show new readings. On
balena, look at the cards.

**When it fails:**

| What you see | Cause |
| --- | --- |
| The gateway says `ESP_ERR_MBEDTLS_SSL_HANDSHAKE_FAILED`, or `--mqtt-check` shows a TLS handshake error | The gateway's server is not exactly the certificate's address (an IP address in one and a name in the other is enough), or the certificate is not uploaded |
| The gateway says `Error 32776` (`0x8008`), or shows the address as `mqtt://` | It still sends plain MQTT, and the TLS port hangs up on it: set the transport to MQTT over SSL, then check the port again |
| `the login as gateway was refused` | `NATS_GATEWAY_PASS` was changed without restarting NATS: run the installer again |
| The first three lines of `--mqtt-check` are `ok`, and nothing has tried to connect | The gateway has another server or port, or a firewall blocks 8883 |
| The server got a new address | Run step 2 again, then steps 3 to 5 with the new certificate |

**To go back** to plain MQTT, run `install.sh --mqtt-tls-off` or
`balena/setup.sh --mqtt-tls-off <fleet>`, and set the gateway to MQTT over TCP and
port 1883. The certificate is kept for the next time.

Details: the certificate and key are in `/opt/ruuvi-home-lite/mqtt-tls`, or in
the variables `MQTT_TLS_CERT` and `MQTT_TLS_KEY` of the balena service `nats`. The
certificate lists an IP address as a DNS name as well, because mbed TLS before
3.5 accepts no IP entry; certificates from most guides lack that and fail with
the handshake error above. In a clone, run `scripts/mqtt-cert.sh mqtt-tls
<address>`, set `MQTT_TLS=true` and `MQTT_PORT=8883` in `.env` and run `make up`.

## Retention

| Store | Default | How it expires |
| --- | --- | --- |
| JetStream stream `RUUVI` | 3 years (`JETSTREAM_MAX_AGE_DAYS=1095`) | NATS drops messages older than `max_age`. With `JETSTREAM_MAX_BYTES`, the oldest messages go first when the stream is full. |
| Edgewit readings | 3 years (`RETENTION_DAYS=1095`) | Every reading is in one index, `ruuvi-readings`, with the setting `index.data.retention`. Edgewit deletes readings older than that by their `timestamp` about once an hour, dropping whole old segments. |
| Edgewit hourly rollups | Same as the readings (`RETENTION_DAYS`) | The rollup index `ruuvi-hourly` gets the same `index.data.retention`, applied once the rollup job has created it. Edgewit expires summaries by their hour. |

`index.data.retention` comes from Amazon OpenSearch Serverless time-series
collections; open-source OpenSearch would need an Index State Management
policy and one index per period instead. The backend applies
`RETENTION_DAYS` to the index at every start, so a changed value takes effect
at Edgewit's next sweep. A replay skips readings older than the window
instead of writing what Edgewit would delete. A rollup index created by an
Edgewit older than 2.0.0 cannot take a retention, so the backend rebuilds
the rollups once after the upgrade; the long views read the readings
meanwhile.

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
hourly rollups. An Edgewit index rollup job (OpenSearch's `_plugins/_rollup`)
keeps one document per sensor per hour, with the minimum, maximum and average
of temperature and humidity, the average of each Ruuvi Air value, the peaks
of CO₂ and PM2.5, the average and the worst air quality score, and the
average battery voltage, signal strength, dew point and water in the air, in
the index `ruuvi-hourly`. Edgewit answers the
same aggregation on that index from those summaries.

- **The job rolls up an hour 6 hours after it ended**, once, and the long
  views read the readings after the job's watermark directly and join the
  bucket that straddles it. So the newest points are always exact, and each
  long-view query reads at most about 7 hours of readings.
- **Late readings rebuild the rollups.** A reading stored for an hour the job
  already rolled up (ingest stalled for more than 6 hours, or an old reading
  arrived) makes the backend delete the job and its index and create them
  again, which rolls up everything again. It waits until late readings have
  stopped for 10 minutes and does this at most every 6 hours, so the long
  views can miss late readings until then (`rollups.rebuildPending` in
  `GET /api/health`). The hour and day views show them at once.
- **The job is created only once ingest has caught up** with the stream, so
  a replay is complete before the job passes over its hours. Until then the
  long views read every reading and are slower.

## Explore with OpenSearch Dashboards

For questions the dashboard does not answer, OpenSearch Dashboards on a PC
or Mac can read the same readings from Edgewit on the Pi, through an SSH
tunnel and signed in as a user that can read and nothing else. Dashboards
does not run on the Pi. On the Pi:

```sh
sudo bash /opt/ruuvi-home-lite/install.sh --analysis
```

prints the passwords; [analysis/README.md](analysis/README.md) has the rest,
with a starter dashboard to import. `--analysis-off` closes it again.

## Updates that give stored readings new values

A release may keep more of each reading than the one before (3.2.0 added
the values listed under [How it works](#how-it-works)). New readings get
them as they arrive. Readings already in Edgewit are brought up to date in
the background:

- The app reads the stream from its start to where it ended when the update
  began, and writes each reading again under the id it already has. Nothing
  is deleted, and history is on the dashboard the whole time.
- It is slow on purpose: 500 messages, then a pause, and it waits while live
  ingest has a backlog. A PC gets through about 6 million stored messages
  an hour and a Raspberry Pi through fewer, so years of history take hours. The installer says so after an
  update, and `install.sh --status` or `GET /api/health` show the progress
  (`backfill.percent`).
- It survives restarts: how far it got is saved in NATS, and the next start
  continues from there.
- **A Ruuvi Cloud import is not disturbed.** The importer has its own state
  and its own container, and asks the app which 15-minute slots have
  readings before it copies anything. The background update never changes
  which slots have readings, the app answers "not caught up" while it is
  still storing what the stream holds, and an import that was interrupted by
  the update continues where it stopped.
- When it is done, the hourly summaries are made again once, so the long
  views have the new values too. Until then the week, month and year views
  read the readings themselves and are slower.

## Rebuild Edgewit from the stream

```bash
sudo bash /opt/ruuvi-home-lite/install.sh --reindex   # or `make reindex` in a clone
```

This stops the app, deletes the rollup job, the readings and rollup indices
and the stream's ingest consumer, and starts the app again. The app then
creates the consumer from the first message and writes every reading back;
once it has caught up, it creates the rollup job, which rolls up everything.
Sensor names are kept. Progress shows in `GET /api/health` as
`ingest.consumerPending` and `rollups.watermark`.

An app that finds an empty Edgewit (no `ruuvi-readings` index: a new data
volume), or the monthly indices of earlier versions
(`ruuvi-readings-YYYY.MM`), does the same by itself at startup.

## Upgrading from Edgewit 2

Edgewit 3 has users and roles, as OpenSearch, in place of Edgewit 2's token,
and refuses to start with the token settings. The release that moves to
Edgewit 3 changes three things:

- **Credentials.** Edgewit's first start creates the user `admin`, with the
  old token as its password, and the app signs in as `admin`. With
  install.sh the token stays in `secrets/edgewit_token`; on balena the
  wizard moves it to the new variables (see above).
- **A new data volume.** Edgewit 3 keeps its data in `edgewit3_data`, not
  `edgewit_data`. It starts empty, and the app rebuilds it from the stream
  (above): the dashboard shows the newest readings at once and the history
  fills in as the replay catches up. Nothing is lost, because the stream
  holds every reading for `JETSTREAM_MAX_AGE_DAYS`.
- **Rolling back** is the previous release: its Edgewit 2 finds its old
  volume again.

To upgrade, run `sudo bash /opt/ruuvi-home-lite/install.sh` (or `make up` in
a clone), or the balena wizard. install.sh keeps Edgewit 2's volume and says
how to delete it once the history is back.

## Disk use

Measured on 4 x86 cores with synthetic data for 20 RuuviTags. Each tag sends
an advertisement about every 1.3 s, which is about 15.6 messages per second,
1.35 million a day and 490 million a year. These numbers are not yet
repeated on a Pi with real gateway data.

| Store | Per message | Per year, 20 tags | 3 years |
| --- | --- | --- | --- |
| JetStream, S2 compressed | ~46 B | ~23 GB | ~70 GB |
| Edgewit | ~95 B | ~47 GB | ~140 GB |

Plan on at least 256 GB of SSD for 20 tags and 3 years. Set
`JETSTREAM_MAX_FILE_STORE` below the free space, so JetStream drops its oldest
messages before the disk fills up.

## Settings

The installer (or `make setup` in a clone) writes `.env` with random passwords
and never overwrites it. [`.env.example`](.env.example) lists every variable.
Image versions are pinned in `docker-compose.yml`; `EDGEWIT_IMAGE` and
`RUUVI_IMAGE` override them.

| Variable | Default | Meaning |
| --- | --- | --- |
| `NATS_GATEWAY_PASS` | random | MQTT password of the gateway, user `gateway` |
| `NATS_BACKEND_PASS` | random | NATS password of the backend, user `backend` |
| `NATS_CLOUD_PASS` | random | NATS password of the Ruuvi Cloud importer, user `cloud` |
| `MQTT_TLS`, `MQTT_PORT`, `MQTT_TLS_ADDRESS` | off, `1883` | [MQTT over TLS](#mqtt-over-tls); change them with `--mqtt-tls` and `--mqtt-tls-off` |
| `CLOUD_SENSORS` | all | Import only these sensors: comma-separated MAC addresses |
| `CLOUD_INTERVAL_MINUTES` | `60` | How often to look for gaps (15 to 1440) |
| `JETSTREAM_MAX_FILE_STORE` | `200G` | Disk JetStream may use in total |
| `JETSTREAM_MAX_BYTES` | `-1` | Cap for the `RUUVI` stream in bytes (-1 = none) |
| `JETSTREAM_MAX_AGE_DAYS` | `1095` | Days of messages kept in the stream (0 = forever) |
| `RETENTION_DAYS` | `1095` | Days of readings kept in Edgewit (1 to 3650) |
| `ADMIN_PASSWORD` | set by the installer or wizard | Sign in behind the gear button to name and tag sensors, name and resolve events and set the alert address; empty turns the sign-in off |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `MAIL_FROM` | none, `587`, none, the user | The mail server for [alert mail](#alerts); set them with `--mail`. The password is `secrets/smtp_password` |
| `DASHBOARD_URL` | set by `--mail` | The dashboard's address, for links in alert mail |
| `WEB_PORT` | `80` | The dashboard's port on the host (`443` with HTTPS); an `.env` from before this setting keeps `3000` |
| `WEB_HTTPS` | asked by the installer or wizard | `true`: HTTPS with a self-signed certificate, and HTTP sends you to it |
| `WEB_HOSTNAME` | the host's name and address | Extra comma-separated names or addresses for the certificate |

Edgewit's admin password is in `secrets/edgewit_token`. Edgewit has no
published port: only the app talks to it.

**HTTPS.** The installer asks once whether to serve the dashboard over
HTTPS. On yes it sets `WEB_HTTPS=true`, `WEB_PORT=443` and
`COMPOSE_FILE=docker-compose.yml:docker-compose.https.yml` (which adds port
80). On its first start the app then creates a self-signed certificate in its
`web_certs` volume (`/app/certs`), valid for 10 years, serves
`https://<pi-address>` and answers plain HTTP with a redirect there. Your
browser warns about the certificate once. To use your own certificate, put
`web-server.crt` and `web-server.key` in that volume and restart the app. To
switch HTTPS on or off later, change `WEB_HTTPS` in `.env` (and delete the
`WEB_HTTPS` line to be asked again) and run the installer again.

## Development

### Run from a clone

The manual way, for development or to see each step. It needs Docker with the
Compose plugin.

```bash
git clone https://github.com/viljami/ruuvi-home-lite.git
cd ruuvi-home-lite
make up         # creates .env and secrets/, pulls the published images, starts
make up-local   # the same, but builds the app image from this checkout
make status     # containers and /api/health
```

| Command | What it does |
| --- | --- |
| `make up` / `make up-local` / `make down` | Start or stop NATS, Edgewit and the app. Data volumes are kept. |
| `make logs` | Follow the logs |
| `make status` | Containers and `GET /api/health`: Edgewit and NATS health, ingest counters and consumer lag |
| `make reindex` | Rebuild Edgewit from the stream |

A clone and the installer use the same Docker project name, so they share data
volumes; run only one of them on a machine.

### Build and test

```bash
npm install
make build
make test               # unit tests
make test-integration   # real NATS and Edgewit; see packages/backend/tests-integration/README.md
make dev                # watch mode
```

`scripts/simulate-home.mjs` plays a Ruuvi Gateway for a made-up home (an
outdoor sensor, a sauna, a fridge, a Ruuvi Air, a low battery, a sensor the
gateway barely hears): a few days of past readings over MQTT, then live. Use
it against a development stack only.

| Package | Contents |
| --- | --- |
| `packages/backend` | NATS ingester, Edgewit queries, the rollup job's keeper, WebSocket and HTTP server, `reindex` CLI |
| `packages/frontend` | Dashboard: custom elements and a canvas chart |
| `packages/shared` | Types for sensor data and WebSocket messages, and what is worked out from a reading (dew point, air quality score) |
| `install.sh` | The installer; `scripts/e2e-install.sh` tests it end to end |

### CI and releases

[`ci.yml`](.github/workflows/ci.yml) runs the unit and integration tests,
builds the image natively on arm64 and amd64, runs the installer end to end
with it on both, and then publishes `ghcr.io/viljami/ruuvi-home-lite`:

| Event | Image tags |
| --- | --- |
| Push to `main` | `main`, `sha-<commit>` |
| Tag `v1.2.3` | `1.2.3`, `1.2`, `latest` |

The installer installs the newest GitHub release, or `main` while there is
none. To release: tag `vX.Y.Z` on `main`, push the tag, then create a GitHub
release from it.

Edgewit gaps found while building this are listed in
[`docs/edgewit-findings.md`](docs/edgewit-findings.md).
