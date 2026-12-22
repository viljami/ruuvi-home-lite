# NATS with the repository's config baked in: balenaCloud allows no bind
# mounts. nats.conf is a copy of deploy/nats/nats.conf and this tag matches
# docker-compose.yml; scripts/check-balena.sh fails CI when either drifts.
FROM nats:2.12.15-alpine
COPY nats.conf /etc/nats/nats.conf
# NATS refuses to start while a variable of its config is unset. A fleet from
# before NATS_CLOUD_PASS gets a random one, which lets nobody in, until
# balena/setup.sh sets it.
CMD ["/bin/sh", "-c", "export NATS_CLOUD_PASS=\"${NATS_CLOUD_PASS:-k$(od -An -N24 -tx1 /dev/urandom | tr -d ' \\n')}\"; exec nats-server -c /etc/nats/nats.conf"]
