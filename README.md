# Ruuvi Home Lite

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js CI](https://img.shields.io/badge/Node.js-22+-green.svg)](https://nodejs.org/)

Minimal Ruuvi sensor data visualization with real-time graphs. A lightweight, self-hosted solution for monitoring RuuviTag sensors via Ruuvi Gateway with secure MQTT communication. AI co-coded for robust architecture and security.

![Ruuvi Home Lite Dashboard](docs/assets/images/screenshot-dark.png)

## ⚠️ Security Notice

**This project is designed for local network deployment only. Never expose to the internet without proper security hardening.**

See [`SECURITY.md`](SECURITY.md) for complete security documentation and best practices.

## ✨ Features

- 🔐 **Secure MQTT broker** with TLS 1.2+ encryption
- 📊 **Real-time visualization** with WebSocket updates
- 🗄️ **Local SQLite storage** (no cloud dependencies)
- 📱 **Progressive Web App** with offline support
- 🌙 **Dark mode interface** (system-matching design)
- ⏰ **Flexible time ranges** (day/week/month/year)
- 🐳 **Docker support** for containerized deployment

## 🚀 Quick Start

### Interactive Setup (Recommended)

```bash
git clone https://github.com/your-username/ruuvi-home-lite.git
cd ruuvi-home-lite
make launcher    # Interactive menu with all options
```

### Direct Commands

```bash
# Native Deployment (Raspberry Pi)
make setup && make start

# Docker Deployment
make setup-docker && make docker-secure

# Development
make dev

# Set up Nginx subdomain (optional)
cd nginx && sudo ./install-nginx.sh
```

## 🧪 NATS JetStream + Edgewit pipeline (preview)

An alternative to Mosquitto + SQLite: the Ruuvi Gateway publishes over MQTT to
[NATS](https://nats.io)' built-in MQTT listener, a JetStream stream keeps every
message durably, and the backend ingests it into
[Edgewit](https://github.com/viljami/edgewit). The dashboard is unchanged.

```bash
make edgewit-up   # creates secrets/ and .env.edgewit on first run, then starts nats, edgewit and the app
```

Point the gateway's MQTT settings at this host, port 1883, user `gateway`,
password `NATS_GATEWAY_PASS` from `.env.edgewit`, topic prefix `ruuvi`.

| Setting (`.env.edgewit`) | Default | Meaning |
| --- | --- | --- |
| `RETENTION_MONTHS` | `36` | Months of readings kept in Edgewit (monthly indices) |
| `JETSTREAM_MAX_AGE_DAYS` | `1095` | Days of raw gateway messages kept in JetStream (0 = forever) |
| `JETSTREAM_MAX_FILE_STORE` | `50G` | Disk JetStream may use; oldest messages are dropped first |
| `SAMPLE_SECONDS` | `10` | At most one stored reading per tag per window (0 = every advert) |

- A message is acknowledged only after Edgewit has stored it, and each reading
  has a deterministic id, so restarts and duplicate gateways never lose or
  double readings.
- Copy existing SQLite history: `DB_PATH=data/ruuvi.db EDGEWIT_URL=... EDGEWIT_TOKEN_FILE=secrets/edgewit_token npm run backfill:edgewit --workspace=@ruuvi-home/backend` (safe to re-run; applies the same sampling and retention).
- Status: `GET /api/health` (Edgewit health, ingest counters, consumer lag).
- `STORAGE=sqlite` (the default) keeps the original Mosquitto + SQLite pipeline.

## 🌐 Access Options

- **Direct Access**: `http://your-host-ip:3000` or `https://your-host-ip:3000` (if TLS enabled)
- **Subdomain Access**: Use the included Nginx configuration for `subdomain.local.network`

## 🛠️ Available Commands

- `make launcher` - Interactive menu with all options
- `make help` - Show all available make targets
- `make setup/setup-docker` - Environment setup
- `make start/docker-secure` - Production deployment
- `make dev` - Development mode
- `make cleanup` - Interactive removal
- `make docker-status` - Check Docker deployment
- `scripts/troubleshoot-mosquitto.sh` - MQTT diagnostics
