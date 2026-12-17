from datetime import timedelta
from uuid import UUID, uuid4

import pytest

from app import boards
from app.db import utcnow
from app.models import Card


def test_board_is_private_and_gets_ordered_default_columns(owner, board, new_user):
    viewer, account = owner
    url, detail = board
    assert detail["owner_id"] == account["id"]
    assert detail["members"] == [{"id": account["id"], "username": account["username"]}]
    assert [column["title"] for column in detail["columns"]] == [
        "К выполнению",
        "В работе",
        "Готово",
    ]
    assert all(column["cards"] == [] for column in detail["columns"])
    assert [row["id"] for row in viewer.get("/api/boards").json()] == [detail["id"]]
    outsider, _account = new_user("outsider")
    assert outsider.get("/api/boards").json() == []
    assert outsider.get(url).status_code == 404
    assert outsider.patch(url, json={"title": "Скрытая доска"}).status_code == 404
    assert outsider.post(url + "/columns", json={"title": "Скрытая колонка"}).status_code == 404


def test_owner_can_update_title_and_description(owner, board):
    viewer, _account = owner
    url, detail = board
    update = viewer.patch(url, json={"title": "  Новое имя  ", "description": "Новое описание"})
    assert update.status_code == 200
    assert update.json()["title"] == "Новое имя"
    assert update.json()["created_at"] == detail["created_at"]
    result = viewer.get(url).json()
    assert result["description"] == "Новое описание"
    assert [c["id"] for c in result["columns"]] == [c["id"] for c in detail["columns"]]


@pytest.mark.parametrize(
    "body", [{"title": "  "}, {"title": "x" * 101}, {"title": "Доска", "description": "d" * 501}]
)
def test_board_fields_are_validated(owner, body):
    client, _account = owner
    assert client.post("/api/boards", json=body).status_code == 422
    assert client.get("/api/boards").json() == []


def test_columns_can_be_created_renamed_and_deleted_when_empty(owner, board, make_card):
    client, _account = owner
    url, detail = board
    assert client.post(url + "/columns", json={"title": "Проверка"}).status_code == 204
    column = client.get(url).json()["columns"][-1]
    assert column["title"] == "Проверка"
    column_url = f"{url}/columns/{column['id']}"
    assert client.patch(column_url, json={"title": "Ревью"}).status_code == 204
    assert client.get(url).json()["columns"][-1]["title"] == "Ревью"

    card = make_card(client, url, column["id"])
    assert client.delete(column_url).status_code == 409
    assert client.delete(f"{url}/cards/{card['id']}").status_code == 204
    assert client.delete(column_url).status_code == 204
    assert client.delete(column_url).status_code == 404
    assert client.get(url).json()["columns"] == detail["columns"]


def check_card_creation(owner, board, non_member, make_card):
    client, author = owner
    url, detail = board
    todo = detail["columns"][0]
    card_endpoint = f"{url}/columns/{todo['id']}/cards"
    rejected = client.post(
        card_endpoint, json={"title": "Недоступно", "assignee_id": non_member["id"]}
    )
    assert rejected.status_code == 422
    assert client.post(card_endpoint, json={"title": ""}).status_code == 422
    assert client.get(url).json()["columns"][0]["cards"] == []

    card = make_card(
        client, url, todo["id"], description="Первоначальное описание", assignee_id=author["id"]
    )
    assert card["author_id"] == author["id"]
    assert card["assignee_id"] == author["id"]
    assert card["attachments"] == []
    assert card["created_at"] and card["updated_at"]
    assert card["column_id"] == todo["id"]
    assert card["description"] == "Первоначальное описание"
    return card


def test_card_creation_update_assignment_and_metadata(
    owner, board, new_user, make_card, monkeypatch
):
    client, _ = owner
    _, non_member = new_user("outsider")
    url, detail = board
    doing = detail["columns"][1]
    card = check_card_creation(owner, board, non_member, make_card)
    card_url = f"{url}/cards/{card['id']}"
    assert (
        client.put(
            card_url,
            json={
                "title": "Сохранится только при успехе",
                "column_id": str(uuid4()),
            },
        ).status_code
        == 404
    )
    assert client.get(url).json()["columns"][0]["cards"][0]["title"] == card["title"]
    assert (
        client.put(
            card_url,
            json={
                "title": "Чужой исполнитель",
                "column_id": doing["id"],
                "assignee_id": non_member["id"],
            },
        ).status_code
        == 422
    )

    future = utcnow() + timedelta(days=1)
    monkeypatch.setattr(boards, "utcnow", lambda: future)
    assert (
        client.put(
            card_url,
            json={
                "title": "Исправленная задача",
                "description": "Уточнение",
                "column_id": doing["id"],
                "assignee_id": None,
            },
        ).status_code
        == 204
    )
    columns = client.get(url).json()["columns"]
    assert columns[0]["cards"] == []
    updated = columns[1]["cards"][0]
    assert updated["title"] == "Исправленная задача"
    assert updated["description"] == "Уточнение"
    assert updated["author_id"] == card["author_id"]
    assert updated["assignee_id"] is None
    assert updated["created_at"] == card["created_at"]
    assert updated["updated_at"] > card["updated_at"]
    assert updated["column_id"] == doing["id"]


def test_adding_and_moving_cards_respects_position_instead_of_uuid(owner, board, sessions):
    client, author = owner
    url, detail = board
    column_id = detail["columns"][0]["id"]
    # Порядок UUID противоположен порядку карточек в колонке.
    with sessions() as db:
        db.add_all(
            Card(
                id=UUID(int=card_id),
                board_id=UUID(detail["id"]),
                column_id=UUID(column_id),
                author_id=UUID(author["id"]),
                title=title,
                position=position,
            )
            for position, (card_id, title) in enumerate([(2, "Первая"), (1, "Вторая")])
        )
        db.commit()

    created = client.post(f"{url}/columns/{column_id}/cards", json={"title": "Новая"})
    assert created.status_code == 204
    cards = client.get(url).json()["columns"][0]["cards"]
    assert [card["title"] for card in cards] == ["Первая", "Вторая", "Новая"]

    moved = client.patch(
        f"{url}/cards/{cards[2]['id']}/position",
        json={"column_id": column_id, "before_card_id": cards[1]["id"]},
    )
    assert moved.status_code == 204
    reordered = client.get(url).json()["columns"][0]["cards"]
    assert [card["title"] for card in reordered] == ["Первая", "Новая", "Вторая"]


def test_move_card_reorders_and_moves_between_columns(owner, board, make_card):
    client, _ = owner
    url, detail = board
    todo, doing, _done = detail["columns"]
    first = make_card(client, url, todo["id"], "Первая")
    second = make_card(client, url, todo["id"], "Вторая")
    third = make_card(client, url, doing["id"], "Третья")
    first_url = f"{url}/cards/{first['id']}/position"
    second_url = f"{url}/cards/{second['id']}/position"

    assert (
        client.patch(
            second_url, json={"column_id": todo["id"], "before_card_id": first["id"]}
        ).status_code
        == 204
    )
    assert (
        client.patch(
            first_url, json={"column_id": todo["id"], "before_card_id": first["id"]}
        ).status_code
        == 204
    )
    assert [card["id"] for card in client.get(url).json()["columns"][0]["cards"]] == [
        second["id"],
        first["id"],
    ]

    assert (
        client.patch(
            first_url, json={"column_id": doing["id"], "before_card_id": second["id"]}
        ).status_code
        == 409
    )
    assert (
        client.patch(
            first_url, json={"column_id": doing["id"], "before_card_id": third["id"]}
        ).status_code
        == 204
    )
    assert client.patch(second_url, json={"column_id": doing["id"]}).status_code == 204
    columns = client.get(url).json()["columns"]
    assert columns[0]["cards"] == []
    assert [card["id"] for card in columns[1]["cards"]] == [first["id"], third["id"], second["id"]]


def test_board_identifiers_cannot_reference_another_boards_cards_or_columns(
    owner, board, make_card
):
    client, _account = owner
    url, detail = board
    source_column = detail["columns"][0]["id"]
    card = make_card(client, url, source_column)
    created = client.post("/api/boards", json={"title": "Вторая доска"})
    other_url = f"/api/boards/{created.json()['id']}"
    other_column = client.get(other_url).json()["columns"][0]["id"]
    assert (
        client.post(
            f"{url}/columns/{other_column}/cards", json={"title": "Чужая задача"}
        ).status_code
        == 404
    )
    assert (
        client.patch(f"{url}/columns/{other_column}", json={"title": "Чужая колонка"}).status_code
        == 404
    )
    assert client.delete(f"{other_url}/cards/{card['id']}").status_code == 404
    assert (
        client.patch(
            f"{url}/cards/{card['id']}/position", json={"column_id": other_column}
        ).status_code
        == 404
    )
    assert client.get(url).json()["columns"][0]["cards"][0]["id"] == card["id"]
