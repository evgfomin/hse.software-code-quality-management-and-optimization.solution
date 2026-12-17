COMPOSE = docker compose -f compose.yaml -f compose.dev.yaml
API = $(COMPOSE) run --rm --no-deps -T api
WEB = $(COMPOSE) run --rm --no-deps -T web
PYTHON_PATHS = app tests migrations

dev:
	$(COMPOSE) up --build --renew-anon-volumes

down:
	$(COMPOSE) down

build:
	$(COMPOSE) build api web

format:
	$(API) black $(PYTHON_PATHS)
	$(WEB) npm run format

format-check: format-check-api format-check-web

format-check-api:
	$(API) black --check $(PYTHON_PATHS)

format-check-web:
	$(WEB) npm run format:check

lint: lint-api lint-web

lint-api:
	$(API) pylint $(PYTHON_PATHS)

lint-web:
	$(WEB) npm run lint

typecheck:
	$(WEB) npm run typecheck

check-api: format-check-api lint-api
check-web: format-check-web lint-web typecheck

test:
	$(API) python -m pytest
	$(WEB) npm test
