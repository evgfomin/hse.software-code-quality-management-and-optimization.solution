from urllib.parse import quote
from uuid import UUID, uuid4

from app import boards
from app.models import Attachment

from conftest import api_timestamp


def check_stored_attachment(client, url, card, attachment):
    reloaded = client.get(url).json()["columns"][0]["cards"][0]
    [stored] = reloaded["attachments"]
    assert stored["id"] == attachment["id"]
    assert stored["filename"] == attachment["filename"]
    assert stored["size"] == attachment["size"]
    assert api_timestamp(stored["created_at"]) == api_timestamp(attachment["created_at"])
    assert api_timestamp(reloaded["updated_at"]) >= api_timestamp(card["updated_at"])


def test_attachment_round_trip_and_delete(owner, board, new_user, make_card):
    client, _ = owner
    url, detail = board
    card = make_card(client, url, detail["columns"][0]["id"])
    files = f"{url}/cards/{card['id']}/attachments"
    contents = b"\x00\x01\xff"
    uploaded = client.post(files, files={"file": ("..\\folder\\схема.txt", contents, "text/plain")})
    assert uploaded.status_code == 201
    attachment = uploaded.json()
    assert set(attachment) == {"id", "filename", "size", "created_at"}
    assert attachment["filename"] == "схема.txt"
    assert attachment["size"] == len(contents)
    check_stored_attachment(client, url, card, attachment)

    download = f"{files}/{attachment['id']}"
    response = client.get(download)
    assert response.status_code == 200
    assert response.content == contents
    assert response.headers["content-type"] == "application/octet-stream"
    assert response.headers["content-disposition"] == "attachment; filename*=UTF-8''" + quote(
        "схема.txt"
    )
    outsider, _ = new_user("outsider")
    assert outsider.get(download).status_code == 404
    assert outsider.post(files, files={"file": ("s.txt", contents)}).status_code == 404
    assert outsider.delete(download).status_code == 404

    assert client.delete(download).status_code == 204
    check_missing_attachment(client, download)
    assert client.get(url).json()["columns"][0]["cards"][0]["attachments"] == []


def test_attachment_size_limit_and_fallback_filename(owner, board, make_card, monkeypatch):
    monkeypatch.setattr(boards, "MAX_FILE_SIZE", 4)
    client, _account = owner
    url, detail = board
    card = make_card(client, url, detail["columns"][0]["id"])
    files = f"{url}/cards/{card['id']}/attachments"
    assert client.post(files, files={"file": ("big.txt", b"12345")}).status_code == 413
    assert client.get(url).json()["columns"][0]["cards"][0]["attachments"] == []
    boundary = client.post(files, files={"file": ("   ", b"1234")})
    assert boundary.status_code == 201
    assert boundary.json()["size"] == 4
    assert boundary.json()["filename"] == "Файл"
    assert (
        client.post(
            f"{url}/cards/{uuid4()}/attachments", files={"file": ("test.txt", b"a")}
        ).status_code
        == 404
    )


def check_missing_attachment(client, path):
    for request in (client.get, client.delete):
        response = request(path)
        assert response.status_code == 404
        assert response.json() == {"detail": "Файл не найден."}


def test_attachments_are_scoped_to_card_and_deleted_with_it(owner, board, make_card, sessions):
    client, _ = owner
    url, detail = board
    column_id = detail["columns"][0]["id"]
    card = make_card(client, url, column_id)
    other = make_card(client, url, column_id)
    card_url = f"{url}/cards/{card['id']}"
    attached = client.post(card_url + "/attachments", files={"file": ("file.txt", b"test")})
    assert attached.status_code == 201
    attachment_id = attached.json()["id"]
    check_missing_attachment(client, f"{url}/cards/{other['id']}/attachments/{attachment_id}")
    assert client.get(f"{card_url}/attachments/{attachment_id}").content == b"test"
    assert client.delete(card_url).status_code == 204
    with sessions() as db:
        assert db.get(Attachment, UUID(attachment_id)) is None
