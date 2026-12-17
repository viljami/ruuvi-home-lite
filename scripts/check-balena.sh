#!/usr/bin/env sh
# balena/ repeats two things balenaCloud cannot take from the repository's
# compose setup: the NATS config (no bind mounts) and the NATS image tag. Fails
# when either has drifted from the original.
set -eu
cd "$(dirname "$0")/.."

cmp -s deploy/nats/nats.conf balena/nats/nats.conf ||
  { echo "balena/nats/nats.conf differs from deploy/nats/nats.conf: copy it" >&2; exit 1; }

compose_tag="$(sed -n 's/^ *image: \(nats:.*\)$/\1/p' docker-compose.yml)"
balena_tag="$(sed -n 's/^FROM \(nats:.*\)$/\1/p' balena/nats/Dockerfile)"
[ -n "$compose_tag" ] && [ "$compose_tag" = "$balena_tag" ] ||
  { echo "balena/nats/Dockerfile uses $balena_tag, docker-compose.yml $compose_tag" >&2; exit 1; }
echo "balena/ matches the NATS config and image"
