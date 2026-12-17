# Kanban

## Запуск

Для запуска из корня проекта потребуется Docker с поддержкой Compose.

```sh
docker compose up --build
```

Откройте [http://localhost:8080](http://localhost:8080). При запуске API применит миграции Alembic. Данные и вложения хранятся в PostgreSQL в томе `postgres_data`.

Для изменения порта скопируйте `.env.example` в `.env` и обновите `APP_PORT` и `APP_ORIGIN` вместе. Для адреса, отличного от `localhost`, вход с ключом доступа требует HTTPS и соответствующего домена в `WEBAUTHN_RP_ID`.

## Работа с доской

- Зарегистрируйтесь по имени пользователя и паролю длиной от 8 символов. В настройках можно добавить ключ доступа для входа через WebAuthn.
- Создайте доску. В ней появятся колонки «К выполнению», «В работе» и «Готово». Можно добавлять и переименовывать колонки, а также удалять пустые.
- Создайте карточку с описанием и назначьте исполнителя из участников доски. Откройте карточку, чтобы добавить файлы размером до 10 МБ каждый, увидеть автора, дату создания и дату последнего изменения.
- Перетаскивайте карточки за ручку или изменяйте статус в поле карточки. Перетаскивание также меняет порядок карточек внутри колонки.
- Отправьте приглашение по имени пользователя. Получатель может принять или отклонить его в разделе «Приглашения». В настройках аккаунта можно отключить новые приглашения.
- Участники могут менять колонки и карточки и приглашать новых участников. Название и описание доски может менять только владелец.

## Структура монорепозитория

| Путь | Содержимое |
| --- | --- |
| `apps/web/` | React, TypeScript, TanStack Query, React Compiler и Vite |
| `apps/api/` | FastAPI, SQLAlchemy, Alembic и WebAuthn |
| `compose.yaml` | Сборка приложения и запуск с PostgreSQL |
| `compose.dev.yaml` | Настройки контейнеров для разработки и проверок |

После запуска [документация API](http://localhost:8080/api/docs) доступна через тот же адрес, что и приложение.

## Разработка и проверки

Для работы из корня проекта нужны Git, Make и Docker с Compose. При первом запуске соберите образы и подключите хук для этого репозитория.

```sh
make build
make hooks
make verify
```

После изменения зависимостей или Dockerfile повторите `make build`. Команда `make dev` запускает отдельное окружение с PostgreSQL, FastAPI и Vite. При редактировании исходников приложение обновляется автоматически. Адрес и порт те же, что при обычном запуске. Для остановки используйте `make down`.

| Команда | Что делает |
| --- | --- |
| `make format` | Форматирует Python с помощью Black, TypeScript и TSX с помощью Prettier |
| `make format-check` | Проверяет форматирование без изменения файлов |
| `make lint` | Запускает Pylint и ESLint |
| `make typecheck` | Проверяет типы TypeScript в приложении и тестах |
| `make test` | Запускает pytest и Vitest |
| `make coverage` | Запускает тесты с отчётами о покрытии |
| `make mutation-api` | Проверяет с помощью mutmut, какие изменения в досках и приглашениях обнаруживают тесты API |
| `make verify` | Проверяет форматирование, код, типы и покрытие |

Перед коммитом [хук](.githooks/pre-commit) проверяет подготовленные к коммиту версии файлов. Для изменений в `apps/api` запускаются Black и Pylint, для `apps/web` — Prettier, ESLint и TypeScript. Ошибка останавливает коммит. Изменения только в документации не запускают проверки.

### GitHub Actions

[CI](.github/workflows/ci.yml) запускается при каждом push и для Pull Request в `main`. Для слияния в `main` нужен Pull Request с успешной проверкой **Quality Gate**.

Команда `make coverage-unit` отдельно запускает [модульные тесты](apps/api/tests/unit) без HTTP и базы данных. Они проверяют правила досок, карточек, вложений и приглашений. Если суммарное покрытие строк и переходов в `app/boards.py` и `app/invitations.py` ниже 60%, проверка завершается с ошибкой.

На странице [запуска CI](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/actions/workflows/ci.yml) доступен архив `quality-reports` с журналом `verify.log` и отчётами. При локальном запуске отчёты сохраняются по тем же путям.

- `apps/api/coverage-unit.xml` — модульные тесты ключевых правил.
- `apps/api/coverage.xml` — все тесты API.
- `apps/web/coverage/index.html` — тесты интерфейса.

### Мутационное тестирование

После `make build` запустите `make mutation-api` из корня проекта. Проверка выполняется отдельно от `make verify` и Quality Gate. Для каждой мутации в `app/boards.py` и `app/invitations.py` mutmut запускает связанные с ней тесты API.

По умолчанию mutmut 3.10 пропускает функции с декораторами. [Скрипт запуска](apps/api/tests/run_mutation.py) создаёт временную копию API и в ней применяет декораторы FastAPI после определения функций. Так в проверку попадают и обработчики запросов. Исходники приложения остаются без изменений.

Итоговые счётчики находятся в `apps/api/mutants/mutmut-cicd-stats.json`. Значение `killed` показывает, сколько изменений обнаружили тесты, `survived` — сколько прошло незамеченными. Чтобы разобрать выжившую мутацию, возьмите её имя из вывода первой команды и подставьте во вторую.

```sh
docker compose -f compose.yaml -f compose.dev.yaml run --rm --no-deps -T api mutmut results
docker compose -f compose.yaml -f compose.dev.yaml run --rm --no-deps -T api mutmut show app.boards.x_member_board__mutmut_1
```

## Тесты без Docker

Тесты API используют отдельную SQLite-базу в памяти. Тесты React работают в jsdom и подменяют HTTP-запросы. Для программной проверки WebAuthn используется сгенерированный ключ. Docker, PostgreSQL и физический ключ для этих тестов не требуются.

Из корня проекта запустите тесты API на Python 3.13.

```sh
cd apps/api
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-test.txt
python -m pytest --cov=app --cov-report=term-missing
```

Для тестов интерфейса используйте Node.js 22.13 или более новую версию ветки 22. Из корня проекта выполните следующие команды.

```sh
cd apps/web
npm ci
npm run test:coverage
```

Команда `npm test` запускает тесты интерфейса без отчёта. HTML-отчёт о покрытии сохраняется в `apps/web/coverage/index.html`.

## Качество кода

В ревью и анализе номера строк относятся к [исходному MVP](https://github.com/evgfomin/hse.software-code-quality-management-and-optimization.solution/tree/mvp) до автоматического форматирования.

- [Ревью MVP](REVIEW.md)
- [Бэклог технического долга](TODO.md)
- [Анализ кода MVP](ANALYSIS.md)
- [Рефакторинг и сравнение метрик](REFACTORING.md)
- [Презентация](docs/Презентация.pptx)
