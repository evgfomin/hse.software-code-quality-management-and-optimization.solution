from contextlib import closing
from io import StringIO
from pathlib import Path
from types import SimpleNamespace

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from pydantic import ValidationError
from sqlalchemy import inspect, make_url, select

from app import db
from app.models import User
from app.schemas import CardInput, Credentials, username_key


@pytest.mark.parametrize(
    "value, normalized",
    [
        ("Ａlice", "alice"),
        ("МАША", "маша"),
        ("Straße", "strasse"),
    ],
)
def test_normalized_username(value, normalized):
    assert username_key(value) == normalized


def test_schemas_trim_titles_and_usernames_without_changing_passwords():
    credentials = Credentials(username="  Мария-1  ", password="  pass word  ")
    assert credentials.username == "Мария-1"
    assert credentials.password == "  pass word  "
    card = CardInput(title="  Задача  ", description="  Описание\n  ")
    assert card.title == "Задача"
    assert card.description == "  Описание\n  "
    assert card.assignee_id is None


@pytest.mark.parametrize(
    "fields",
    [
        {"title": "  "},
        {"title": "x" * 161},
        {"title": "Задача", "description": "d" * 10001},
        {"title": "Задача", "assignee_id": "not-a-uuid"},
    ],
)
def test_card_schema_rejects_invalid_fields(fields):
    with pytest.raises(ValidationError):
        CardInput(**fields)


def test_migration_creates_the_model_schema_and_can_be_reversed(engine, monkeypatch):
    monkeypatch.setattr(db, "engine", engine)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(config, "head")
    with engine.connect() as connection:
        context = MigrationContext.configure(connection)
        assert context.get_current_revision() == "0001_initial"
        assert compare_metadata(context, db.Base.metadata) == []
    command.downgrade(config, "base")
    assert set(inspect(engine).get_table_names()) <= {"alembic_version"}


def test_offline_migration_compiles_postgresql_constraints(monkeypatch):
    buffer = StringIO()
    url = make_url("postgresql+psycopg://kanban@db/kanban")
    monkeypatch.setattr(db, "engine", SimpleNamespace(url=url))
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"), output_buffer=buffer)
    command.upgrade(config, "head", sql=True)
    statements = buffer.getvalue()
    assert "FOREIGN KEY(board_id, assignee_id) REFERENCES board_members" in statements
    assert "CREATE UNIQUE INDEX uq_pending_invitation" in statements
    assert "WHERE status = 'pending'" in statements


def test_database_dependency_rolls_back_an_uncommitted_session(sessions, monkeypatch):
    monkeypatch.setattr(db, "SessionLocal", sessions)
    with closing(db.get_db()) as dependency:
        session = next(dependency)
        session.add(User(username="Test", username_key="test", password_hash="fixture"))
        session.flush()
        assert session.scalar(select(User)).username == "Test"
    with sessions() as session:
        assert session.scalar(select(User)) is None
