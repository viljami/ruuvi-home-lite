#!/usr/bin/env sh
# balena/ repeats two things balenaCloud cannot take from the repository's
# compose setup: the NATS configs (no bind mounts) and the NATS image tag. It
# also keeps the Edgewit image the same in both. Fails on any drift.
set -eu
cd "$(dirname "$0")/.."

for conf in nats.conf nats-tls.conf; do
  cmp -s "deploy/nats/$conf" "balena/nats/$conf" ||
    { echo "balena/nats/$conf differs from deploy/nats/$conf: copy it" >&2; exit 1; }
done

compose_tag="$(sed -n 's/^ *image: \(nats:.*\)$/\1/p' docker-compose.yml)"
balena_tag="$(sed -n 's/^FROM \(nats:.*\)$/\1/p' balena/nats/Dockerfile)"
[ -n "$compose_tag" ] && [ "$compose_tag" = "$balena_tag" ] ||
  { echo "balena/nats/Dockerfile uses $balena_tag, docker-compose.yml $compose_tag" >&2; exit 1; }
# shellcheck disable=SC2016 # a literal ${...} in the compose file
compose_edgewit="$(sed -n 's/^ *image: ${EDGEWIT_IMAGE:-\(.*\)}$/\1/p' docker-compose.yml)"
balena_edgewit="$(sed -n 's/^ *image: \(ghcr.io\/viljami\/edgewit:.*\)$/\1/p' balena/docker-compose.yml)"
[ -n "$compose_edgewit" ] && [ "$compose_edgewit" = "$balena_edgewit" ] ||
  { echo "balena/docker-compose.yml uses $balena_edgewit, docker-compose.yml $compose_edgewit" >&2; exit 1; }
echo "balena/ matches the NATS configs, the NATS image and the Edgewit image"
