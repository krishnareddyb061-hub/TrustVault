"""Integration and tamper-evidence tests for the TrustVault audit system."""

import uuid
from collections.abc import AsyncGenerator, Generator
from contextlib import asynccontextmanager

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import get_storage_backend
from app.core.database import get_db
from app.core.rate_limit import login_rate_limiter
from app.core.security import hash_password
from app.main import app
from app.models.audit_log import AuditLog
from app.models.user import User
from app.services.audit_chain import AuditChainService


class _InMemoryAuditStorage:
    def __init__(self, *, fail_delete: bool = False) -> None:
        self.bucket_name = "trustvault-private"
        self.fail_delete = fail_delete
        self.objects: dict[str, tuple[bytes, str]] = {}

    def put_object(self, *, storage_key: str, content: bytes, content_type: str) -> None:
        self.objects[storage_key] = (content, content_type)

    def open_stream(self, *, storage_key: str):
        data, _ = self.objects[storage_key]
        return iter([data])

    def delete_object(self, *, storage_key: str) -> None:
        if self.fail_delete:
            from app.core.exceptions import StorageError

            raise StorageError("Simulated R2 delete outage.")
        self.objects.pop(storage_key, None)


@asynccontextmanager
async def _audit_test_env(
    pg_session_factory: sessionmaker[Session],
    *,
    fail_delete: bool = False,
) -> AsyncGenerator[_InMemoryAuditStorage, None]:
    login_rate_limiter.reset()
    storage = _InMemoryAuditStorage(fail_delete=fail_delete)

    def _override_get_db() -> Generator[Session, None, None]:
        db = pg_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_storage_backend] = lambda: storage
    try:
        yield storage
    finally:
        app.dependency_overrides.clear()
        login_rate_limiter.reset()


async def _new_user_client(
    *,
    name: str,
    email: str,
    password: str = "StrongPassphrase!2026",
    register: bool = True,
) -> tuple[httpx.AsyncClient, str, str]:
    client = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="https://testserver",
    )
    if register:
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


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_all_ten_canonical_events_and_authorization_rules(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Verifies all 10 required audit events, owner/admin audit access, and non-owner denial."""
    async with _audit_test_env(pg_session_factory):
        owner_client, owner_id, owner_csrf = await _new_user_client(
            name="Owner",
            email="audit-owner@example.com",
        )
        recipient_client, recipient_id, _ = await _new_user_client(
            name="Recipient",
            email="audit-recipient@example.com",
        )
        other_client, other_id, _ = await _new_user_client(
            name="Other",
            email="audit-other@example.com",
        )

        admin_pw = "AdminAuditPass!2026"
        with pg_session_factory() as db:
            db.add(
                User(
                    name="Audit Admin",
                    email="audit-admin@example.com",
                    password_hash=hash_password(admin_pw),
                    role="admin",
                )
            )
            db.commit()

        admin_client, _, _ = await _new_user_client(
            name="Audit Admin",
            email="audit-admin@example.com",
            password=admin_pw,
            register=False,
        )
        anon_client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="https://testserver",
        )
        try:
            # Failed login (must record LOGIN_FAILURE without leaking password)
            secret_bad_pw = "AttemptedSecretPassword!999"
            bad_login = await anon_client.post(
                "/api/auth/login",
                json={"email": "audit-owner@example.com", "password": secret_bad_pw},
            )
            assert bad_login.status_code == 401

            # Upload -> DOCUMENT_UPLOADED
            up = await owner_client.post(
                "/api/documents/upload",
                headers={"X-CSRF-Token": owner_csrf},
                files={"file": ("audit.pdf", b"%PDF-1.7\naudit", "application/pdf")},
            )
            assert up.status_code == 201
            doc_id = up.json()["id"]

            # Share -> DOCUMENT_SHARED
            sh = await owner_client.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": owner_csrf},
                json={"recipient_id": recipient_id, "permission": "view"},
            )
            assert sh.status_code == 201
            share_id = sh.json()["id"]

            # Change permission -> PERMISSION_CHANGED
            ch = await owner_client.patch(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": owner_csrf},
                json={"permission": "download"},
            )
            assert ch.status_code == 200

            # View & Download -> DOCUMENT_VIEWED, DOCUMENT_DOWNLOADED
            assert (await recipient_client.get(f"/api/documents/{doc_id}/view")).status_code == 200
            assert (
                await recipient_client.get(f"/api/documents/{doc_id}/download")
            ).status_code == 200

            # Revoke -> ACCESS_REVOKED
            rv = await owner_client.delete(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": owner_csrf},
            )
            assert rv.status_code == 200

            # Delete -> DOCUMENT_DELETED
            dl = await owner_client.delete(
                f"/api/documents/{doc_id}",
                headers={"X-CSRF-Token": owner_csrf},
            )
            assert dl.status_code == 200

            # Verify all 10 required canonical event names exist in PostgreSQL
            with pg_session_factory() as db:
                all_rows = db.execute(select(AuditLog)).scalars().all()
                actions = {r.action for r in all_rows}
                expected_actions = {
                    "USER_REGISTERED",
                    "LOGIN_SUCCESS",
                    "LOGIN_FAILURE",
                    "DOCUMENT_UPLOADED",
                    "DOCUMENT_SHARED",
                    "PERMISSION_CHANGED",
                    "ACCESS_REVOKED",
                    "DOCUMENT_VIEWED",
                    "DOCUMENT_DOWNLOADED",
                    "DOCUMENT_DELETED",
                }
                assert expected_actions.issubset(actions)

                # Password must never appear in any audit row
                for row in all_rows:
                    assert secret_bad_pw not in str(row.event_metadata)

            # Audit endpoint authorization:
            # Unauthenticated -> 401
            assert (await anon_client.get(f"/api/audit/documents/{doc_id}")).status_code == 401
            assert (await anon_client.get("/api/audit/verify")).status_code == 401

            # Ordinary users (recipient & unrelated user) cannot read owner's document audit logs
            assert (
                await recipient_client.get(f"/api/audit/documents/{doc_id}")
            ).status_code == 403
            assert (
                await other_client.get(f"/api/audit/documents/{doc_id}")
            ).status_code == 403

            # Owner can read audit logs for their own (even deleted) document
            owner_audit = await owner_client.get(f"/api/audit/documents/{doc_id}")
            assert owner_audit.status_code == 200
            doc_actions = {item["action"] for item in owner_audit.json()["items"]}
            assert {
                "DOCUMENT_UPLOADED",
                "DOCUMENT_SHARED",
                "PERMISSION_CHANGED",
                "DOCUMENT_VIEWED",
                "DOCUMENT_DOWNLOADED",
                "ACCESS_REVOKED",
                "DOCUMENT_DELETED",
                "AUDIT_LOG_READ",
            }.issubset(doc_actions)
            assert all(
                item["actor_id"] in {owner_id, recipient_id, other_id}
                for item in owner_audit.json()["items"]
            )

            # Non-admin (even document owner) cannot call /api/audit/verify
            assert (await owner_client.get("/api/audit/verify")).status_code == 403

            # Admin can read document audit logs AND verify global hash chain
            admin_audit = await admin_client.get(f"/api/audit/documents/{doc_id}")
            assert admin_audit.status_code == 200

            verify_resp = await admin_client.get("/api/audit/verify")
            assert verify_resp.status_code == 200
            vbody = verify_resp.json()
            assert vbody["valid"] is True
            assert vbody["checked_count"] >= 10
            assert vbody["latest_anchor"] is not None

            # User feed (/api/audit/me) & Admin overview endpoints (/recent, /admin/summary)
            owner_feed = await owner_client.get("/api/audit/me")
            assert owner_feed.status_code == 200
            assert owner_feed.json()["total"] >= 1

            assert (await owner_client.get("/api/audit/recent")).status_code == 403
            assert (await owner_client.get("/api/audit/admin/summary")).status_code == 403

            admin_recent = await admin_client.get("/api/audit/recent")
            assert admin_recent.status_code == 200
            assert admin_recent.json()["total"] >= 10

            admin_summary = await admin_client.get("/api/audit/admin/summary")
            assert admin_summary.status_code == 200
            sbody = admin_summary.json()
            assert sbody["total_users"] >= 4
            assert sbody["chain_verification"]["valid"] is True

            # Audit mutation HTTP methods must not exist (405 Method Not Allowed)
            for method in ("POST", "PUT", "PATCH", "DELETE"):
                mut = await admin_client.request(method, f"/api/audit/documents/{doc_id}")
                assert mut.status_code == 405
        finally:
            await owner_client.aclose()
            await recipient_client.aclose()
            await other_client.aclose()
            await admin_client.aclose()
            await anon_client.aclose()


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_failed_delete_does_not_emit_success_audit(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Failed R2 deletion must roll back soft-delete and emit FAILURE, never SUCCESS."""
    async with _audit_test_env(pg_session_factory, fail_delete=True):
        owner_client, _, owner_csrf = await _new_user_client(
            name="Owner",
            email="del-fail@example.com",
        )
        try:
            up = await owner_client.post(
                "/api/documents/upload",
                headers={"X-CSRF-Token": owner_csrf},
                files={"file": ("keep.txt", b"do not delete", "text/plain")},
            )
            doc_id = up.json()["id"]

            del_resp = await owner_client.delete(
                f"/api/documents/{doc_id}",
                headers={"X-CSRF-Token": owner_csrf},
            )
            assert del_resp.status_code == 502

            # Document remains accessible and no DOCUMENT_DELETED SUCCESS was logged
            assert (await owner_client.get(f"/api/documents/{doc_id}/metadata")).status_code == 200

            with pg_session_factory() as db:
                success_dels = db.execute(
                    select(AuditLog).where(
                        AuditLog.action == "DOCUMENT_DELETED",
                        AuditLog.outcome == "SUCCESS",
                    )
                ).scalars().all()
                fail_dels = db.execute(
                    select(AuditLog).where(
                        AuditLog.action == "DOCUMENT_DELETED",
                        AuditLog.outcome == "FAILURE",
                    )
                ).scalars().all()
                assert success_dels == []
                assert len(fail_dels) == 1
        finally:
            await owner_client.aclose()


@pytest.mark.integration
@pytest.mark.security
def test_duplicate_retry_deduplication(db_session: Session) -> None:
    """Retrying append_event with the same idempotency_key produces exactly one audit entry."""
    e1 = AuditChainService.append_event(
        db_session,
        action="DOCUMENT_UPLOADED",
        resource_type="document",
        outcome="SUCCESS",
        idempotency_key="upload-retry-abc-123",
        commit=True,
    )
    e2 = AuditChainService.append_event(
        db_session,
        action="DOCUMENT_UPLOADED",
        resource_type="document",
        outcome="SUCCESS",
        idempotency_key="upload-retry-abc-123",
        commit=True,
    )
    assert e1.id == e2.id
    assert e1.sequence_number == e2.sequence_number

    # Direct raw SQL insert with duplicate idempotency_key blocked by partial unique index
    with pytest.raises(IntegrityError):
        db_session.execute(
            text(
                """
                INSERT INTO audit_logs (
                    action, resource_type, outcome, idempotency_key,
                    previous_hash, entry_hash
                ) VALUES (
                    'DOCUMENT_UPLOADED', 'document', 'SUCCESS', 'upload-retry-abc-123',
                    :prev_h, :entry_h
                )
                """
            ),
            {"prev_h": "0" * 64, "entry_h": "a" * 64},
        )
        db_session.commit()
    db_session.rollback()

    assert AuditChainService.verify_chain(db_session).valid is True


@pytest.mark.integration
@pytest.mark.security
def test_tamper_detection_for_modified_deleted_missing_and_broken_chain(
    db_session: Session,
) -> None:
    """Simulates privileged DB tampering to prove verify_chain & anchors detect every case."""
    e1 = AuditChainService.append_event(
        db_session,
        action="USER_REGISTERED",
        resource_type="user",
        outcome="SUCCESS",
        commit=True,
    )
    e2 = AuditChainService.append_event(
        db_session,
        action="LOGIN_SUCCESS",
        resource_type="session",
        outcome="SUCCESS",
        commit=True,
    )
    e3 = AuditChainService.append_event(
        db_session,
        action="DOCUMENT_UPLOADED",
        resource_type="document",
        outcome="SUCCESS",
        commit=True,
    )
    anchor_3 = AuditChainService.get_latest_anchor(db_session)
    assert anchor_3 is not None

    # 1. Tamper payload (modify action on row 2) -> HMAC verification catches it
    db_session.execute(
        text("ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_prevent_update_delete")
    )
    db_session.execute(
        text("UPDATE audit_logs SET action = 'TAMPERED' WHERE id = :eid"),
        {"eid": e2.id},
    )
    db_session.commit()

    mod_result = AuditChainService.verify_chain(db_session)
    assert mod_result.valid is False
    assert mod_result.first_broken_sequence == e2.sequence_number

    # Restore row 2 action to test broken previous_hash next
    db_session.execute(
        text("UPDATE audit_logs SET action = 'LOGIN_SUCCESS' WHERE id = :eid"),
        {"eid": e2.id},
    )
    # 2. Break hash chain linkage on row 3
    db_session.execute(
        text("UPDATE audit_logs SET previous_hash = :bad WHERE id = :eid"),
        {"bad": "f" * 64, "eid": e3.id},
    )
    db_session.commit()

    broken_result = AuditChainService.verify_chain(db_session)
    assert broken_result.valid is False
    assert broken_result.first_broken_sequence == e3.sequence_number

    # Restore row 3 previous_hash and verify clean
    db_session.execute(
        text("UPDATE audit_logs SET previous_hash = :good WHERE id = :eid"),
        {"good": e2.entry_hash, "eid": e3.id},
    )
    db_session.commit()
    assert AuditChainService.verify_chain(db_session, expected_anchor=anchor_3).valid is True

    # 3. Delete tail record (row 3) -> external anchor detects tail truncation!
    db_session.execute(
        text("DELETE FROM audit_logs WHERE id = :eid"),
        {"eid": e3.id},
    )
    db_session.commit()
    tail_del_result = AuditChainService.verify_chain(db_session, expected_anchor=anchor_3)
    assert tail_del_result.valid is False
    assert tail_del_result.first_broken_sequence == anchor_3.sequence_number

    # 4. Delete genesis/earlier record (row 1) -> missing entry breaks row 2's previous_hash!
    db_session.execute(
        text("DELETE FROM audit_logs WHERE id = :eid"),
        {"eid": e1.id},
    )
    db_session.commit()
    missing_result = AuditChainService.verify_chain(db_session)
    assert missing_result.valid is False
    assert missing_result.first_broken_sequence == e2.sequence_number
