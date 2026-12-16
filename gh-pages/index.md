---
layout: default
---

# Ruuvi Home Lite

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js CI](https://img.shields.io/badge/Node.js-22+-green.svg)](https://nodejs.org/)

A self-hosted dashboard for RuuviTag sensors behind a Ruuvi Gateway. Every gateway message is kept for 3 years in a NATS JetStream stream, every reading is indexed into Edgewit (an OpenSearch-compatible search engine), and the dashboard draws live graphs from Edgewit queries and a WebSocket stream. Built for a Raspberry Pi 5 with an SSD.

![Ruuvi Home Lite Dashboard](assets/images/screenshot-dark.png)

## Screenshots

<div class="screenshot-gallery">
  <a href="assets/images/screenshot-dark.png" target="_blank">
    <img src="assets/images/screenshot-dark.png" alt="Dark Mode Dashboard" width="30%">
  </a>
  <a href="assets/images/screenshot-light.png" target="_blank">
    <img src="assets/images/screenshot-light.png" alt="Light Mode Dashboard" width="30%">
  </a>
  <a href="assets/images/screenshot-dark-2x-selected-sensors.png" target="_blank">
    <img src="assets/images/screenshot-dark-2x-selected-sensors.png" alt="Selected Sensors View" width="30%">
  </a>
</div>

## ✨ Features

- 📡 **NATS MQTT listener** for the Ruuvi Gateway, with per-user permissions
- 🧾 **Every reading kept** for 3 years in a JetStream stream, the source of truth
- 🔎 **Edgewit search index**, rebuilt from the stream whenever needed
- 📊 **Real-time visualization** with WebSocket updates
- 📱 **Progressive Web App** with offline support
- 🌙 **Dark mode interface** (system-matching design)
- ⏰ **Flexible time ranges** (hour/day/week/month/year)
- 🐳 **Docker support** for containerized deployment

## 🚀 Quick Start

On a Raspberry Pi 5 with 64-bit Raspberry Pi OS and an SSD:

```bash
curl -fsSL https://raw.githubusercontent.com/viljami/ruuvi-home-lite/main/install.sh | sudo bash
```

The installer sets up Docker, passwords and the published images, starts
everything and prints the settings to type into the Ruuvi Gateway. See the
README for upgrades, retention, disk use and the manual install from a clone.

## 🌐 Access Options

- **Direct Access**: `http://your-host-ip:3000` or `https://your-host-ip:3000` (if TLS enabled)
- **Subdomain Access**: Use the included Nginx configuration for `subdomain.local.network`

<div class="github-link">
  <a href="https://github.com/viljami/ruuvi-home-lite" class="btn">View on GitHub</a>
</div>
