from datetime import timedelta
from hashlib import sha256
from uuid import UUID, uuid4

import pytest
from argon2 import PasswordHasher
from sqlalchemy import select

from app import auth
from app.db import utcnow
from app.models import LoginSession, User

from conftest import TEST_ORIGIN, TEST_PASSWORD, login_as


def test_registration_creates_hashed_password_and_session(client, sessions):
    response = client.post(
        "/api/auth/register",
        json={
            "username": "  Мария_1  ",
            "password": TEST_PASSWORD,
        },
    )
    assert response.status_code == 201
    account = response.json()
    assert account == {"id": account["id"], "username": "Мария_1", "allow_invites": True}
    cookie = response.headers["Set-Cookie"].lower()
    assert "httponly" in cookie
    assert "samesite=lax" in cookie
    token = response.cookies[auth.COOKIE_NAME]

    with sessions() as db:
        user = db.get(User, UUID(account["id"]))
        assert user.password_hash != TEST_PASSWORD
        assert auth.hasher.verify(user.password_hash, TEST_PASSWORD)
        login = db.scalar(select(LoginSession))
        assert login.user_id == user.id
        assert login.token_hash == sha256(token.encode()).hexdigest()

    assert client.get("/api/account").json() == account


def test_duplicate_username_uses_case_and_unicode_normalization(new_user, client):
    _viewer, account = new_user("Alice")
    duplicate = client.post(
        "/api/auth/register",
        json={
            "username": "ＡＬＩＣＥ",
            "password": TEST_PASSWORD,
        },
    )
    assert duplicate.status_code == 409
    assert client.get("/api/account").status_code == 401
    login = client.post("/api/auth/login", json={"username": "alice", "password": TEST_PASSWORD})
    assert login.status_code == 200
    assert login.json() == account


@pytest.mark.parametrize(
    "username,password",
    [
        ("ab", TEST_PASSWORD),
        ("имя с пробелами", TEST_PASSWORD),
        ("student", "short"),
        ("x" * 33, TEST_PASSWORD),
        ("ﷺ" * 32, TEST_PASSWORD),
    ],
)
def test_invalid_credentials_omit_submitted_password(client, username, password):
    response = client.post("/api/auth/register", json={"username": username, "password": password})
    assert response.status_code == 422
    assert set(response.json()) == {"detail"}
    assert password not in response.text


def test_invalid_password_and_unknown_user_have_same_error(client, new_user):
    new_user("known")
    wrong = client.post("/api/auth/login", json={"username": "known", "password": "wrong-password"})
    unknown = client.post(
        "/api/auth/login", json={"username": "unknown", "password": TEST_PASSWORD}
    )
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert auth.COOKIE_NAME not in client.cookies


def test_login_rehashes_password_and_rotates_cookie(owner, sessions, client):
    logged_in, account = owner
    initial_token = logged_in.cookies[auth.COOKIE_NAME]
    with sessions() as db:
        user = db.get(User, UUID(account["id"]))
        user.password_hash = PasswordHasher(time_cost=1, memory_cost=512, parallelism=1).hash(
            TEST_PASSWORD
        )
        db.commit()
        assert auth.hasher.check_needs_rehash(user.password_hash)

    response = logged_in.post(
        "/api/auth/login", json={"username": "OWNER", "password": TEST_PASSWORD}
    )
    assert response.status_code == 200
    assert logged_in.cookies[auth.COOKIE_NAME] != initial_token
    assert (
        client.get(
            "/api/account", headers={"Cookie": f"{auth.COOKIE_NAME}={initial_token}"}
        ).status_code
        == 401
    )
    with sessions() as db:
        user = db.get(User, UUID(account["id"]))
        assert not auth.hasher.check_needs_rehash(user.password_hash)


def test_logout_revokes_the_token(owner, client):
    logged_in, _account = owner
    token = logged_in.cookies[auth.COOKIE_NAME]
    assert logged_in.post("/api/auth/logout").status_code == 204
    assert auth.COOKIE_NAME not in logged_in.cookies
    assert (
        client.get("/api/account", headers={"Cookie": f"{auth.COOKIE_NAME}={token}"}).status_code
        == 401
    )
    assert logged_in.post("/api/auth/logout").status_code == 204


def test_expired_session_is_rejected_and_cleaned_on_login(owner, sessions):
    viewer, account = owner
    token_hash = sha256(viewer.cookies[auth.COOKIE_NAME].encode()).hexdigest()
    with sessions() as db:
        login = db.get(LoginSession, token_hash)
        login.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()

    assert viewer.get("/api/account").status_code == 401
    login_as(viewer, account)
    with sessions() as db:
        assert db.get(LoginSession, token_hash) is None


def test_https_session_uses_secure_cookie(browser, monkeypatch):
    monkeypatch.setattr(auth, "APP_ORIGIN", "https://kanban.example")
    client = browser("https://kanban.example")
    response = client.post(
        "/api/auth/register", json={"username": "secure", "password": TEST_PASSWORD}
    )
    assert response.status_code == 201
    assert "secure" in response.headers["set-cookie"].lower()
    assert client.get("/api/account").status_code == 200


def test_health_headers_and_origin_protection(owner):
    client, _account = owner
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok"}
    assert health.headers["cache-control"] == "no-store"
    assert health.headers["x-content-type-options"] == "nosniff"

    for headers in ({"Origin": "http://localhost:9999"}, {"Sec-Fetch-Site": "cross-site"}):
        response = client.patch("/api/account", headers=headers, json={"allow_invites": False})
        assert response.status_code == 403
    assert client.get("/api/account").json()["allow_invites"] is True
    allowed = client.patch(
        "/api/account", headers={"Origin": TEST_ORIGIN}, json={"allow_invites": False}
    )
    assert allowed.status_code == 200
    assert allowed.json()["allow_invites"] is False


@pytest.mark.parametrize(
    "method,path",
    [
        ("GET", "/api/account"),
        ("PATCH", "/api/account"),
        ("GET", "/api/account/passkeys"),
        ("POST", "/api/account/passkeys/options"),
        ("POST", "/api/account/passkeys"),
        ("DELETE", f"/api/account/passkeys/{uuid4()}"),
        ("GET", "/api/boards"),
        ("POST", "/api/boards"),
        ("GET", "/api/invitations"),
    ],
)
def test_private_endpoints_require_a_session(client, method, path):
    response = client.request(method, path, json={})
    assert response.status_code == 401
