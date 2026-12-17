# NATS with the repository's config baked in: balenaCloud allows no bind
# mounts. nats.conf is a copy of deploy/nats/nats.conf and this tag matches
# docker-compose.yml; scripts/check-balena.sh fails CI when either drifts.
FROM nats:2.12.15-alpine
COPY nats.conf /etc/nats/nats.conf
CMD ["-c", "/etc/nats/nats.conf"]
