# NATS with the repository's config baked in: balenaCloud allows no bind
# mounts. the .conf files are copies of deploy/nats/ and this tag matches
# docker-compose.yml; scripts/check-balena.sh fails CI when either drifts.
FROM nats:2.15.4-alpine
COPY nats.conf nats-tls.conf start.sh /etc/nats/
CMD ["/bin/sh", "/etc/nats/start.sh"]
