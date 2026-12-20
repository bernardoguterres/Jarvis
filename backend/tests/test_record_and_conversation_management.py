"""D126: structured records can be edited (keeping the previous state),
restored from the archive and permanently deleted; conversations can be
renamed, archived, restored and permanently deleted."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient


def _create_task(client: TestClient, title: str = "Pay rent") -> dict:
    resp = client.post(
        "/api/domains/life/records",
        json={"record_type": "life_task", "occurred_at": "2026-11-30T10:00:00Z", "payload": {"title": title}},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _recall_titles(client: TestClient, q: str) -> list[str]:
    resp = client.get("/api/recall/search", params={"q": q})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    results = body["results"] if isinstance(body, dict) else body
    return [r["title"] for r in results]


def test_edit_record_keeps_previous_version(client: TestClient) -> None:
    record = _create_task(client)
    resp = client.post(
        f"/api/records/{record['id']}/edit",
        json={"payload": {"title": "Pay rent and bills", "due_date": "2026-12-01"}, "change_reason": "typo"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["payload"]["title"] == "Pay rent and bills"
    assert resp.json()["record_type"] == "life_task"

    history = client.get(f"/api/records/{record['id']}/history").json()
    assert len(history) == 1
    assert history[0]["version_number"] == 1
    assert history[0]["payload"]["title"] == "Pay rent"
    assert history[0]["change_reason"] == "typo"

    # A second edit adds version 2; an edit that changes nothing adds none.
    client.post(f"/api/records/{record['id']}/edit", json={"occurred_at": "2026-11-29T09:00:00Z"})
    client.post(f"/api/records/{record['id']}/edit", json={"occurred_at": "2026-11-29T09:00:00Z"})
    history = client.get(f"/api/records/{record['id']}/history").json()
    assert [v["version_number"] for v in history] == [2, 1]


def test_edit_record_validates_against_its_own_type(client: TestClient) -> None:
    record = _create_task(client)
    bad = client.post(f"/api/records/{record['id']}/edit", json={"payload": {"title": ""}})
    assert bad.status_code == 422
    wrong_type = client.post(f"/api/records/{record['id']}/edit", json={"payload": {"weight_kg": 70}})
    assert wrong_type.status_code == 422
    assert client.get(f"/api/records/{record['id']}/history").json() == []
    assert client.post("/api/records/missing/edit", json={"payload": {"title": "x"}}).status_code == 404


def test_record_edit_and_restore_update_recall(client: TestClient) -> None:
    record = _create_task(client, "Renew passport")
    assert "Renew passport" in _recall_titles(client, "passport")
    client.post(f"/api/records/{record['id']}/edit", json={"payload": {"title": "Renew visa"}})
    assert "Renew passport" not in _recall_titles(client, "passport")
    assert "Renew visa" in _recall_titles(client, "visa")

    client.post(f"/api/records/{record['id']}/archive")
    assert "Renew visa" not in _recall_titles(client, "visa")
    restored = client.post(f"/api/records/{record['id']}/unarchive")
    assert restored.status_code == 200 and restored.json()["archived_at"] is None
    assert "Renew visa" in _recall_titles(client, "visa")


def test_record_permanent_delete_needs_archive_and_confirmation(client: TestClient, data_dir: Path) -> None:
    record = _create_task(client, "Cancel gym")
    client.post(f"/api/records/{record['id']}/edit", json={"payload": {"title": "Cancel gym membership"}})

    not_archived = client.post(f"/api/records/{record['id']}/delete", json={"confirm": "delete"})
    assert not_archived.status_code == 422

    client.post(f"/api/records/{record['id']}/archive")
    wrong = client.post(f"/api/records/{record['id']}/delete", json={"confirm": "yes"})
    assert wrong.status_code == 422

    ok = client.post(f"/api/records/{record['id']}/delete", json={"confirm": "delete"})
    assert ok.status_code == 204
    assert client.get(f"/api/records/{record['id']}/history").status_code == 404
    listed = client.get("/api/domains/life/records", params={"include_archived": True}).json()
    assert all(r["id"] != record["id"] for r in listed)
    assert list((data_dir / "backups").rglob("*pre_delete*")), "a rollback backup is taken first"


def _general_conversation_with_message(client: TestClient, title: str, text: str) -> str:
    conv = client.post("/api/general/conversations", json={"title": title}).json()
    resp = client.post(f"/api/conversations/{conv['id']}/messages", json={"role": "user", "content": text})
    assert resp.status_code == 201
    return conv["id"]


def test_rename_conversation(client: TestClient) -> None:
    conv_id = _general_conversation_with_message(client, "Old name", "quarterly zebra plan")
    resp = client.post(f"/api/conversations/{conv_id}/rename", json={"title": "  New name  "})
    assert resp.status_code == 200 and resp.json()["title"] == "New name"
    assert client.post(f"/api/conversations/{conv_id}/rename", json={"title": "   "}).status_code == 422
    assert "New name" in _recall_titles(client, "zebra")


def test_archive_and_restore_conversation_hides_it_from_recall(client: TestClient) -> None:
    conv_id = _general_conversation_with_message(client, "Trip ideas", "lisbon tram route")
    assert "Trip ideas" in _recall_titles(client, "tram")
    archived = client.post(f"/api/conversations/{conv_id}/archive")
    assert archived.status_code == 200 and archived.json()["archived_at"] is not None
    assert "Trip ideas" not in _recall_titles(client, "tram")
    # Still listed, so it can be restored from the conversation list.
    assert any(c["id"] == conv_id for c in client.get("/api/general/conversations").json())
    client.post(f"/api/conversations/{conv_id}/unarchive")
    assert "Trip ideas" in _recall_titles(client, "tram")


def test_permanent_delete_conversation(client: TestClient) -> None:
    conv_id = _general_conversation_with_message(client, "Scratch", "throwaway walrus note")
    message_id = client.get(f"/api/conversations/{conv_id}/messages").json()[0]["id"]
    # A record logged from one of its messages survives the delete.
    record = client.post(
        "/api/domains/life/records",
        json={
            "record_type": "life_task",
            "occurred_at": "2026-11-30T10:00:00Z",
            "payload": {"title": "Kept task"},
            "source_message_id": message_id,
        },
    ).json()

    assert client.post(f"/api/conversations/{conv_id}/delete", json={"confirm": "delete"}).status_code == 422
    client.post(f"/api/conversations/{conv_id}/archive")
    assert client.post(f"/api/conversations/{conv_id}/delete", json={"confirm": "nope"}).status_code == 422
    assert client.post(f"/api/conversations/{conv_id}/delete", json={"confirm": "Delete"}).status_code == 204

    assert client.get(f"/api/conversations/{conv_id}/messages").status_code == 404
    assert all(c["id"] != conv_id for c in client.get("/api/general/conversations").json())
    assert _recall_titles(client, "walrus") == []
    kept = client.get("/api/domains/life/records").json()
    assert any(r["id"] == record["id"] for r in kept)


def test_delete_single_message(client: TestClient) -> None:
    """D129: deleting a message removes only that message; others stay."""
    conv_id = _general_conversation_with_message(client, "Mixed", "keep this note")
    second = client.post(f"/api/conversations/{conv_id}/messages", json={"role": "user", "content": "remove this otter note"}).json()
    resp = client.post(f"/api/conversations/{conv_id}/messages/{second['id']}/delete")
    assert resp.status_code == 200 and resp.json() == [second["id"]]
    remaining = [m["content"] for m in client.get(f"/api/conversations/{conv_id}/messages").json()]
    assert remaining == ["keep this note"]
    assert _recall_titles(client, "otter") == []
    assert client.post(f"/api/conversations/{conv_id}/messages/{second['id']}/delete").status_code == 404
    other = client.post("/api/general/conversations", json={"title": "Other"}).json()
    first_id = client.get(f"/api/conversations/{conv_id}/messages").json()[0]["id"]
    assert client.post(f"/api/conversations/{other['id']}/messages/{first_id}/delete").status_code == 404


def test_deleting_a_question_also_deletes_its_reply(client_with_fake_provider: TestClient) -> None:
    client = client_with_fake_provider
    conv = client.post("/api/general/conversations", json={"title": "Turn"}).json()
    turn = client.post(
        f"/api/conversations/{conv['id']}/turns",
        json={"content": "how is the weather", "idempotency_key": "k-1", "additional_domain_ids": []},
    )
    assert turn.status_code in (200, 201), turn.text
    messages = client.get(f"/api/conversations/{conv['id']}/messages").json()
    assert [m["role"] for m in messages] == ["user", "assistant"]
    user_id, reply_id = messages[0]["id"], messages[1]["id"]
    resp = client.post(f"/api/conversations/{conv['id']}/messages/{user_id}/delete")
    assert resp.status_code == 200 and set(resp.json()) == {user_id, reply_id}
    assert client.get(f"/api/conversations/{conv['id']}/messages").json() == []


def test_deleting_only_a_reply_keeps_the_question(client_with_fake_provider: TestClient) -> None:
    client = client_with_fake_provider
    conv = client.post("/api/general/conversations", json={"title": "Turn 2"}).json()
    client.post(
        f"/api/conversations/{conv['id']}/turns",
        json={"content": "tell me something", "idempotency_key": "k-2", "additional_domain_ids": []},
    )
    messages = client.get(f"/api/conversations/{conv['id']}/messages").json()
    resp = client.post(f"/api/conversations/{conv['id']}/messages/{messages[1]['id']}/delete")
    assert resp.status_code == 200 and resp.json() == [messages[1]["id"]]
    assert [m["role"] for m in client.get(f"/api/conversations/{conv['id']}/messages").json()] == ["user"]
