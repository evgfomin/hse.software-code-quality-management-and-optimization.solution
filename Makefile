COMPOSE = docker compose -f compose.yaml -f compose.dev.yaml
API = $(COMPOSE) run --rm --no-deps -T api
WEB = $(COMPOSE) run --rm --no-deps -T web
PYTHON_PATHS = app tests migrations

.PHONY: dev down build hooks format format-check format-check-api format-check-web \
        lint lint-api lint-web typecheck check-api check-web test coverage \
        coverage-unit coverage-api coverage-web mutation-api verify

dev:
	$(COMPOSE) up --build --renew-anon-volumes

down:
	$(COMPOSE) down

build:
	$(COMPOSE) build api web

hooks:
	git config --local core.hooksPath .githooks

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

coverage-unit:
	$(API) python -m pytest tests/unit --cov=app.boards --cov=app.invitations \
		--cov-branch --cov-fail-under=60 --cov-report=term-missing --cov-report=xml:coverage-unit.xml

coverage-api:
	$(API) python -m pytest --cov=app --cov-branch --cov-report=term-missing --cov-report=xml:coverage.xml

coverage-web:
	$(WEB) npm run test:coverage

coverage: coverage-unit coverage-api coverage-web

mutation-api:
	$(API) python tests/run_mutation.py

verify: format-check lint typecheck coverage
