import base64
import json
from datetime import timedelta
from hashlib import sha256
from uuid import UUID, uuid4

import cbor2
import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy import select

from app.db import utcnow
from app.models import Passkey, PasskeyChallenge

from conftest import TEST_ORIGIN, api_timestamp, login_as


def b64(value):
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


class SoftwarePasskey:
    def __init__(self):
        self.private_key = ec.generate_private_key(ec.SECP256R1())
        self.credential_id = uuid4().bytes

    def credential(self, **response):
        identifier = b64(self.credential_id)
        return {
            "id": identifier,
            "rawId": identifier,
            "type": "public-key",
            "response": response,
            "clientExtensionResults": {},
        }

    def registration(self, options, *, origin=TEST_ORIGIN, flags=0x45):
        public_key = self.private_key.public_key().public_numbers()
        cose_key = {
            1: 2,
            3: -7,
            -1: 1,
            -2: public_key.x.to_bytes(32, "big"),
            -3: public_key.y.to_bytes(32, "big"),
        }
        authenticator_data = (
            self.authenticator_data(options["rp"]["id"], flags, 0)
            + bytes(16)  # AAGUID
            + len(self.credential_id).to_bytes(2, "big")
            + self.credential_id
            + cbor2.dumps(cose_key)
        )
        return self.credential(
            clientDataJSON=b64(self.client_data("webauthn.create", options, origin)),
            attestationObject=b64(
                cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": authenticator_data})
            ),
        )

    def assertion(self, options, user_id, *, counter=1, origin=TEST_ORIGIN):
        client_data = self.client_data("webauthn.get", options, origin)
        authenticator_data = self.authenticator_data(options["rpId"], 0x05, counter)
        signature = self.private_key.sign(
            authenticator_data + sha256(client_data).digest(), ec.ECDSA(hashes.SHA256())
        )
        return self.credential(
            authenticatorData=b64(authenticator_data),
            clientDataJSON=b64(client_data),
            signature=b64(signature),
            userHandle=b64(UUID(user_id).bytes),
        )

    @staticmethod
    def client_data(ceremony, options, origin):
        return json.dumps(
            {"type": ceremony, "challenge": options["challenge"], "origin": origin}
        ).encode()

    @staticmethod
    def authenticator_data(rp_id, flags, counter):
        return sha256(rp_id.encode()).digest() + bytes([flags]) + counter.to_bytes(4, "big")


@pytest.fixture(name="passkey")
def passkey_fixture():
    return SoftwarePasskey()


def registration_options(client):
    response = client.post("/api/account/passkeys/options")
    assert response.status_code == 200
    return response.json()


def authentication_options(client):
    response = client.post("/api/auth/passkeys/options")
    assert response.status_code == 200
    return response.json()


def register_key(client, passkey, **kwargs):
    request = registration_options(client)
    return client.post(
        "/api/account/passkeys",
        json={
            "challenge_id": request["challenge_id"],
            "credential": passkey.registration(request["options"], **kwargs),
        },
    )


def authenticate(client, passkey, user_id, **kwargs):
    request = authentication_options(client)
    return client.post(
        "/api/auth/passkeys",
        json={
            "challenge_id": request["challenge_id"],
            "credential": passkey.assertion(request["options"], user_id, **kwargs),
        },
    )


def test_passkey_round_trip_and_sign_counter(owner, client, passkey, sessions):
    logged_in, account = owner
    options = registration_options(logged_in)
    assert options["options"]["authenticatorSelection"]["residentKey"] == "required"
    assert options["options"]["authenticatorSelection"]["userVerification"] == "required"
    assert logged_in.get("/api/account/passkeys").json() == []
    credential = passkey.registration(options["options"])
    response = logged_in.post(
        "/api/account/passkeys",
        json={
            "challenge_id": options["challenge_id"],
            "credential": credential,
        },
    )
    assert response.status_code == 201, response.text
    created = response.json()
    assert set(created) == {"id", "created_at"}
    [stored] = logged_in.get("/api/account/passkeys").json()
    assert stored["id"] == created["id"]
    assert api_timestamp(stored["created_at"]) == api_timestamp(created["created_at"])
    assert (
        registration_options(logged_in)["options"]["excludeCredentials"][0]["id"]
        == credential["id"]
    )

    assertion_options = authentication_options(client)
    assert assertion_options["options"]["userVerification"] == "required"
    proof = {
        "challenge_id": assertion_options["challenge_id"],
        "credential": passkey.assertion(assertion_options["options"], account["id"]),
    }
    signed_in = client.post("/api/auth/passkeys", json=proof)
    assert signed_in.status_code == 200, signed_in.text
    assert signed_in.json() == account
    assert client.get("/api/account").json() == account
    assert client.post("/api/auth/passkeys", json=proof).status_code == 400
    assert authenticate(client, passkey, account["id"], counter=1).status_code == 401
    assert authenticate(client, passkey, account["id"], counter=2).status_code == 200
    with sessions() as db:
        assert db.scalar(select(Passkey)).sign_count == 2


def test_registration_challenge_is_bound_to_login_session(owner, client, passkey):
    viewer, account = owner
    request = registration_options(viewer)
    payload = {
        "challenge_id": request["challenge_id"],
        "credential": passkey.registration(request["options"]),
    }
    login_as(client, account)
    assert client.post("/api/account/passkeys", json=payload).status_code == 400
    assert viewer.post("/api/account/passkeys", json=payload).status_code == 201
    assert viewer.post("/api/account/passkeys", json=payload).status_code == 400
    assert register_key(viewer, passkey).status_code == 409


@pytest.mark.parametrize(
    "kwargs",
    [
        {"origin": "http://localhost:9000"},
        {"flags": 0x41},
    ],
)
def test_registration_rejects_bad_origin_or_missing_user_verification(owner, passkey, kwargs):
    client, _account = owner
    response = register_key(client, passkey, **kwargs)
    assert response.status_code == 400
    assert client.get("/api/account/passkeys").json() == []


def test_expired_challenge_is_rejected_and_pruned(client, sessions, passkey):
    request = authentication_options(client)
    challenge_id = UUID(request["challenge_id"])
    with sessions() as db:
        stored = db.get(PasskeyChallenge, challenge_id)
        stored.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    response = client.post(
        "/api/auth/passkeys",
        json={
            "challenge_id": str(challenge_id),
            "credential": passkey.assertion(request["options"], str(uuid4())),
        },
    )
    assert response.status_code == 400
    authentication_options(client)
    with sessions() as db:
        assert db.get(PasskeyChallenge, challenge_id) is None


def test_authentication_rejects_wrong_account_bad_signature_and_bad_origin(owner, client, passkey):
    viewer, account = owner
    assert register_key(viewer, passkey).status_code == 201
    assert authenticate(client, passkey, str(uuid4())).status_code == 401
    assert (
        authenticate(client, passkey, account["id"], origin="http://localhost:9000").status_code
        == 401
    )

    request = authentication_options(client)
    credential = passkey.assertion(request["options"], account["id"])
    credential["response"]["signature"] = b64(bytes(64))
    payload = {"challenge_id": request["challenge_id"], "credential": credential}
    assert client.post("/api/auth/passkeys", json=payload).status_code == 401
    assert client.post("/api/auth/passkeys", json=payload).status_code == 400
    assert client.get("/api/account").status_code == 401


def test_only_owner_can_remove_a_passkey(owner, new_user, client, passkey):
    viewer, account = owner
    response = register_key(viewer, passkey)
    assert response.status_code == 201
    key_id = response.json()["id"]
    url = f"/api/account/passkeys/{key_id}"
    other, _other_account = new_user("other")
    assert other.delete(url).status_code == 204
    assert authenticate(client, passkey, account["id"]).status_code == 200
    assert viewer.delete(url).status_code == 204
    assert viewer.get("/api/account/passkeys").json() == []
    client.post("/api/auth/logout")
    assert authenticate(client, passkey, account["id"], counter=2).status_code == 401
