from io import BytesIO
from unittest.mock import Mock
from uuid import uuid4

import pytest
from fastapi import HTTPException, UploadFile
from sqlalchemy.orm import Session

from app import boards, invitations
from app.db import utcnow
from app.models import Attachment, Board, BoardColumn, BoardMember, Card, Invitation, User
from app.schemas import BoardInput, CardMove, CardUpdate, InviteDecision, InviteInput


def session_with(*rows):
    """Return one row per model without depending on the order of queries."""
    records = {type(row): row for row in rows}
    db = Mock(spec=Session)
    db.scalar.side_effect = lambda query: records.get(query.column_descriptions[0]["entity"])
    db.get.return_value = records.get(BoardMember)
    return db


def test_assemble_columns_preserves_order_and_groups_by_card_and_column():
    now = utcnow()
    todo = BoardColumn(id=uuid4(), title="Todo")
    doing = BoardColumn(id=uuid4(), title="Doing")
    done = BoardColumn(id=uuid4(), title="Done")

    def card_in(column, title):
        return Card(
            id=uuid4(),
            column_id=column.id,
            title=title,
            description="",
            author_id=uuid4(),
            created_at=now,
            updated_at=now,
        )

    def file_for(card, filename):
        return Attachment(id=uuid4(), card_id=card.id, filename=filename, size=1, created_at=now)

    first = card_in(todo, "Plan")
    second = card_in(todo, "Build")
    finished = card_in(done, "Draft")
    columns = boards.assemble_columns(
        [todo, doing, done],
        [first, finished, second],
        [file_for(first, "z.txt"), file_for(finished, "draft.txt"), file_for(first, "a.txt")],
    )

    assert [column.id for column in columns] == [todo.id, doing.id, done.id]
    assert [card.id for card in columns[0].cards] == [first.id, second.id]
    assert [file.filename for file in columns[0].cards[0].attachments] == ["z.txt", "a.txt"]
    assert columns[0].cards[1].attachments == []
    assert columns[1].cards == []
    assert [card.id for card in columns[2].cards] == [finished.id]
    assert [file.filename for file in columns[2].cards[0].attachments] == ["draft.txt"]


def test_only_the_owner_can_edit_board_settings():
    board = Board(id=uuid4(), owner_id=uuid4(), title="Original")
    db = session_with(board)
    with pytest.raises(HTTPException) as error:
        boards.update_board(board.id, BoardInput(title="Changed"), User(id=uuid4()), db)
    assert error.value.status_code == 403
    assert board.title == "Original"
    db.commit.assert_not_called()


def test_nonempty_column_cannot_be_deleted():
    board = Board(id=uuid4())
    column = BoardColumn(id=uuid4(), board_id=board.id)
    db = session_with(board, column, Card(id=uuid4(), column_id=column.id))
    with pytest.raises(HTTPException) as error:
        boards.delete_column(board.id, column.id, User(id=uuid4()), db)
    assert error.value.status_code == 409
    db.delete.assert_not_called()


def test_nonmember_cannot_be_assigned_a_card():
    board_id, user_id = uuid4(), uuid4()
    with pytest.raises(HTTPException) as error:
        boards.can_assign(board_id, user_id, session_with())
    assert error.value.status_code == 422


def test_assigning_a_member_preserves_the_card_position():
    board = Board(id=uuid4())
    member = BoardMember(board_id=board.id, user_id=uuid4())
    card = Card(id=uuid4(), board_id=board.id, title="Fix", column_id=uuid4(), position=2)
    db = session_with(board, card, member)
    edit = CardUpdate(title=card.title, column_id=card.column_id, assignee_id=member.user_id)
    boards.update_card(board.id, card.id, edit, User(id=uuid4()), db)
    assert card.assignee_id == member.user_id
    assert (card.column_id, card.position) == (edit.column_id, 2)


@pytest.mark.parametrize("index", [0, 1, 2])
def test_move_card_renumbers_destination_in_order(index):
    column = BoardColumn(id=uuid4(), board_id=uuid4())
    card = Card(id=uuid4(), board_id=column.board_id, column_id=uuid4(), position=5)
    first, last = Card(id=uuid4(), position=0), Card(id=uuid4(), position=1)
    db = session_with(Board(id=column.board_id), column, card)
    db.scalars.return_value = [first, last]
    move = CardMove(column_id=column.id, before_card_id=[first.id, last.id, None][index])

    boards.move_card(column.board_id, card.id, move, User(id=uuid4()), db)

    expected = [first, last]
    expected.insert(index, card)
    assert card.column_id == column.id
    assert [item.position for item in expected] == [0, 1, 2]


def test_move_before_missing_card_preserves_original_position():
    source, target = uuid4(), uuid4()
    card = Card(id=uuid4(), board_id=uuid4(), column_id=source, position=3)
    db = session_with(BoardColumn(id=target))
    db.scalars.return_value = []
    with pytest.raises(HTTPException) as error:
        boards.place_card(card, CardMove(column_id=target, before_card_id=uuid4()), db)
    assert error.value.status_code == 409
    assert (card.column_id, card.position) == (source, 3)


def test_move_before_self_keeps_position():
    card = Card(id=uuid4(), board_id=uuid4(), column_id=uuid4(), position=4)
    db = session_with(BoardColumn(id=card.column_id))
    boards.place_card(card, CardMove(column_id=card.column_id, before_card_id=card.id), db)
    assert card.position == 4


def test_attachment_size_limit_and_path_removal(monkeypatch):
    monkeypatch.setattr(boards, "MAX_FILE_SIZE", 3)
    board, user = Board(id=uuid4()), User(id=uuid4())
    card = Card(id=uuid4(), board_id=board.id)
    db = session_with(board, card)
    oversized = UploadFile(BytesIO(b"1234"), filename="large.txt")
    with pytest.raises(HTTPException) as error:
        boards.upload_attachment(board.id, card.id, oversized, user, db)
    assert error.value.status_code == 413
    db.add.assert_not_called()

    upload = UploadFile(BytesIO(b"123"), filename="../data.txt")
    file = boards.upload_attachment(board.id, card.id, upload, user, db)
    assert (file.filename, file.size, file.content) == ("data.txt", 3, b"123")
    assert file.card_id == card.id


@pytest.mark.parametrize(
    "target, status",
    [(None, 404), (User(id=uuid4(), allow_invites=False), 403)],
)
def test_invitation_requires_an_available_recipient(target, status):
    board = Board(id=uuid4())
    db = session_with(board, target)
    with pytest.raises(HTTPException) as error:
        invitations.invite(board.id, InviteInput(username="alice"), User(id=uuid4()), db)
    assert error.value.status_code == status
    db.add.assert_not_called()


def test_duplicate_pending_invitation_is_rejected():
    board = Board(id=uuid4())
    target = User(id=uuid4(), username="alice", allow_invites=True)
    pending = Invitation(id=uuid4(), board_id=board.id, invitee_id=target.id, status="pending")
    db = session_with(board, target, pending)
    with pytest.raises(HTTPException) as error:
        invitations.invite(board.id, InviteInput(username=target.username), User(id=uuid4()), db)
    assert error.value.status_code == 409
    db.add.assert_not_called()


@pytest.mark.parametrize("status", ["accepted", "declined"])
def test_only_accepting_an_invitation_grants_access(status):
    user = User(id=uuid4())
    invitation = Invitation(id=uuid4(), board_id=uuid4(), invitee_id=user.id, status="pending")
    db = session_with(invitation)
    decision = InviteDecision(status=status)
    invitations.respond(invitation.id, decision, user, db)
    invitations.respond(invitation.id, decision, user, db)
    assert invitation.status == status
    if status == "accepted":
        db.add.assert_called_once()
        member = db.add.call_args.args[0]
        assert isinstance(member, BoardMember)
        assert (member.board_id, member.user_id) == (invitation.board_id, user.id)
    else:
        db.add.assert_not_called()


def test_declined_invitation_cannot_be_accepted():
    user = User(id=uuid4())
    invitation = Invitation(id=uuid4(), board_id=uuid4(), invitee_id=user.id, status="declined")
    db = session_with(invitation)
    with pytest.raises(HTTPException) as error:
        invitations.respond(invitation.id, InviteDecision(status="accepted"), user, db)
    assert error.value.status_code == 409
    assert invitation.status == "declined"
    db.add.assert_not_called()
