.PHONY: help setup up up-local down logs status reindex dev build test test-integration type-check lint clean

DOCKER_COMPOSE := $(shell if docker compose version >/dev/null 2>&1; then echo "docker compose"; else echo "docker-compose"; fi)
# The dashboard's host port: WEB_PORT in .env, 3000 for an .env older than it.
WEB_PORT = $(or $(shell sed -n 's/^WEB_PORT=//p' .env 2>/dev/null | tail -n 1),3000)

help:
	@echo "Ruuvi Home Lite: Ruuvi Gateway -> NATS JetStream -> Edgewit -> dashboard"
	@echo ""
	@echo "  setup             Create secrets and .env (never overwrites)"
	@echo "  up                Pull the published images and start everything"
	@echo "  up-local          Same, but build the app image from this checkout"
	@echo "  down              Stop everything (data volumes are kept)"
	@echo "  logs              Follow the logs"
	@echo "  status            Containers and the app's health"
	@echo "  reindex           Rebuild Edgewit by replaying the JetStream stream"
	@echo ""
	@echo "  dev               Run the packages locally in watch mode"
	@echo "  build             Build all packages"
	@echo "  test              Unit tests"
	@echo "  test-integration  Tests against a real NATS and Edgewit"
	@echo "  type-check        TypeScript checks"
	@echo "  lint              ESLint"
	@echo "  clean             Remove build output"

setup:
	@./scripts/setup.sh

up: setup
	@$(DOCKER_COMPOSE) pull
	@$(DOCKER_COMPOSE) up -d
	@echo "Dashboard on port $(WEB_PORT). Point the Ruuvi Gateway's MQTT at this host, port $(or $(shell sed -n 's/^MQTT_PORT=//p' .env 2>/dev/null | tail -n 1),1883)."

up-local: setup
	@GIT_COMMIT="$$(git describe --always --dirty --abbrev=7 --exclude='*' 2>/dev/null)" \
		$(DOCKER_COMPOSE) -f docker-compose.yml -f docker-compose.build.yml up --build -d

down:
	@$(DOCKER_COMPOSE) down

logs:
	@$(DOCKER_COMPOSE) logs --tail=50 -f

status:
	@$(DOCKER_COMPOSE) ps
	@curl -fsk https://localhost:$(WEB_PORT)/api/health 2>/dev/null || curl -fs http://localhost:$(WEB_PORT)/api/health || echo "App not answering on port $(WEB_PORT)"
	@echo

# Edgewit holds only data rebuilt from the stream. Stop the app, delete the
# readings and rollup indices and the ingest consumer, then start the app:
# it replays the whole stream. Sensor names are kept (they live in NATS).
reindex:
	@$(DOCKER_COMPOSE) stop ruuvi-app
	@$(DOCKER_COMPOSE) run --rm --no-deps ruuvi-app node cli/reindex.js
	@$(DOCKER_COMPOSE) start ruuvi-app

dev:
	@npm run dev

build:
	@npm run build

test:
	@npm run test

# Needs a running NATS and Edgewit; see packages/backend/tests-integration/README.md
test-integration:
	@npm run test:integration --workspace=@ruuvi-home/backend

type-check:
	@npm run type-check

lint:
	@npm run lint

clean:
	@npm run clean
