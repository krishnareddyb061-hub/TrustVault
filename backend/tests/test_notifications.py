"""Integration and security tests for document-sharing notifications."""

from collections.abc import AsyncGenerator, Generator, Iterator
from datetime import datetime, timedelta, timezone
import uuid

from fastapi.testclient import TestClient
import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import get_storage_backend
from app.core.database import get_db
from app.core.rate_limit import login_rate_limiter
from app.main import app
from app.models.document_share import DocumentShare
from app.repositories.notification_repository import NotificationRepository


class _MemoryNotificationStorage:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    @property
    def bucket_name(self) -> str:
        return "test-bucket"

    def put_object(self, *, storage_key: str, content: bytes, content_type: str) -> None:
        self.objects[storage_key] = content

    def open_stream(self, *, storage_key: str) -> Iterator[bytes]:
        yield self.objects[storage_key]

    def delete_object(self, *, storage_key: str) -> None:
        self.objects.pop(storage_key, None)


async def _make_client_actor(
    *,
    name: str,
    email: str,
    password: str = "StrongPassphrase!2026",
) -> tuple[httpx.AsyncClient, str, str]:
    client = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="https://testserver",
    )
    reg = await client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": password},
    )
    assert reg.status_code == 201
    login = await client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )
    assert login.status_code == 200
    body = login.json()
    client.headers["X-Tab-Session"] = body["tab_token"]
    return client, body["user"]["id"], body["csrf_token"]


async def _notif_env(
    pg_session_factory: sessionmaker[Session],
) -> AsyncGenerator[_MemoryNotificationStorage, None]:
    login_rate_limiter.reset()
    storage = _MemoryNotificationStorage()

    def _override_db() -> Generator[Session, None, None]:
        db = pg_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_storage_backend] = lambda: storage
    try:
        yield storage
    finally:
        app.dependency_overrides.clear()
        login_rate_limiter.reset()


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_document_sharing_notifications_ownership_dedup_revocation_and_expiry(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Covers recipient delivery, sender isolation, User 3 denial, read-all, delete, revoke, and expiry."""
    async for _storage in _notif_env(pg_session_factory):
        u1, _u1_id, u1_csrf = await _make_client_actor(name="User 1", email="u1@example.com")
        u2, u2_id, u2_csrf = await _make_client_actor(name="User 2", email="u2@example.com")
        u3, _u3_id, u3_csrf = await _make_client_actor(name="User 3", email="u3@example.com")
        try:
            # 1. User 1 uploads two documents
            up1 = await u1.post(
                "/api/documents/upload",
                headers={"X-CSRF-Token": u1_csrf},
                files={"file": ("Project_Report.pdf", b"%PDF-1.7\nProject report", "application/pdf")},
            )
            assert up1.status_code == 201
            doc1_id = up1.json()["id"]

            up2 = await u1.post(
                "/api/documents/upload",
                headers={"X-CSRF-Token": u1_csrf},
                files={"file": ("Board_Notes.pdf", b"%PDF-1.7\nBoard notes", "application/pdf")},
            )
            assert up2.status_code == 201
            doc2_id = up2.json()["id"]

            # 2. User 1 shares doc1 (View Only) and doc2 (Download) with User 2
            sh1 = await u1.post(
                f"/api/documents/{doc1_id}/share",
                headers={"X-CSRF-Token": u1_csrf},
                json={"recipient_email": "u2@example.com", "permission": "view"},
            )
            assert sh1.status_code == 201
            share1_id = uuid.UUID(sh1.json()["id"])

            sh2 = await u1.post(
                f"/api/documents/{doc2_id}/share",
                headers={"X-CSRF-Token": u1_csrf},
                json={"recipient_email": "u2@example.com", "permission": "download"},
            )
            assert sh2.status_code == 201

            # 3. Retrying duplicate share returns 409 and does NOT duplicate notification
            dup_share = await u1.post(
                f"/api/documents/{doc1_id}/share",
                headers={"X-CSRF-Token": u1_csrf},
                json={"recipient_email": "u2@example.com", "permission": "view"},
            )
            assert dup_share.status_code == 409

            with pg_session_factory() as db:
                row1 = NotificationRepository.create_idempotent(
                    db,
                    recipient_id=uuid.UUID(u2_id),
                    sender_id=uuid.UUID(_u1_id),
                    document_id=uuid.UUID(doc1_id),
                    share_id=share1_id,
                    title="dup",
                    message="dup",
                )
                assert row1.share_id == share1_id

            # 4. Sender User 1 has 0 recipient notifications; User 3 has 0
            u1_notifs = await u1.get("/api/notifications")
            assert u1_notifs.status_code == 200
            assert u1_notifs.json()["unread_count"] == 0
            assert u1_notifs.json()["total"] == 0

            u3_notifs = await u3.get("/api/notifications")
            assert u3_notifs.status_code == 200
            assert u3_notifs.json()["total"] == 0

            # 5. User 2 sees 2 unread notifications with safe fields (no storage keys)
            unread_res = await u2.get("/api/notifications/unread-count")
            assert unread_res.status_code == 200
            assert unread_res.json()["unread_count"] == 2

            list_res = await u2.get("/api/notifications")
            assert list_res.status_code == 200
            body = list_res.json()
            assert body["unread_count"] == 2
            assert body["total"] == 2
            first = next(n for n in body["items"] if n["document_id"] == doc1_id)
            assert first["title"] == "New document shared with you"
            assert "Project_Report.pdf" in first["message"]
            assert first["permission"] == "view"
            assert first["share_status"] == "active"
            assert first["is_read"] is False
            assert "storage_key" not in first

            # 6. User 2 sees both in GET /api/shared-with-me with unread indicator
            shared_alias = await u2.get("/api/shared-with-me")
            assert shared_alias.status_code == 200
            assert shared_alias.json()["total"] == 2
            assert all(item["is_unread"] is True for item in shared_alias.json()["items"])

            # 7. Cross-user authorization: User 3 cannot mark or delete User 2's notification
            notif1_id = first["id"]
            assert (
                await u3.patch(
                    f"/api/notifications/{notif1_id}/read",
                    headers={"X-CSRF-Token": u3_csrf},
                )
            ).status_code == 403
            assert (
                await u3.delete(
                    f"/api/notifications/{notif1_id}",
                    headers={"X-CSRF-Token": u3_csrf},
                )
            ).status_code == 403

            # 8. User 2 marks first notification read -> unread_count becomes 1
            mark_one = await u2.patch(
                f"/api/notifications/{notif1_id}/read",
                headers={"X-CSRF-Token": u2_csrf},
            )
            assert mark_one.status_code == 200
            assert mark_one.json()["is_read"] is True
            assert (await u2.get("/api/notifications/unread-count")).json()["unread_count"] == 1

            # 9. Mark all as read -> unread_count becomes 0
            mark_all = await u2.patch(
                "/api/notifications/read-all",
                headers={"X-CSRF-Token": u2_csrf},
            )
            assert mark_all.status_code == 200
            assert mark_all.json()["marked_read"] == 1
            assert (await u2.get("/api/notifications/unread-count")).json()["unread_count"] == 0

            # 10. Revoke share1 -> notification status shows revoked and document view fails 403
            rev = await u1.delete(
                f"/api/documents/{doc1_id}/shares/{share1_id}",
                headers={"X-CSRF-Token": u1_csrf},
            )
            assert rev.status_code == 200

            after_rev = await u2.get("/api/notifications")
            rev_item = next(n for n in after_rev.json()["items"] if n["document_id"] == doc1_id)
            assert rev_item["share_status"] == "revoked"
            assert (await u2.get(f"/api/documents/{doc1_id}/view")).status_code == 403

            # 11. Expire share2 -> notification status shows expired and document view fails 403
            with pg_session_factory() as db:
                share2_row = db.execute(
                    select(DocumentShare).where(DocumentShare.document_id == uuid.UUID(doc2_id))
                ).scalar_one()
                share2_row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=5)
                db.commit()

            after_exp = await u2.get("/api/notifications")
            exp_item = next(n for n in after_exp.json()["items"] if n["document_id"] == doc2_id)
            assert exp_item["share_status"] == "expired"
            assert (await u2.get(f"/api/documents/{doc2_id}/view")).status_code == 403

            # include_inactive=true exposes expired and revoked status cleanly
            all_shared = await u2.get("/api/shared-with-me?include_inactive=true")
            assert all_shared.status_code == 200
            statuses = {i["document_id"]: i["status"] for i in all_shared.json()["items"]}
            assert statuses == {doc1_id: "revoked", doc2_id: "expired"}

            # 12. User 2 deletes their notification cleanly
            del_res = await u2.delete(
                f"/api/notifications/{notif1_id}",
                headers={"X-CSRF-Token": u2_csrf},
            )
            assert del_res.status_code == 200
            assert (await u2.get("/api/notifications")).json()["total"] == 1
        finally:
            await u1.aclose()
            await u2.aclose()
            await u3.aclose()


@pytest.mark.integration
@pytest.mark.security
def test_websocket_notifications_require_auth_and_deliver_real_time_share_events(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """WebSocket rejects bad tab bindings and delivers share notifications only to recipient room."""
    login_rate_limiter.reset()
    storage = _MemoryNotificationStorage()

    def _override_db() -> Generator[Session, None, None]:
        db = pg_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_storage_backend] = lambda: storage
    try:
        with (
            TestClient(app, base_url="https://testserver") as sender_tc,
            TestClient(app, base_url="https://testserver") as recipient_tc,
        ):
            for name, email, tc in (
                ("WS Sender", "ws-sender@example.com", sender_tc),
                ("WS Recipient", "ws-recipient@example.com", recipient_tc),
            ):
                assert (
                    tc.post(
                        "/api/auth/register",
                        json={
                            "name": name,
                            "email": email,
                            "password": "StrongPassphrase!2026",
                        },
                    ).status_code
                    == 201
                )

            s_login = sender_tc.post(
                "/api/auth/login",
                json={"email": "ws-sender@example.com", "password": "StrongPassphrase!2026"},
            ).json()
            sender_tc.headers["X-Tab-Session"] = s_login["tab_token"]
            s_csrf = s_login["csrf_token"]

            r_login = recipient_tc.post(
                "/api/auth/login",
                json={"email": "ws-recipient@example.com", "password": "StrongPassphrase!2026"},
            ).json()
            r_tab = r_login["tab_token"]

            # Bad tab token over WS must be rejected cleanly
            with recipient_tc.websocket_connect("wss://testserver/api/notifications/ws") as bad_ws:
                bad_ws.send_json({"type": "auth", "tab_token": "invalid-tab-token"})
                with pytest.raises(Exception):
                    bad_ws.receive_json()

            # Valid WS auth joins recipient's room and receives live NOTIFICATION_CREATED
            with recipient_tc.websocket_connect("wss://testserver/api/notifications/ws") as ok_ws:
                ok_ws.send_json({"type": "auth", "tab_token": r_tab})
                assert ok_ws.receive_json() == {"type": "AUTH_OK"}

                up = sender_tc.post(
                    "/api/documents/upload",
                    headers={"X-CSRF-Token": s_csrf},
                    files={"file": ("LiveAlert.pdf", b"%PDF-1.7\nlive", "application/pdf")},
                )
                assert up.status_code == 201
                doc_id = up.json()["id"]

                sh = sender_tc.post(
                    f"/api/documents/{doc_id}/share",
                    headers={"X-CSRF-Token": s_csrf},
                    json={"recipient_email": "ws-recipient@example.com", "permission": "view"},
                )
                assert sh.status_code == 201

                event = ok_ws.receive_json()
                assert event["type"] == "NOTIFICATION_CREATED"
                assert event["notification"]["document_id"] == doc_id
                assert event["notification"]["permission"] == "view"
    finally:
        app.dependency_overrides.clear()
        login_rate_limiter.reset()
