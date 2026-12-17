from uuid import UUID

from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from .auth import CurrentUser, Db
from .boards import member_board
from .models import Board, BoardMember, Invitation, User
from .schemas import InvitationSummary, InviteDecision, InviteInput, username_key

router = APIRouter()


@router.post("/boards/{board_id}/invitations", status_code=204)
def invite(board_id: UUID, body: InviteInput, user: CurrentUser, db: Db) -> None:
    member_board(board_id, user, db, lock=True)
    target = db.scalar(
        select(User).where(User.username_key == username_key(body.username)).with_for_update()
    )
    if target is None:
        raise HTTPException(404, "Пользователь не найден.")
    if db.get(BoardMember, (board_id, target.id)) is not None:
        raise HTTPException(409, "Пользователь уже состоит на этой доске.")
    if not target.allow_invites:
        raise HTTPException(403, "Этот пользователь не принимает приглашения.")
    pending = db.scalar(
        select(Invitation.id).where(
            Invitation.board_id == board_id,
            Invitation.invitee_id == target.id,
            Invitation.status == "pending",
        )
    )
    if pending is not None:
        raise HTTPException(409, "Приглашение уже отправлено.")
    db.add(Invitation(board_id=board_id, inviter_id=user.id, invitee_id=target.id))
    db.commit()


@router.get("/invitations", response_model=list[InvitationSummary])
def inbox(user: CurrentUser, db: Db) -> list[InvitationSummary]:
    records = db.execute(
        select(Invitation, Board.title, User.username)
        .join(Board, Board.id == Invitation.board_id)
        .join(User, User.id == Invitation.inviter_id)
        .where(Invitation.invitee_id == user.id)
        .order_by(Invitation.created_at.desc(), Invitation.id)
    )
    return [
        InvitationSummary(
            id=invitation.id,
            board_id=invitation.board_id,
            board_title=title,
            inviter_username=username,
            status=invitation.status,
            created_at=invitation.created_at,
        )
        for invitation, title, username in records
    ]


@router.patch("/invitations/{invitation_id}", status_code=204)
def respond(invitation_id: UUID, body: InviteDecision, user: CurrentUser, db: Db) -> None:
    invitation = db.scalar(
        select(Invitation).where(
            Invitation.id == invitation_id,
            Invitation.invitee_id == user.id,
        )
    )
    if invitation is None:
        raise HTTPException(404, "Приглашение не найдено.")
    db.scalar(select(Board).where(Board.id == invitation.board_id).with_for_update())
    db.refresh(invitation)
    if invitation.status == body.status:
        return
    if invitation.status != "pending":
        raise HTTPException(409, "Ответ на это приглашение уже сохранён.")
    if body.status == "accepted" and db.get(BoardMember, (invitation.board_id, user.id)) is None:
        db.add(BoardMember(board_id=invitation.board_id, user_id=user.id))
    invitation.status = body.status
    db.commit()
