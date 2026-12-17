import hashlib
import json
import os
import secrets
from datetime import timedelta
from typing import Annotated
from uuid import UUID

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import parse_authentication_credential_json
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from .db import get_db, utcnow
from .models import LoginSession, Passkey, PasskeyChallenge, User
from .schemas import (
    Account,
    AccountUpdate,
    Credentials,
    PasskeyOptions,
    PasskeySummary,
    PasskeyVerification,
    username_key,
)

router = APIRouter()
Db = Annotated[Session, Depends(get_db)]
APP_ORIGIN = os.getenv("APP_ORIGIN", "http://localhost:8080").rstrip("/")
RP_ID = os.getenv("WEBAUTHN_RP_ID", "localhost")
COOKIE_NAME = "kanban_session"
SESSION_AGE = timedelta(days=14)
CHALLENGE_AGE = timedelta(minutes=5)
hasher = PasswordHasher()
dummy_hash = hasher.hash(secrets.token_hex(32))


def session_hash(request: Request) -> str:
    token = request.cookies.get(COOKIE_NAME, "")
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(db: Session, request: Request, response: Response, user: User) -> None:
    token = secrets.token_urlsafe(32)
    db.execute(delete(LoginSession).where(LoginSession.expires_at <= utcnow()))
    if COOKIE_NAME in request.cookies:
        db.execute(delete(LoginSession).where(LoginSession.token_hash == session_hash(request)))
    db.add(
        LoginSession(
            token_hash=hashlib.sha256(token.encode()).hexdigest(),
            user_id=user.id,
            expires_at=utcnow() + SESSION_AGE,
        )
    )
    db.commit()
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=int(SESSION_AGE.total_seconds()),
        httponly=True,
        secure=APP_ORIGIN.startswith("https://"),
        samesite="lax",
    )


def get_current_user(request: Request, db: Db) -> User:
    user = db.scalar(
        select(User)
        .join(LoginSession, LoginSession.user_id == User.id)
        .where(
            LoginSession.token_hash == session_hash(request),
            LoginSession.expires_at > utcnow(),
        )
    )
    if user is None:
        raise HTTPException(401, "Войдите в аккаунт.")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


@router.post("/auth/register", response_model=Account, status_code=201)
def register(body: Credentials, request: Request, response: Response, db: Db) -> User:
    user = User(
        username=body.username,
        username_key=username_key(body.username),
        password_hash=hasher.hash(body.password),
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:
        raise HTTPException(409, "Это имя пользователя уже занято.") from exc
    start_session(db, request, response, user)
    return user


@router.post("/auth/login", response_model=Account)
def login(body: Credentials, request: Request, response: Response, db: Db) -> User:
    user = db.scalar(select(User).where(User.username_key == username_key(body.username)))
    try:
        hasher.verify(user.password_hash if user else dummy_hash, body.password)
    except VerifyMismatchError as exc:
        raise HTTPException(401, "Неверное имя пользователя или пароль.") from exc
    if user is None:
        raise HTTPException(401, "Неверное имя пользователя или пароль.")
    if hasher.check_needs_rehash(user.password_hash):
        user.password_hash = hasher.hash(body.password)
    start_session(db, request, response, user)
    return user


@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: Db) -> None:
    db.execute(delete(LoginSession).where(LoginSession.token_hash == session_hash(request)))
    db.commit()
    response.delete_cookie(
        COOKIE_NAME,
        httponly=True,
        secure=APP_ORIGIN.startswith("https://"),
        samesite="lax",
    )


@router.get("/account", response_model=Account)
def account(user: CurrentUser) -> User:
    return user


@router.patch("/account", response_model=Account)
def update_account(body: AccountUpdate, user: CurrentUser, db: Db) -> User:
    # Invitation creation takes the same row lock before checking the preference.
    locked_user = db.scalar(
        select(User)
        .where(User.id == user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    assert locked_user is not None
    locked_user.allow_invites = body.allow_invites
    db.commit()
    return locked_user


def save_challenge(
    db: Session, purpose: str, options, binding: str | None = None
) -> PasskeyOptions:
    db.execute(delete(PasskeyChallenge).where(PasskeyChallenge.expires_at <= utcnow()))
    record = PasskeyChallenge(
        purpose=purpose,
        challenge=options.challenge,
        session_hash=binding,
        expires_at=utcnow() + CHALLENGE_AGE,
    )
    db.add(record)
    db.commit()
    return PasskeyOptions(challenge_id=record.id, options=json.loads(options_to_json(options)))


def consume_challenge(
    db: Session, challenge_id: UUID, purpose: str, binding: str | None = None
) -> bytes:
    challenge = db.scalar(
        delete(PasskeyChallenge)
        .where(
            PasskeyChallenge.id == challenge_id,
            PasskeyChallenge.purpose == purpose,
            PasskeyChallenge.session_hash == binding,
            PasskeyChallenge.expires_at > utcnow(),
        )
        .returning(PasskeyChallenge.challenge)
    )
    db.commit()
    if challenge is None:
        raise HTTPException(400, "Запрос устарел. Попробуйте ещё раз.")
    return challenge


@router.get("/account/passkeys", response_model=list[PasskeySummary])
def passkeys(user: CurrentUser, db: Db) -> list[Passkey]:
    return list(
        db.scalars(select(Passkey).where(Passkey.user_id == user.id).order_by(Passkey.created_at))
    )


@router.post("/account/passkeys/options", response_model=PasskeyOptions)
def registration_options(request: Request, user: CurrentUser, db: Db) -> PasskeyOptions:
    credential_ids = db.scalars(select(Passkey.credential_id).where(Passkey.user_id == user.id))
    options = generate_registration_options(
        rp_id=RP_ID,
        rp_name="Доски",
        user_name=user.username,
        user_id=user.id.bytes,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=[PublicKeyCredentialDescriptor(id=value) for value in credential_ids],
    )
    return save_challenge(db, "registration", options, session_hash(request))


@router.post("/account/passkeys", response_model=PasskeySummary, status_code=201)
def register_passkey(
    body: PasskeyVerification,
    request: Request,
    user: CurrentUser,
    db: Db,
) -> Passkey:
    challenge = consume_challenge(db, body.challenge_id, "registration", session_hash(request))
    try:
        verified = verify_registration_response(
            credential=body.credential,
            expected_challenge=challenge,
            expected_rp_id=RP_ID,
            expected_origin=APP_ORIGIN,
            require_user_verification=True,
        )
    except (WebAuthnException, ValueError, TypeError) as exc:
        raise HTTPException(400, "Не удалось подтвердить ключ доступа.") from exc
    passkey = Passkey(
        user_id=user.id,
        credential_id=verified.credential_id,
        public_key=verified.credential_public_key,
        sign_count=verified.sign_count,
    )
    db.add(passkey)
    try:
        db.commit()
    except IntegrityError as exc:
        raise HTTPException(409, "Этот ключ доступа уже зарегистрирован.") from exc
    return passkey


@router.delete("/account/passkeys/{key_id}", status_code=204)
def remove_passkey(key_id: UUID, user: CurrentUser, db: Db) -> None:
    db.execute(delete(Passkey).where(Passkey.id == key_id, Passkey.user_id == user.id))
    db.commit()


@router.post("/auth/passkeys/options", response_model=PasskeyOptions)
def authentication_options(db: Db) -> PasskeyOptions:
    options = generate_authentication_options(
        rp_id=RP_ID,
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    return save_challenge(db, "authentication", options)


@router.post("/auth/passkeys", response_model=Account)
def authenticate_passkey(
    body: PasskeyVerification,
    request: Request,
    response: Response,
    db: Db,
) -> User:
    challenge = consume_challenge(db, body.challenge_id, "authentication")
    try:
        credential = parse_authentication_credential_json(body.credential)
        passkey = db.scalar(
            select(Passkey).where(Passkey.credential_id == credential.raw_id).with_for_update()
        )
        if passkey is None or credential.response.user_handle != passkey.user_id.bytes:
            raise HTTPException(401, "Ключ доступа не найден.")
        verified = verify_authentication_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=RP_ID,
            expected_origin=APP_ORIGIN,
            credential_public_key=passkey.public_key,
            credential_current_sign_count=passkey.sign_count,
            require_user_verification=True,
        )
    except (WebAuthnException, ValueError, TypeError) as exc:
        raise HTTPException(401, "Не удалось войти с ключом доступа.") from exc
    user = db.get(User, passkey.user_id)
    assert user is not None
    passkey.sign_count = verified.new_sign_count
    start_session(db, request, response, user)
    return user
