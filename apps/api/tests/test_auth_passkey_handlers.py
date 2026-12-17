import json
from hashlib import sha256
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import UUID, uuid4

from sqlalchemy import select

from app import auth
from app.db import utcnow
from app.models import Passkey, PasskeyChallenge

from conftest import TEST_ORIGIN, login_as


def store_passkey(sessions, user_id, credential_id):
    with sessions() as db:
        key = Passkey(
            user_id=UUID(user_id),
            credential_id=credential_id,
            public_key=b"stored public key",
            sign_count=2,
        )
        db.add(key)
        db.commit()
        return key


def check_registration_options(viewer, account, sessions, monkeypatch):
    challenge = b"registration challenge"
    options = SimpleNamespace(challenge=challenge)
    generate = Mock(return_value=options)
    serialized = {"challenge": "registration-options"}
    serialize = Mock(return_value=json.dumps(serialized))
    monkeypatch.setattr(auth, "generate_registration_options", generate)
    monkeypatch.setattr(auth, "options_to_json", serialize)

    response = viewer.post("/api/account/passkeys/options")
    assert response.status_code == 200
    registration = response.json()
    assert registration["options"] == serialized
    serialize.assert_called_once_with(options)
    arguments = generate.call_args.kwargs
    assert arguments["rp_id"] == "localhost"
    assert arguments["user_name"] == account["username"]
    assert arguments["user_id"] == UUID(account["id"]).bytes
    assert arguments["authenticator_selection"].resident_key == auth.ResidentKeyRequirement.REQUIRED
    assert (
        arguments["authenticator_selection"].user_verification
        == auth.UserVerificationRequirement.REQUIRED
    )
    assert [item.id for item in arguments["exclude_credentials"]] == [b"existing-key"]

    challenge_id = UUID(registration["challenge_id"])
    with sessions() as db:
        saved = db.get(PasskeyChallenge, challenge_id)
        assert saved.challenge == challenge
        assert saved.purpose == "registration"
        assert saved.session_hash == sha256(viewer.cookies[auth.COOKIE_NAME].encode()).hexdigest()
    return challenge_id, challenge


def check_stored_passkey(sessions, key_id, user_id, challenge_id):
    with sessions() as db:
        stored = db.get(Passkey, UUID(key_id))
        assert stored.user_id == UUID(user_id)
        assert stored.credential_id == b"new-key"
        assert stored.public_key == b"verified public key"
        assert stored.sign_count == 3
        assert db.get(PasskeyChallenge, challenge_id) is None


def test_registration_uses_account_options_and_saves_verified_key(
    owner, new_user, browser, sessions, monkeypatch
):
    viewer, account = owner
    _, other_account = new_user("other")
    store_passkey(sessions, account["id"], b"existing-key")
    store_passkey(sessions, other_account["id"], b"other-users-key")

    verify = Mock(
        return_value=SimpleNamespace(
            credential_id=b"new-key",
            credential_public_key=b"verified public key",
            sign_count=3,
        )
    )
    monkeypatch.setattr(auth, "verify_registration_response", verify)
    challenge_id, challenge = check_registration_options(viewer, account, sessions, monkeypatch)

    credential = {"id": "browser-credential"}
    proof = {"challenge_id": str(challenge_id), "credential": credential}
    another_session = browser()
    login_as(another_session, account)
    assert another_session.post("/api/account/passkeys", json=proof).status_code == 400
    verify.assert_not_called()

    registered = viewer.post("/api/account/passkeys", json=proof)
    assert registered.status_code == 201
    verify.assert_called_once_with(
        credential=credential,
        expected_challenge=challenge,
        expected_rp_id="localhost",
        expected_origin=TEST_ORIGIN,
        require_user_verification=True,
    )
    assert viewer.post("/api/account/passkeys", json=proof).status_code == 400
    assert verify.call_count == 1
    check_stored_passkey(sessions, registered.json()["id"], account["id"], challenge_id)


def check_authentication_options(client, monkeypatch, challenge):
    generated_options = SimpleNamespace(challenge=challenge)
    generate = Mock(return_value=generated_options)
    monkeypatch.setattr(auth, "generate_authentication_options", generate)
    monkeypatch.setattr(auth, "options_to_json", Mock(return_value='{"challenge":"login-options"}'))

    response = client.post("/api/auth/passkeys/options")
    assert response.status_code == 200
    result = response.json()
    assert result["options"] == {"challenge": "login-options"}
    generate.assert_called_once_with(
        rp_id="localhost", user_verification=auth.UserVerificationRequirement.REQUIRED
    )
    return result["challenge_id"]


def test_passkey_sign_in_uses_stored_key_and_updates_counter(owner, client, sessions, monkeypatch):
    _, account = owner
    stored = store_passkey(sessions, account["id"], b"credential-id")
    challenge = b"login challenge"
    credential = SimpleNamespace(
        raw_id=stored.credential_id,
        response=SimpleNamespace(user_handle=stored.user_id.bytes),
    )
    parse = Mock(return_value=credential)
    verify = Mock(return_value=SimpleNamespace(new_sign_count=5))
    monkeypatch.setattr(auth, "parse_authentication_credential_json", parse)
    monkeypatch.setattr(auth, "verify_authentication_response", verify)

    challenge_id = check_authentication_options(client, monkeypatch, challenge)
    assertion = {"id": "browser-assertion"}
    proof = {"challenge_id": challenge_id, "credential": assertion}
    signed_in = client.post("/api/auth/passkeys", json=proof)
    assert signed_in.status_code == 200
    assert signed_in.json() == account
    assert client.get("/api/account").json() == account
    parse.assert_called_once_with(assertion)
    verify.assert_called_once_with(
        credential=credential,
        expected_challenge=challenge,
        expected_rp_id="localhost",
        expected_origin=TEST_ORIGIN,
        credential_public_key=stored.public_key,
        credential_current_sign_count=2,
        require_user_verification=True,
    )
    with sessions() as db:
        assert db.get(Passkey, stored.id).sign_count == 5


def test_passkey_for_a_different_account_is_rejected_before_signature_verification(
    owner,
    client,
    sessions,
    monkeypatch,
):
    _, account = owner
    stored = store_passkey(sessions, account["id"], b"credential-id")
    with sessions() as db:
        challenge = PasskeyChallenge(
            purpose="authentication",
            challenge=b"login challenge",
            expires_at=utcnow() + auth.CHALLENGE_AGE,
        )
        db.add(challenge)
        db.commit()
    wrong_handle = SimpleNamespace(
        raw_id=stored.credential_id, response=SimpleNamespace(user_handle=uuid4().bytes)
    )
    verify = Mock()
    monkeypatch.setattr(
        auth, "parse_authentication_credential_json", Mock(return_value=wrong_handle)
    )
    monkeypatch.setattr(auth, "verify_authentication_response", verify)

    proof = {"challenge_id": str(challenge.id), "credential": {"id": "browser-assertion"}}
    assert client.post("/api/auth/passkeys", json=proof).status_code == 401
    assert client.get("/api/account").status_code == 401
    verify.assert_not_called()
    with sessions() as db:
        assert db.scalar(select(Passkey.sign_count).where(Passkey.id == stored.id)) == 2
