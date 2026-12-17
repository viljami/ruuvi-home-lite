# Nginx in front of the dashboard

Optional. Use it to reach the dashboard at a local name, such as
`https://subdomain.local.network`, instead of the Pi's address. The app can
serve HTTPS by itself too (README, "HTTPS"), so you only need this for the
name or for Nginx's own TLS. It is for the Docker install; on balenaCloud the
device runs only the containers in `balena/`.

## Setup

1. Nginx takes ports 80 and 443, so move the dashboard to another port: set
   `WEB_PORT=3000` in `/opt/ruuvi-home-lite/.env` and run
   `sudo bash /opt/ruuvi-home-lite/install.sh` to restart it.
2. Run the script from a clone of this repository:

   ```bash
   sudo bash nginx/install-nginx.sh
   ```

   It installs Nginx if needed, asks whether to use HTTPS (it then makes a
   self-signed certificate valid for 10 years in `/etc/nginx/ssl/`), asks for
   the app's address and port (`127.0.0.1` and `3000` when Nginx runs on the
   Pi) and whether the app itself serves HTTPS (no, unless you gave it
   certificates), then enables the site and restarts Nginx.
3. Make the name point at the Pi: add `subdomain.local.network` to your
   router's local DNS, or add `<pi-address> subdomain.local.network` to the
   hosts file of each device (`/etc/hosts`, or
   `C:\Windows\System32\drivers\etc\hosts` on Windows).

Browsers warn about a self-signed certificate until you trust it on each
device.

## Files

| File | What it is |
| --- | --- |
| `install-nginx.sh` | The setup script above |
| `subdomain.local.network.conf` | HTTP site |
| `subdomain.local.network-https.conf` | HTTPS site; HTTP redirects to it |

Both sites pass the WebSocket the dashboard uses for live updates. To use
another name, replace `subdomain.local.network` in the files and the script.

## Troubleshooting

```bash
sudo nginx -t                                   # check the configuration
sudo tail -f /var/log/nginx/subdomain.local.network.error.log
curl -I http://127.0.0.1:3000                   # is the app answering?
```
