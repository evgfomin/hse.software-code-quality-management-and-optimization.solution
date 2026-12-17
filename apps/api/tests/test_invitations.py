from uuid import uuid4


def send(client, board_url, username):
    return client.post(board_url + "/invitations", json={"username": username})


def inbox(client):
    response = client.get("/api/invitations")
    assert response.status_code == 200
    return response.json()


def decide(client, invitation_id, status):
    return client.patch(f"/api/invitations/{invitation_id}", json={"status": status})


def test_invitation_grants_access_only_after_accepting(owner, board, new_user, make_card):
    viewer, author = owner
    invitee, account = new_user("Мария")
    third, third_account = new_user("third")
    url, detail = board
    assert send(viewer, url, "МАРИЯ").status_code == 204
    invitations = inbox(invitee)
    assert len(invitations) == 1
    invitation = invitations[0]
    assert invitation["board_id"] == detail["id"]
    assert invitation["board_title"] == detail["title"]
    assert invitation["inviter_username"] == author["username"]
    assert invitation["status"] == "pending"
    assert inbox(viewer) == []
    assert invitee.get(url).status_code == 404
    assert invitee.get("/api/boards").json() == []
    assert decide(viewer, invitation["id"], "accepted").status_code == 404
    assert decide(third, invitation["id"], "accepted").status_code == 404

    assert decide(invitee, invitation["id"], "accepted").status_code == 204
    assert decide(invitee, invitation["id"], "accepted").status_code == 204
    assert decide(invitee, invitation["id"], "declined").status_code == 409
    assert inbox(invitee)[0]["status"] == "accepted"
    assert invitee.get("/api/boards").json()[0]["id"] == detail["id"]
    assert {member["id"] for member in invitee.get(url).json()["members"]} == {
        author["id"],
        account["id"],
    }

    assert invitee.patch(url, json={"title": "Переименование участником"}).status_code == 403
    assert invitee.post(url + "/columns", json={"title": "Ревью"}).status_code == 204
    card = make_card(invitee, url, detail["columns"][0]["id"], assignee_id=author["id"])
    assert card["author_id"] == account["id"]
    assert card["assignee_id"] == author["id"]
    assert send(invitee, url, third_account["username"]).status_code == 204
    assert inbox(third)[0]["inviter_username"] == account["username"]


def test_decline_records_history_and_allows_renewed_invitation(owner, board, new_user):
    viewer, _account = owner
    invitee, target = new_user("invitee")
    url, _detail = board
    assert send(viewer, url, target["username"]).status_code == 204
    invitation = inbox(invitee)[0]
    duplicate = send(viewer, url, target["username"])
    assert duplicate.status_code == 409
    assert "уже отправлено" in duplicate.json()["detail"]
    assert decide(invitee, invitation["id"], "declined").status_code == 204
    assert decide(invitee, invitation["id"], "declined").status_code == 204
    assert invitee.get(url).status_code == 404
    assert invitee.get("/api/boards").json() == []
    assert send(viewer, url, target["username"]).status_code == 204
    assert {item["status"] for item in inbox(invitee)} == {"declined", "pending"}


def test_same_user_can_have_pending_invitations_to_two_boards(owner, board, new_user):
    viewer, _ = owner
    invitee, account = new_user("invitee")
    url, detail = board
    other = viewer.post("/api/boards", json={"title": "Вторая доска"})
    assert other.status_code == 201
    other_id = other.json()["id"]

    assert send(viewer, url, account["username"]).status_code == 204
    assert send(viewer, f"/api/boards/{other_id}", account["username"]).status_code == 204
    assert {(item["board_id"], item["status"]) for item in inbox(invitee)} == {
        (detail["id"], "pending"),
        (other_id, "pending"),
    }


def test_same_board_can_have_pending_invitations_for_two_users(owner, board, new_user):
    viewer, _ = owner
    first, _ = new_user("first")
    second, _ = new_user("second")
    url, detail = board

    assert send(viewer, url, "first").status_code == 204
    assert send(viewer, url, "second").status_code == 204
    for recipient in (first, second):
        (invitation,) = inbox(recipient)
        assert invitation["board_id"] == detail["id"]
        assert invitation["status"] == "pending"


def test_unknown_invitation_id_cannot_accept_a_pending_invitation(owner, board, new_user):
    viewer, _ = owner
    invitee, account = new_user("invitee")
    url, _ = board
    assert send(viewer, url, account["username"]).status_code == 204
    pending = inbox(invitee)
    assert pending[0]["status"] == "pending"

    assert decide(invitee, str(uuid4()), "accepted").status_code == 404
    assert inbox(invitee) == pending
    assert invitee.get(url).status_code == 404


def test_invitation_preference_blocks_new_invites(owner, board, new_user):
    viewer, _account = owner
    invitee, account = new_user("invitee")
    url, _detail = board
    update = invitee.patch("/api/account", json={"allow_invites": False})
    assert update.status_code == 200
    assert update.json()["allow_invites"] is False
    blocked = send(viewer, url, account["username"])
    assert blocked.status_code == 403
    assert blocked.json()["detail"] == "Этот пользователь не принимает приглашения."
    assert inbox(invitee) == []
    assert invitee.patch("/api/account", json={"allow_invites": True}).status_code == 200
    assert send(viewer, url, account["username"]).status_code == 204
    assert invitee.patch("/api/account", json={"allow_invites": False}).status_code == 200
    assert decide(invitee, inbox(invitee)[0]["id"], "accepted").status_code == 204


def test_invitation_target_and_decision_validation(owner, board, new_user):
    viewer, account = owner
    outsider, _account = new_user("outsider")
    url, _detail = board
    assert send(viewer, url, "nobody").status_code == 404
    assert send(viewer, url, account["username"]).status_code == 409
    assert send(outsider, url, account["username"]).status_code == 404
    assert decide(viewer, str(uuid4()), "accepted").status_code == 404
    assert send(viewer, url, "outsider").status_code == 204
    assert decide(outsider, inbox(outsider)[0]["id"], "pending").status_code == 422
    assert inbox(outsider)[0]["status"] == "pending"
