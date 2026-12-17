from collections.abc import Iterable
from pathlib import PurePosixPath
from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, File, HTTPException, Response, UploadFile
from sqlalchemy import func, select

from .auth import CurrentUser, Db
from .db import utcnow
from .models import Attachment, Board, BoardColumn, BoardMember, Card, User
from .schemas import (
    AttachmentSummary,
    BoardDetail,
    BoardInput,
    BoardSummary,
    CardInput,
    CardMove,
    CardSummary,
    CardUpdate,
    ColumnInput,
    ColumnSummary,
    UserSummary,
)

router = APIRouter(prefix="/boards")
DEFAULT_COLUMNS = ("К выполнению", "В работе", "Готово")
MAX_FILE_SIZE = 10 * 1024 * 1024


def member_board(board_id: UUID, user: User, db: Db, *, lock: bool = False) -> Board:
    query = (
        select(Board)
        .join(BoardMember, BoardMember.board_id == Board.id)
        .where(
            Board.id == board_id,
            BoardMember.user_id == user.id,
        )
    )
    if lock:
        query = query.with_for_update(of=Board)
    board = db.scalar(query)
    if board is None:
        raise HTTPException(404, "Доска не найдена.")
    return board


def board_column(board_id: UUID, column_id: UUID, db: Db) -> BoardColumn:
    column = db.scalar(
        select(BoardColumn).where(
            BoardColumn.id == column_id,
            BoardColumn.board_id == board_id,
        )
    )
    if column is None:
        raise HTTPException(404, "Колонка не найдена.")
    return column


def board_card(board_id: UUID, card_id: UUID, db: Db) -> Card:
    card = db.scalar(select(Card).where(Card.id == card_id, Card.board_id == board_id))
    if card is None:
        raise HTTPException(404, "Карточка не найдена.")
    return card


def card_attachment(card_id: UUID, attachment_id: UUID, db: Db) -> Attachment:
    attachment = db.scalar(
        select(Attachment).where(
            Attachment.id == attachment_id,
            Attachment.card_id == card_id,
        )
    )
    if attachment is None:
        raise HTTPException(404, "Файл не найден.")
    return attachment


def can_assign(board_id: UUID, assignee_id: UUID | None, db: Db) -> None:
    if assignee_id is not None and db.get(BoardMember, (board_id, assignee_id)) is None:
        raise HTTPException(422, "Исполнитель должен быть участником доски.")


@router.get("", response_model=list[BoardSummary])
def boards(user: CurrentUser, db: Db) -> list[Board]:
    return list(
        db.scalars(
            select(Board)
            .join(BoardMember, BoardMember.board_id == Board.id)
            .where(BoardMember.user_id == user.id)
            .order_by(Board.created_at.desc(), Board.id)
        )
    )


@router.post("", response_model=BoardSummary, status_code=201)
def create_board(body: BoardInput, user: CurrentUser, db: Db) -> Board:
    board = Board(owner_id=user.id, title=body.title, description=body.description)
    db.add(board)
    db.flush()
    db.add(BoardMember(board_id=board.id, user_id=user.id))
    for position, title in enumerate(DEFAULT_COLUMNS):
        db.add(BoardColumn(board_id=board.id, title=title, position=position))
    db.commit()
    return board


@router.get("/{board_id}", response_model=BoardDetail)
def get_board(board_id: UUID, user: CurrentUser, db: Db) -> BoardDetail:
    board = member_board(board_id, user, db)
    members = db.scalars(
        select(User)
        .join(BoardMember, BoardMember.user_id == User.id)
        .where(BoardMember.board_id == board_id)
        .order_by(User.username_key)
    )
    columns = db.scalars(
        select(BoardColumn)
        .where(BoardColumn.board_id == board_id)
        .order_by(BoardColumn.position, BoardColumn.id)
    )
    cards = db.scalars(
        select(Card).where(Card.board_id == board_id).order_by(Card.position, Card.id)
    )
    attachments = db.scalars(
        select(Attachment)
        .join(Card, Card.id == Attachment.card_id)
        .where(Card.board_id == board_id)
        .order_by(Attachment.created_at, Attachment.id)
    )
    return BoardDetail(
        **BoardSummary.model_validate(board).model_dump(),
        members=[UserSummary.model_validate(member) for member in members],
        columns=assemble_columns(columns, cards, attachments),
    )


def assemble_columns(
    columns: Iterable[BoardColumn], cards: Iterable[Card], attachments: Iterable[Attachment]
) -> list[ColumnSummary]:
    """Group cards and attachments without changing the order supplied by the queries."""
    files_by_card: dict[UUID, list[AttachmentSummary]] = {}
    for attachment in attachments:
        files_by_card.setdefault(attachment.card_id, []).append(
            AttachmentSummary.model_validate(attachment)
        )
    cards_by_column: dict[UUID, list[CardSummary]] = {}
    for card in cards:
        cards_by_column.setdefault(card.column_id, []).append(
            CardSummary(
                id=card.id,
                column_id=card.column_id,
                title=card.title,
                description=card.description,
                author_id=card.author_id,
                assignee_id=card.assignee_id,
                created_at=card.created_at,
                updated_at=card.updated_at,
                attachments=files_by_card.get(card.id, []),
            )
        )
    return [
        ColumnSummary(id=column.id, title=column.title, cards=cards_by_column.get(column.id, []))
        for column in columns
    ]


@router.patch("/{board_id}", response_model=BoardSummary)
def update_board(board_id: UUID, body: BoardInput, user: CurrentUser, db: Db) -> Board:
    board = member_board(board_id, user, db, lock=True)
    if board.owner_id != user.id:
        raise HTTPException(403, "Настройки доски доступны только владельцу.")
    board.title = body.title
    board.description = body.description
    db.commit()
    return board


@router.post("/{board_id}/columns", status_code=204)
def create_column(board_id: UUID, body: ColumnInput, user: CurrentUser, db: Db) -> None:
    member_board(board_id, user, db, lock=True)
    position = db.scalar(
        select(func.coalesce(func.max(BoardColumn.position), -1) + 1).where(
            BoardColumn.board_id == board_id
        )
    )
    db.add(BoardColumn(board_id=board_id, title=body.title, position=position))
    db.commit()


@router.patch("/{board_id}/columns/{column_id}", status_code=204)
def rename_column(
    board_id: UUID,
    column_id: UUID,
    body: ColumnInput,
    user: CurrentUser,
    db: Db,
) -> None:
    member_board(board_id, user, db, lock=True)
    column = board_column(board_id, column_id, db)
    column.title = body.title
    db.commit()


@router.delete("/{board_id}/columns/{column_id}", status_code=204)
def delete_column(board_id: UUID, column_id: UUID, user: CurrentUser, db: Db) -> None:
    member_board(board_id, user, db, lock=True)
    column = board_column(board_id, column_id, db)
    if db.scalar(select(Card.id).where(Card.column_id == column_id).limit(1)) is not None:
        raise HTTPException(409, "Сначала переместите или удалите карточки из колонки.")
    db.delete(column)
    db.commit()


@router.post("/{board_id}/columns/{column_id}/cards", status_code=204)
def create_card(
    board_id: UUID,
    column_id: UUID,
    body: CardInput,
    user: CurrentUser,
    db: Db,
) -> None:
    member_board(board_id, user, db, lock=True)
    board_column(board_id, column_id, db)
    can_assign(board_id, body.assignee_id, db)
    position = db.scalar(
        select(func.coalesce(func.max(Card.position), -1) + 1).where(Card.column_id == column_id)
    )
    db.add(
        Card(
            board_id=board_id,
            column_id=column_id,
            author_id=user.id,
            position=position,
            **body.model_dump(),
        )
    )
    db.commit()


def place_card(
    card: Card,
    body: CardMove,
    db: Db,
) -> None:
    board_column(card.board_id, body.column_id, db)
    if body.before_card_id == card.id and body.column_id == card.column_id:
        return
    siblings = list(
        db.scalars(
            select(Card)
            .where(Card.column_id == body.column_id, Card.id != card.id)
            .order_by(Card.position, Card.id)
        )
    )
    if body.before_card_id is None:
        siblings.append(card)
    else:
        for index, sibling in enumerate(siblings):
            if sibling.id == body.before_card_id:
                siblings.insert(index, card)
                break
        else:
            raise HTTPException(409, "Расположение карточек изменилось. Попробуйте ещё раз.")
    card.column_id = body.column_id
    for position, sibling in enumerate(siblings):
        sibling.position = position


@router.put("/{board_id}/cards/{card_id}", status_code=204)
def update_card(
    board_id: UUID,
    card_id: UUID,
    body: CardUpdate,
    user: CurrentUser,
    db: Db,
) -> None:
    member_board(board_id, user, db, lock=True)
    card = board_card(board_id, card_id, db)
    can_assign(board_id, body.assignee_id, db)
    card.title = body.title
    card.description = body.description
    card.assignee_id = body.assignee_id
    if card.column_id != body.column_id:
        place_card(card, CardMove(column_id=body.column_id), db)
    card.updated_at = utcnow()
    db.commit()


@router.patch("/{board_id}/cards/{card_id}/position", status_code=204)
def move_card(board_id: UUID, card_id: UUID, body: CardMove, user: CurrentUser, db: Db) -> None:
    member_board(board_id, user, db, lock=True)
    card = board_card(board_id, card_id, db)
    place_card(card, body, db)
    card.updated_at = utcnow()
    db.commit()


@router.delete("/{board_id}/cards/{card_id}", status_code=204)
def delete_card(board_id: UUID, card_id: UUID, user: CurrentUser, db: Db) -> None:
    member_board(board_id, user, db, lock=True)
    db.delete(board_card(board_id, card_id, db))
    db.commit()


@router.post(
    "/{board_id}/cards/{card_id}/attachments", response_model=AttachmentSummary, status_code=201
)
def upload_attachment(
    board_id: UUID,
    card_id: UUID,
    file: Annotated[UploadFile, File()],
    user: CurrentUser,
    db: Db,
) -> Attachment:
    member_board(board_id, user, db)
    content = file.file.read(MAX_FILE_SIZE + 1)
    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(413, "Максимальный размер файла — 10 МБ.")
    filename = PurePosixPath((file.filename or "").replace("\\", "/")).name
    filename = "".join(character for character in filename if character.isprintable()).strip()[:255]
    member_board(board_id, user, db, lock=True)
    card = board_card(board_id, card_id, db)
    attachment = Attachment(
        card_id=card.id,
        filename=filename or "Файл",
        size=len(content),
        content=content,
    )
    db.add(attachment)
    card.updated_at = utcnow()
    db.commit()
    return attachment


@router.get("/{board_id}/cards/{card_id}/attachments/{attachment_id}")
def download_attachment(
    board_id: UUID,
    card_id: UUID,
    attachment_id: UUID,
    user: CurrentUser,
    db: Db,
) -> Response:
    member_board(board_id, user, db)
    board_card(board_id, card_id, db)
    attachment = card_attachment(card_id, attachment_id, db)
    return Response(
        attachment.content,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": (
                f"attachment; filename*=UTF-8''{quote(attachment.filename, safe='')}"
            )
        },
    )


@router.delete("/{board_id}/cards/{card_id}/attachments/{attachment_id}", status_code=204)
def delete_attachment(
    board_id: UUID,
    card_id: UUID,
    attachment_id: UUID,
    user: CurrentUser,
    db: Db,
) -> None:
    member_board(board_id, user, db, lock=True)
    card = board_card(board_id, card_id, db)
    attachment = card_attachment(card_id, attachment_id, db)
    db.delete(attachment)
    card.updated_at = utcnow()
    db.commit()
