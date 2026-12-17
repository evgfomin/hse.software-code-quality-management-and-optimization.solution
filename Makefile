COMPOSE = docker compose -f compose.yaml -f compose.dev.yaml
API = $(COMPOSE) run --rm --no-deps -T api
PYTHON_PATHS = app tests migrations

format-check-api:
	$(API) black --check $(PYTHON_PATHS)

lint-api:
	$(API) pylint $(PYTHON_PATHS)

check-api: format-check-api lint-api
