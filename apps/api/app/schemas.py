from datetime import datetime
from typing import Annotated, Any, Literal
from unicodedata import normalize
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator

Username = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=32)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


def username_key(value: str) -> str:
    return normalize("NFKC", value).casefold()


class Output(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Credentials(BaseModel):
    username: Username
    password: Annotated[str, StringConstraints(min_length=8, max_length=128)]

    @field_validator("username")
    @classmethod
    def valid_username(cls, value: str) -> str:
        for character in value:
            if not (character.isalnum() or character in "_-."):
                raise ValueError("Используйте буквы, цифры, точку, дефис или подчёркивание.")
        if len(username_key(value)) > 96:
            raise ValueError("Имя пользователя слишком длинное.")
        return value


class UserSummary(Output):
    id: UUID
    username: str


class Account(UserSummary):
    allow_invites: bool


class AccountUpdate(BaseModel):
    allow_invites: bool


class PasskeySummary(Output):
    id: UUID
    created_at: datetime


class PasskeyOptions(BaseModel):
    challenge_id: UUID
    options: dict[str, Any]


class PasskeyVerification(BaseModel):
    challenge_id: UUID
    credential: dict[str, Any]


class BoardInput(BaseModel):
    title: Title
    description: Annotated[str, StringConstraints(max_length=500)] = ""


class ColumnInput(BaseModel):
    title: Title


class CardInput(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
    description: Annotated[str, StringConstraints(max_length=10000)] = ""
    assignee_id: UUID | None = None


class CardUpdate(CardInput):
    column_id: UUID


class CardMove(BaseModel):
    column_id: UUID
    before_card_id: UUID | None = None


class AttachmentSummary(Output):
    id: UUID
    filename: str
    size: int
    created_at: datetime


class CardSummary(Output):
    id: UUID
    column_id: UUID
    title: str
    description: str
    created_at: datetime
    updated_at: datetime
    author_id: UUID
    assignee_id: UUID | None
    attachments: list[AttachmentSummary]


class ColumnSummary(Output):
    id: UUID
    title: str
    cards: list[CardSummary]


class BoardSummary(Output):
    id: UUID
    title: str
    description: str
    owner_id: UUID
    created_at: datetime


class BoardDetail(BoardSummary):
    members: list[UserSummary]
    columns: list[ColumnSummary]


class InviteInput(BaseModel):
    username: Username


class InviteDecision(BaseModel):
    status: Literal["accepted", "declined"]


class InvitationSummary(Output):
    id: UUID
    board_id: UUID
    board_title: str
    inviter_username: str
    status: Literal["pending", "accepted", "declined"]
    created_at: datetime
