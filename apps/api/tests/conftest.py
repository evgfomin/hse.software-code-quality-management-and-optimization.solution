from contextlib import ExitStack
from datetime import UTC, datetime

import pytest
from argon2 import PasswordHasher
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import auth
from app.db import Base, get_db
from app.main import app

TEST_ORIGIN = "http://localhost:8080"
TEST_PASSWORD = "test-password-123"


def api_timestamp(value):
    timestamp = datetime.fromisoformat(value)
    return timestamp.replace(tzinfo=UTC) if timestamp.tzinfo is None else timestamp


def login_as(client, account):
    credentials = {"username": account["username"], "password": TEST_PASSWORD}
    assert client.post("/api/auth/login", json=credentials).status_code == 200


@pytest.fixture(name="engine")
def engine_fixture():
    test_engine = create_engine(
        "sqlite+pysqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(test_engine, "connect")
    def enable_foreign_keys(connection, _record):
        connection.execute("PRAGMA foreign_keys=ON")

    yield test_engine
    test_engine.dispose()


@pytest.fixture(name="sessions")
def sessions_fixture(engine):
    Base.metadata.create_all(engine)
    return sessionmaker(engine, expire_on_commit=False)


@pytest.fixture(name="browser")
def browser_fixture(sessions, monkeypatch):
    def override_db():
        with sessions() as session:
            yield session

    test_hasher = PasswordHasher(time_cost=1, memory_cost=1024, parallelism=1)
    monkeypatch.setattr(auth, "hasher", test_hasher)
    monkeypatch.setattr(auth, "dummy_hash", test_hasher.hash(TEST_PASSWORD + "-dummy"))
    monkeypatch.setattr(auth, "APP_ORIGIN", TEST_ORIGIN)
    monkeypatch.setattr(auth, "RP_ID", "localhost")
    monkeypatch.setitem(app.dependency_overrides, get_db, override_db)

    with ExitStack() as stack:

        def create_browser(base_url=TEST_ORIGIN):
            return stack.enter_context(TestClient(app, base_url=base_url))

        yield create_browser


@pytest.fixture(name="client")
def client_fixture(browser):
    return browser()


@pytest.fixture(name="new_user")
def new_user_fixture(browser):
    def register(username):
        viewer = browser()
        response = viewer.post(
            "/api/auth/register",
            json={
                "username": username,
                "password": TEST_PASSWORD,
            },
        )
        assert response.status_code == 201, response.text
        return viewer, response.json()

    return register


@pytest.fixture(name="owner")
def owner_fixture(new_user):
    return new_user("owner")


@pytest.fixture
def board(owner):
    client, _account = owner
    result = client.post(
        "/api/boards",
        json={
            "title": "План проекта",
            "description": "План работ команды.",
        },
    )
    assert result.status_code == 201, result.text
    url = "/api/boards/" + result.json()["id"]
    response = client.get(url)
    assert response.status_code == 200
    return url, response.json()


@pytest.fixture
def make_card():
    def create(client, board_url, column_id, title="Первая задача", **fields):
        response = client.post(
            f"{board_url}/columns/{column_id}/cards",
            json={"title": title, **fields},
        )
        assert response.status_code == 204, response.text
        detail = client.get(board_url).json()
        column = next(column for column in detail["columns"] if column["id"] == column_id)
        return column["cards"][-1]

    return create
