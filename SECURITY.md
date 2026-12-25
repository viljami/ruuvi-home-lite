# Security Policy

## Reporting Security Vulnerabilities

If you discover a security vulnerability in Ruuvi Home Lite, please report it responsibly:

1. **Do not** create a public GitHub issue.
2. Report it privately: on GitHub, open the repository's Security tab and
   choose "Report a vulnerability", or contact the maintainer (viljami on
   GitHub).
3. Include steps to reproduce the issue.
4. Allow reasonable time for a fix before public disclosure.

## Security Features

### Authentication & Authorization

- **NATS users**: the Ruuvi Gateway signs in as `gateway` and may only publish
  `ruuvi.>` over MQTT. The backend signs in as `backend` and may only use the
  JetStream API and the `ruuvi_sensor_names` bucket
  (`deploy/nats/nats.conf`).
- **Edgewit users and roles**: Edgewit 3 requires a user on every request.
  Its first start creates the user `admin` with the password in
  `secrets/edgewit_token`, and the backend signs in as `admin`. Edgewit
  publishes no port.
- **Admin password**: renaming sensors in the dashboard needs `ADMIN_PASSWORD`,
  which the installer and the balena wizard ask for (or make at random). A
  login lasts 24 hours. The password crosses the LAN in clear text unless the
  dashboard serves HTTPS.

### Password Security

- **Random secrets**: the installer (`scripts/setup.sh`, also run by
  `make setup`) generates passwords and the Edgewit admin password of 48 random hex
  characters after a letter, from the system's random source.
- **Secure storage**: `.env` is 600 and `secrets/` is 700, and both are
  git-ignored. The password file inside is 644 because Edgewit and the app read
  it as their own non-root users; the directory keeps other host users out.
- **No hardcoded credentials**: secrets come from the environment or from
  `*_FILE` paths at runtime. Test values are obviously fake (`test-token`,
  `changeme`).
- **Rotation**: put a new value in `.env` (a letter, then letters and
  digits), then run the installer again (or `make up`) to restart with it.
  Edgewit reads its admin password only on its first start: change it with
  Edgewit's `PUT /_plugins/_security/api/account`, then write the new one to
  `secrets/edgewit_token` and restart. After changing
  `NATS_GATEWAY_PASS`, type the new password into the gateway. On balena,
  change the service variables instead; the services restart by
  themselves.

### Network Security

- **Local network only**: designed for a trusted LAN, never internet-facing.
- **Open ports**: MQTT 1883 (8883 with TLS) for the gateway and the dashboard on `WEB_PORT` (80 by default; 80, 443 and 3000 on balena). NATS
  client and monitoring ports and Edgewit stay on the Docker network.
- **MQTT encryption**: plain MQTT by default. The installer and the balena
  wizard ask about MQTT over TLS, and `--mqtt-tls` switches it on later (see
  "MQTT over TLS" in the README). It replaces plain MQTT. The private key
  stays in `mqtt-tls/` (600), or in a service variable on balena. Change
  `NATS_GATEWAY_PASS` after switching on if someone may have read it before.
- **HTTPS**: optional. The installer and the balena wizard ask; with
  `WEB_HTTPS=true` the app creates a self-signed certificate (kept in its
  `web_certs` volume), serves HTTPS and sends plain HTTP to it. Your own
  `web-server.crt` and `web-server.key` in that volume are used instead.

### Data Privacy

- **Minimal data exposure**: the WebSocket API exposes sensor readings and
  names only.
- **Local storage**: readings stay on this machine, in the JetStream stream
  and in Edgewit.
- **No cloud dependencies**: the system runs entirely offline.
- **Data retention**: 3 years by default in both stores (`RETENTION_DAYS`,
  `JETSTREAM_MAX_AGE_DAYS`).

## Security Considerations

### Known Limitations

- **Unencrypted MQTT by default**: the gateway's password and readings cross
  the LAN in clear text unless MQTT over TLS is set up.
- **Local network trust**: the system assumes a trusted local network.
- **No user management**: a single admin password for renaming sensors.

### Production Deployment

#### Required Security Measures

1. **Unique credentials**: every install generates its own. Never reuse
   `.env` between installs.
2. **File permissions**: keep `.env` at 600 and `secrets/` at 700.
3. **Regular updates**: run the installer again to move to the newest
   release; keep dependencies updated (`npm audit`).
4. **Network isolation**: deploy on an isolated or trusted network segment.

#### Recommended Security Measures

1. **Firewall**: allow MQTT (1883, or 8883 with TLS) only from the gateway, and the dashboard
   (`WEB_PORT`) only from the LAN.
2. **Log monitoring**: watch `make logs` for rejected or dropped messages.
3. **System updates**: keep the OS, Docker and the images updated.

### Environment Variables

Never commit the following files to version control:
- `.env`: NATS passwords and settings
- `secrets/`: the Edgewit admin password
- `*.key`: private keys for TLS certificates

CI runs [gitleaks](https://github.com/gitleaks/gitleaks) over the whole git
history on every pull request and push, and nothing is published while it
finds a secret. If it does, rotate the secret first: removing it from the
history does not make it secret again.

### Dependencies

This project uses few runtime dependencies to keep the attack surface small:
- `@nats-io/transport-node`, `@nats-io/jetstream`, `@nats-io/kv`: NATS client
- `express` and `cors`: HTTP server
- `ws`: WebSocket server
- `winston`: logging

The dashboard has no runtime dependencies beyond the shared types.

Run `npm audit` regularly to check for known vulnerabilities in dependencies.

## Compliance

### GDPR Considerations

- **Local Processing**: All data processed locally, no third-party data sharing
- **User Control**: Users have full control over their sensor data
- **Data Portability**: Edgewit answers the OpenSearch search API, and the
  stream can be read with any NATS client
- **Right to Erasure**: `install.sh --uninstall --purge` deletes all
  collected data (in a clone: `make down`, then remove the data volumes)

### Data Minimization

- Sensor readings and MAC addresses only; no personal information
- Configurable retention in both stores (`RETENTION_DAYS`,
  `JETSTREAM_MAX_AGE_DAYS`)

## Security Updates

Security updates will be published as GitHub releases with clear changelog entries. 
Monitor the repository for security-related updates and apply them promptly.

For questions about security practices or to suggest improvements, please open a GitHub issue with the "security" label.