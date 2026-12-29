---
layout: default
---

A self-hosted dashboard for **RuuviTag** and **Ruuvi Air** sensors behind a Ruuvi Gateway. Temperature, humidity and air quality from every sensor, live and for years back, on one screen in your local network. It runs on a Raspberry Pi 5 with an SSD, installs with one command, and needs no cloud account.

![Ruuvi Home Lite: temperature and humidity of four rooms, with CO₂, PM2.5 and VOC lanes from two Ruuvi Airs](assets/images/screenshot-dark.png)

## Features

- **Every sensor on one chart.** Temperature as solid lines, humidity as dotted lines, and the minimum and maximum of each point as a band. Hour, day, week, month and year views.
- **Ruuvi Air air quality.** CO₂, PM1.0 to PM10, VOC and NOx indices and light, each in its own lane under the temperature lines on the same time axis. Chips in the header, or in a footer on a phone, turn each value on and off. A Ruuvi Air's card turns amber from 1000 ppm CO₂ and red from 1500 ppm.
- **Live.** New readings arrive over a WebSocket as the gateway sends them.
- **Nothing is sampled away.** Every reading is kept for 3 years. The long views read hourly rollups, so a year of data still draws at once.
- **Fills gaps from Ruuvi Cloud, if you want.** Log in once and the history from before the install, and from outages, is copied into your own data. Off by default.
- **Highlight and name sensors.** Click a sensor to bring its lines forward; log in with the admin password to give it a name.
- **Phones too.** The layout fits small screens, follows the system's light or dark mode, and can be added to the home screen.
- **RuuviTag formats 3 and 5, Ruuvi Air formats 6 and E1**, checked against Ruuvi's official test vectors.

## Quick start

You need a Ruuvi Gateway, one or more RuuviTags or Ruuvi Airs, and a Raspberry Pi 5 (any 64-bit Linux with Docker works) with 64-bit Raspberry Pi OS on an SSD of 256 GB or more.

**1. Install.** On the Pi:

```bash
curl -fsSL https://raw.githubusercontent.com/viljami/ruuvi-home-lite/main/install.sh | sudo bash
```

The installer checks the system, installs Docker if you let it, creates random passwords, asks for an admin password (Enter makes one), pulls the published images and starts everything. At the end it prints the dashboard address, the admin password and the gateway settings.

**2. Point the gateway at the Pi.** In the Ruuvi Gateway's web UI, under Cloud options, choose **MQTT**:

| Setting | Value |
| --- | --- |
| Server | the Pi's address |
| Port | `1883` (TCP), or `8883` with [MQTT over TLS](https://github.com/viljami/ruuvi-home-lite#mqtt-over-tls) |
| Username | `gateway` |
| Password | printed by the installer |
| Data format | **Raw** (not Decoded) |
| Sending interval | `0` |

**3. Open the dashboard** at `http://<pi-address>`. Readings show up within seconds.

To upgrade later, run `sudo bash /opt/ruuvi-home-lite/install.sh` again: data and passwords are kept.

### Or with balenaCloud

On a computer with the [balena CLI](https://github.com/balena-io/balena-cli) 22 or newer, in a clone of the repository:

```bash
balena/setup.sh
```

The wizard logs in, lets you pick or create a fleet and move a device into it, pushes the release and sets the passwords. Run it again on the same fleet to update: it only adds settings that are missing and never changes one that is set.

## Screenshots

<div class="screenshot-gallery">
  <a href="assets/images/screenshot-dark.png" target="_blank"><img src="assets/images/screenshot-dark.png" alt="Dark mode, with CO₂, PM2.5 and VOC lanes"></a>
  <a href="assets/images/screenshot-light.png" target="_blank"><img src="assets/images/screenshot-light.png" alt="Light mode"></a>
  <a href="assets/images/screenshot-dark-2x-selected-sensors.png" target="_blank"><img src="assets/images/screenshot-dark-2x-selected-sensors.png" alt="One sensor highlighted"></a>
  <a class="phone" href="assets/images/screenshot-phone.png" target="_blank"><img src="assets/images/screenshot-phone.png" alt="On a phone"></a>
</div>

## How it works

```
Ruuvi Gateway --MQTT--> NATS (port 1883)
                         |  stream RUUVI: every message, 3 years
                         v
                      backend --> Edgewit (search index, hourly rollups)
                         |
                         v
                      dashboard (port 80): queries + live WebSocket
```

- **The stream is the source of truth.** [NATS](https://nats.io) receives the gateway's MQTT messages and JetStream keeps every one of them on disk for 3 years, including the raw Bluetooth payload.
- **Edgewit is the index.** The backend decodes each reading and stores it in [Edgewit](https://github.com/viljami/edgewit), an OpenSearch-compatible search engine built for small devices. The dashboard asks it for averages, minimums and maximums per time bucket.
- **Rebuildable.** Edgewit holds nothing that cannot be rebuilt: `install.sh --reindex` replays the stream into a fresh index, which also picks up readings that a newer version can decode.
- **Nothing acknowledged is lost.** A stream message is acknowledged only after Edgewit has stored its reading, and each reading has a fixed id, so a replay never creates duplicates.

## Good to know

- **Local network only.** Never expose the dashboard or the MQTT port to the internet. See [SECURITY.md](https://github.com/viljami/ruuvi-home-lite/blob/main/SECURITY.md).
- **HTTPS** is one question in the installer and the balena wizard: the app then makes a self-signed certificate, serves `https://<host>` and sends plain HTTP there.
- **Disk:** about 70 GB a year for 20 RuuviTags (stream and index together), so plan on 256 GB for 3 years.
- Settings, retention, disk use, the balena details and development are in the [README](https://github.com/viljami/ruuvi-home-lite#readme).

Source, issues and releases: [github.com/viljami/ruuvi-home-lite](https://github.com/viljami/ruuvi-home-lite). MIT licensed.
