"""Security and concurrency tests for document viewing (/view) and downloading (/download)."""

import uuid
from collections.abc import AsyncGenerator, Generator, Iterator
from contextlib import asynccontextmanager

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import get_storage_backend
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import StorageError
from app.core.rate_limit import login_rate_limiter
from app.core.security import hash_password
from app.main import app
from app.models.audit_log import AuditLog
from app.models.user import User
from app.services.audit_chain import AuditChainService


class _TrackingStreamStorage:
    """In-memory StorageBackend tracking every open_stream call to prove authz precedes storage."""

    def __init__(self, *, fail_stream: bool = False) -> None:
        self.bucket_name = "trustvault-private"
        self.fail_stream = fail_stream
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.stream_calls: list[str] = []

    def put_object(self, *, storage_key: str, content: bytes, content_type: str) -> None:
        self.objects[storage_key] = (content, content_type)

    def open_stream(self, *, storage_key: str) -> Iterator[bytes]:
        self.stream_calls.append(storage_key)
        if self.fail_stream:
            raise StorageError("Simulated R2 read failure.")
        data, _ = self.objects[storage_key]
        # Yield in multiple chunks to verify StreamingResponse behavior.
        midpoint = max(1, len(data) // 2)
        return iter([data[:midpoint], data[midpoint:]])

    def delete_object(self, *, storage_key: str) -> None:
        self.objects.pop(storage_key, None)


@asynccontextmanager
async def _access_test_env(
    pg_session_factory: sessionmaker[Session],
    *,
    fail_stream: bool = False,
) -> AsyncGenerator[_TrackingStreamStorage, None]:
    login_rate_limiter.reset()
    storage = _TrackingStreamStorage(fail_stream=fail_stream)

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


async def _new_client(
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


async def _upload_sample_pdf(
    client: httpx.AsyncClient,
    *,
    csrf: str,
    filename: str = "briefing.pdf",
    payload: bytes = b"%PDF-1.7\nconfidential-trustvault-content",
) -> str:
    resp = await client.post(
        "/api/documents/upload",
        headers={"X-CSRF-Token": csrf},
        files={"file": (filename, payload, "application/pdf")},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_view_only_cannot_download_download_allows_both_and_revocation_blocks_old_urls(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Enforces owner, view-only, download, and immediate post-revocation URL denial."""
    pdf_payload = b"%PDF-1.7\nclassified-quarterly-report"
    async with _access_test_env(pg_session_factory) as storage:
        owner_client, _owner_id, owner_csrf = await _new_client(
            name="Owner",
            email="owner-access@example.com",
        )
        recipient_client, recipient_id, _ = await _new_client(
            name="Recipient",
            email="recipient-access@example.com",
        )
        unauth_client, _unauth_id, _ = await _new_client(
            name="Unauthorized",
            email="unauth-access@example.com",
        )
        anon_client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="https://testserver",
        )
        try:
            doc_id = await _upload_sample_pdf(
                owner_client,
                csrf=owner_csrf,
                filename="briefing.pdf",
                payload=pdf_payload,
            )
            private_doc_id = await _upload_sample_pdf(
                owner_client,
                csrf=owner_csrf,
                filename="private-only.pdf",
                payload=b"%PDF-1.7\nprivate",
            )

            view_url = f"/api/documents/{doc_id}/view"
            download_url = f"/api/documents/{doc_id}/download"

            # 1. Unauthenticated access rejected with 401
            assert (await anon_client.get(view_url)).status_code == 401
            assert (await anon_client.get(download_url)).status_code == 401

            # 2. Owner can both view (inline) and download (attachment)
            owner_view = await owner_client.get(view_url)
            assert owner_view.status_code == 200
            assert owner_view.content == pdf_payload
            assert owner_view.headers["content-disposition"] == 'inline; filename="briefing.pdf"'
            assert owner_view.headers["x-content-type-options"] == "nosniff"
            assert "no-store" in owner_view.headers["cache-control"]

            owner_dl = await owner_client.get(download_url)
            assert owner_dl.status_code == 200
            assert owner_dl.content == pdf_payload
            assert (
                owner_dl.headers["content-disposition"]
                == 'attachment; filename="briefing.pdf"'
            )

            # 3. Share with Recipient as view-only
            share_resp = await owner_client.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": owner_csrf},
                json={"recipient_id": recipient_id, "permission": "view"},
            )
            assert share_resp.status_code == 201
            share_id = share_resp.json()["id"]

            calls_before_view = len(storage.stream_calls)
            rec_view = await recipient_client.get(view_url)
            assert rec_view.status_code == 200
            assert rec_view.content == pdf_payload
            assert rec_view.headers["content-disposition"] == 'inline; filename="briefing.pdf"'
            assert len(storage.stream_calls) == calls_before_view + 1

            # View-only user attempting direct download must be denied (403) without opening stream
            rec_dl_denied = await recipient_client.get(download_url)
            assert rec_dl_denied.status_code == 403
            assert len(storage.stream_calls) == calls_before_view + 1

            # 4. Upgrade share permission to download -> both /view and /download succeed
            upgrade_resp = await owner_client.patch(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": owner_csrf},
                json={"permission": "download"},
            )
            assert upgrade_resp.status_code == 200

            assert (await recipient_client.get(view_url)).status_code == 200
            rec_dl_ok = await recipient_client.get(download_url)
            assert rec_dl_ok.status_code == 200
            assert rec_dl_ok.content == pdf_payload
            assert (
                rec_dl_ok.headers["content-disposition"]
                == 'attachment; filename="briefing.pdf"'
            )

            # 5. Changing document IDs does not grant access (IDOR + missing UUID)
            assert (
                await recipient_client.get(f"/api/documents/{private_doc_id}/view")
            ).status_code == 403
            assert (
                await recipient_client.get(f"/api/documents/{private_doc_id}/download")
            ).status_code == 403
            assert (
                await recipient_client.get(f"/api/documents/{uuid.uuid4()}/view")
            ).status_code == 404

            # Unauthorized user cannot view or download private documents
            assert (await unauth_client.get(view_url)).status_code == 403
            assert (await unauth_client.get(download_url)).status_code == 403

            # 6. Revoke access -> previously working URLs fail immediately without touching storage
            revoke_resp = await owner_client.delete(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": owner_csrf},
            )
            assert revoke_resp.status_code == 200

            calls_at_revoke = len(storage.stream_calls)
            assert (await recipient_client.get(view_url)).status_code == 403
            assert (await recipient_client.get(download_url)).status_code == 403
            assert len(storage.stream_calls) == calls_at_revoke

            # 7. Verify exact 1:1 audit entries and intact hash chain
            with pg_session_factory() as db:
                view_success = db.execute(
                    select(AuditLog).where(
                        AuditLog.action == "DOCUMENT_VIEWED",
                        AuditLog.outcome == "SUCCESS",
                    )
                ).scalars().all()
                dl_success = db.execute(
                    select(AuditLog).where(
                        AuditLog.action == "DOCUMENT_DOWNLOADED",
                        AuditLog.outcome == "SUCCESS",
                    )
                ).scalars().all()
                # Owner + view-only recipient + upgraded recipient = 3 views; Owner + upgraded = 2 downloads
                assert len(view_success) == 3
                assert len(dl_success) == 2
                assert AuditChainService.verify_chain(db).valid is True
        finally:
            await owner_client.aclose()
            await recipient_client.aclose()
            await unauth_client.aclose()
            await anon_client.aclose()


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_admin_document_access_policy_and_mandatory_auditing(
    pg_session_factory: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Admin access follows ALLOW_ADMIN_DOCUMENT_ACCESS policy and flags every access in audit_logs."""
    async with _access_test_env(pg_session_factory):
        owner_client, _, owner_csrf = await _new_client(
            name="Owner",
            email="owner-adminpol@example.com",
        )
        admin_pw = "AdminStrongPass!2026"
        with pg_session_factory() as db:
            db.add(
                User(
                    name="Policy Admin",
                    email="policy-admin@example.com",
                    password_hash=hash_password(admin_pw),
                    role="admin",
                )
            )
            db.commit()

        admin_client, admin_id, _ = await _new_client(
            name="Policy Admin",
            email="policy-admin@example.com",
            password=admin_pw,
            register=False,
        )
        try:
            doc_id = await _upload_sample_pdf(owner_client, csrf=owner_csrf)

            # Policy enabled: admin can view & download with mandatory admin_access=True audit
            settings = get_settings()
            monkeypatch.setattr(settings, "allow_admin_document_access", True)

            assert (await admin_client.get(f"/api/documents/{doc_id}/view")).status_code == 200
            assert (await admin_client.get(f"/api/documents/{doc_id}/download")).status_code == 200

            with pg_session_factory() as db:
                admin_audits = db.execute(
                    select(AuditLog).where(
                        AuditLog.actor_id == uuid.UUID(admin_id),
                        AuditLog.outcome == "SUCCESS",
                        AuditLog.action.in_(["DOCUMENT_VIEWED", "DOCUMENT_DOWNLOADED"]),
                    )
                ).scalars().all()
                assert len(admin_audits) == 2
                assert all(a.event_metadata.get("admin_access") is True for a in admin_audits)
                assert all(a.event_metadata.get("access_level") == "admin" for a in admin_audits)

            # Policy disabled: admin without ownership/share is denied with 403
            monkeypatch.setattr(settings, "allow_admin_document_access", False)
            assert (await admin_client.get(f"/api/documents/{doc_id}/view")).status_code == 403
            assert (await admin_client.get(f"/api/documents/{doc_id}/download")).status_code == 403
        finally:
            await owner_client.aclose()
            await admin_client.aclose()


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_storage_stream_failure_logs_failure_not_success(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """When private R2 stream fails to open, 502 is returned and FAILURE (not SUCCESS) is audited."""
    async with _access_test_env(pg_session_factory, fail_stream=True):
        owner_client, _, owner_csrf = await _new_client(
            name="Owner",
            email="owner-streamfail@example.com",
        )
        try:
            doc_id = await _upload_sample_pdf(owner_client, csrf=owner_csrf)
            resp = await owner_client.get(f"/api/documents/{doc_id}/download")
            assert resp.status_code == 502
            assert resp.json()["error"]["code"] == "STORAGE_ERROR"

            with pg_session_factory() as db:
                success_rows = db.execute(
                    select(AuditLog).where(
                        AuditLog.action == "DOCUMENT_DOWNLOADED",
                        AuditLog.outcome == "SUCCESS",
                    )
                ).scalars().all()
                failure_rows = db.execute(
                    select(AuditLog).where(
                        AuditLog.action == "DOCUMENT_DOWNLOADED",
                        AuditLog.outcome == "FAILURE",
                    )
                ).scalars().all()
                assert success_rows == []
                assert len(failure_rows) == 1
                assert AuditChainService.verify_chain(db).valid is True
        finally:
            await owner_client.aclose()
