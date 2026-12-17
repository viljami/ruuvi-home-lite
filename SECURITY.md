# Security Policy

## Reporting Security Vulnerabilities

If you discover a security vulnerability in Ruuvi Home Lite, please report it responsibly:

1. **DO NOT** create a public GitHub issue
2. Send an email to the maintainers describing the vulnerability
3. Include steps to reproduce the issue
4. Allow reasonable time for the issue to be addressed before public disclosure

## Security Features

### Authentication & Authorization

- **NATS users**: the Ruuvi Gateway signs in as `gateway` and may only publish
  `ruuvi.>` over MQTT. The backend signs in as `backend` and may only use the
  JetStream API and the `ruuvi_sensor_names` bucket
  (`deploy/nats/nats.conf`).
- **Edgewit token**: Edgewit requires a token on every request. The backend
  reads it from `secrets/edgewit_token`. Edgewit publishes no port.
- **Admin password**: renaming sensors in the dashboard needs `ADMIN_PASSWORD`.

### Password Security

- **Random secrets**: the installer (`scripts/setup.sh`, also run by
  `make setup`) generates passwords and the Edgewit token of 48 random hex
  characters after a letter, from the system's random source.
- **Secure storage**: `.env` is 600 and `secrets/` is 700, and both are
  git-ignored. The token file inside is 644 because Edgewit and the app read
  it as their own non-root users; the directory keeps other host users out.
- **No hardcoded credentials**: secrets come from the environment or from
  `*_FILE` paths at runtime. Test values are obviously fake (`test-token`,
  `changeme`).
- **Rotation**: delete the value from `.env` or `secrets/`, run the installer
  again (or `make setup` and `make up`), then update the gateway's MQTT
  password.

### Network Security

- **Local network only**: designed for a trusted LAN, never internet-facing.
- **Open ports**: MQTT 1883 for the gateway and the dashboard on `WEB_PORT` (80 by default; 80, 443 and 3000 on balena). NATS
  client and monitoring ports and Edgewit stay on the Docker network.
- **MQTT encryption**: plain MQTT by default. The gateway supports MQTT over
  TLS. To use it, add a `tls` block to the NATS `mqtt` listener (see the
  comment in `deploy/nats/nats.conf`).
- **HTTPS**: optional, with `web-server.crt` and `web-server.key` in the app's
  `web_certs` volume, or through the Nginx configuration in `nginx/`.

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

1. **Firewall**: allow MQTT (1883) only from the gateway, and the dashboard
   (`WEB_PORT`) only from the LAN.
2. **Log monitoring**: watch `make logs` for rejected or dropped messages.
3. **System updates**: keep the OS, Docker and the images updated.

### Environment Variables

Never commit the following files to version control:
- `.env`: NATS passwords and settings
- `secrets/`: the Edgewit token
- `*.key`: private keys for TLS certificates
- `logs/`: logs may contain sensitive information

### Dependencies

This project uses few runtime dependencies to keep the attack surface small:
- `@nats-io/transport-node`, `@nats-io/jetstream`, `@nats-io/kv`: NATS client
- `ws`: WebSocket server

Run `npm audit` regularly to check for known vulnerabilities in dependencies.

## Compliance

### GDPR Considerations

- **Local Processing**: All data processed locally, no third-party data sharing
- **User Control**: Users have full control over their sensor data
- **Data Portability**: Edgewit answers the OpenSearch search API, and the
  stream can be read with any NATS client
- **Right to Erasure**: `make down` and removing the `nats_data` and
  `edgewit_data` volumes deletes all collected data

### Data Minimization

- Sensor readings and MAC addresses only; no personal information
- Configurable retention in both stores (`RETENTION_DAYS`,
  `JETSTREAM_MAX_AGE_DAYS`)

## Security Updates

Security updates will be published as GitHub releases with clear changelog entries. 
Monitor the repository for security-related updates and apply them promptly.

## Audit History

- Initial security review: Project inception
- Dependency audit: Run `npm audit` before each release
- Security documentation: Updated with each significant feature addition

For questions about security practices or to suggest improvements, please open a GitHub issue with the "security" label.