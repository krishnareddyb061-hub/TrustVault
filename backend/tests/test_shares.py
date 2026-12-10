"""Multi-user sharing, permission management, IDOR, and revocation tests."""

import uuid
from collections.abc import AsyncGenerator, Generator
from contextlib import asynccontextmanager

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import get_storage_backend
from app.core.database import get_db
from app.core.rate_limit import login_rate_limiter
from app.core.security import hash_password
from app.main import app
from app.models.audit_log import AuditLog
from app.models.user import User
from app.services.audit_chain import AuditChainService


class _InMemoryShareStorage:
    def __init__(self) -> None:
        self.bucket_name = "trustvault-private"
        self.objects: dict[str, tuple[bytes, str]] = {}

    def put_object(self, *, storage_key: str, content: bytes, content_type: str) -> None:
        self.objects[storage_key] = (content, content_type)

    def open_stream(self, *, storage_key: str):
        data, _ = self.objects[storage_key]
        return iter([data])

    def delete_object(self, *, storage_key: str) -> None:
        self.objects.pop(storage_key, None)


@asynccontextmanager
async def _isolated_app_env(
    pg_session_factory: sessionmaker[Session],
) -> AsyncGenerator[None, None]:
    login_rate_limiter.reset()
    storage = _InMemoryShareStorage()

    def _override_get_db() -> Generator[Session, None, None]:
        db = pg_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_storage_backend] = lambda: storage
    try:
        yield
    finally:
        app.dependency_overrides.clear()
        login_rate_limiter.reset()


async def _login_new_client(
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


async def _upload_pdf(
    client: httpx.AsyncClient,
    *,
    csrf: str,
    filename: str = "confidential.pdf",
) -> str:
    resp = await client.post(
        "/api/documents/upload",
        headers={"X-CSRF-Token": csrf},
        files={"file": (filename, b"%PDF-1.7\nclassified", "application/pdf")},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_share_lifecycle_audit_counts_and_immediate_revocation(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Owner shares, updates permission, revokes; each step emits 1 audit row and takes effect immediately."""
    async with _isolated_app_env(pg_session_factory):
        owner_client, owner_id, owner_csrf = await _login_new_client(
            name="Owner",
            email="owner-share@example.com",
        )
        recipient_client, recipient_id, _ = await _login_new_client(
            name="Recipient",
            email="recipient-share@example.com",
        )
        try:
            doc_id = await _upload_pdf(owner_client, csrf=owner_csrf)

            # 1. Share with Recipient (view)
            share_resp = await owner_client.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": owner_csrf},
                json={"recipient_email": "recipient-share@example.com", "permission": "view"},
            )
            assert share_resp.status_code == 201
            share_data = share_resp.json()
            share_id = share_data["id"]
            assert share_data["owner_id"] == owner_id
            assert share_data["recipient"]["id"] == recipient_id
            assert share_data["permission"] == "view"
            assert share_data["is_active"] is True

            with pg_session_factory() as db:
                grants = db.execute(
                    select(AuditLog).where(
                        AuditLog.action == "DOCUMENT_SHARED",
                        AuditLog.outcome == "SUCCESS",
                    )
                ).scalars().all()
                assert len(grants) == 1

            # 2. Owner lists active shares
            list_shares = await owner_client.get(f"/api/documents/{doc_id}/shares")
            assert list_shares.status_code == 200
            assert list_shares.json()["total"] == 1

            # 3. Recipient sees doc in /shared-with-me & /metadata
            shared_me = await recipient_client.get("/api/documents/shared-with-me")
            assert shared_me.status_code == 200
            assert shared_me.json()["total"] == 1
            assert shared_me.json()["items"][0]["permission"] == "view"
            assert "storage_key" not in shared_me.json()["items"][0]

            meta_view = await recipient_client.get(f"/api/documents/{doc_id}/metadata")
            assert meta_view.status_code == 200
            assert meta_view.json()["access_level"] == "view"

            # 4. Owner upgrades permission view -> download
            patch_resp = await owner_client.patch(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": owner_csrf},
                json={"permission": "download"},
            )
            assert patch_resp.status_code == 200
            assert patch_resp.json()["permission"] == "download"

            with pg_session_factory() as db:
                updates = db.execute(
                    select(AuditLog).where(
                        AuditLog.action == "PERMISSION_CHANGED",
                        AuditLog.outcome == "SUCCESS",
                    )
                ).scalars().all()
                assert len(updates) == 1

            meta_dl = await recipient_client.get(f"/api/documents/{doc_id}/metadata")
            assert meta_dl.status_code == 200
            assert meta_dl.json()["access_level"] == "download"

            # 5. Owner revokes share
            revoke_resp = await owner_client.delete(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": owner_csrf},
            )
            assert revoke_resp.status_code == 200

            with pg_session_factory() as db:
                revokes = db.execute(
                    select(AuditLog).where(
                        AuditLog.action == "ACCESS_REVOKED",
                        AuditLog.outcome == "SUCCESS",
                    )
                ).scalars().all()
                assert len(revokes) == 1
                assert AuditChainService.verify_chain(db).valid is True

            # 6. Immediate revocation: Recipient loses access immediately
            shared_after = await recipient_client.get("/api/documents/shared-with-me")
            assert shared_after.status_code == 200
            assert shared_after.json()["total"] == 0

            meta_after = await recipient_client.get(f"/api/documents/{doc_id}/metadata")
            assert meta_after.status_code == 403

            # 7. Revoked share ID cannot be reused/modified
            reuse_patch = await owner_client.patch(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": owner_csrf},
                json={"permission": "view"},
            )
            assert reuse_patch.status_code == 400

            reuse_delete = await owner_client.delete(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": owner_csrf},
            )
            assert reuse_delete.status_code == 400
        finally:
            await owner_client.aclose()
            await recipient_client.aclose()


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_recipient_and_unauthorized_user_idor_and_privilege_escalation_blocked(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Recipients cannot re-share/manage shares, and unauthorized users fail IDOR attacks."""
    async with _isolated_app_env(pg_session_factory):
        owner_client, owner_id, owner_csrf = await _login_new_client(
            name="Owner",
            email="owner-idor@example.com",
        )
        recipient_client, recipient_id, recipient_csrf = await _login_new_client(
            name="Recipient",
            email="recipient-idor@example.com",
        )
        unauth_client, unauth_id, unauth_csrf = await _login_new_client(
            name="Unauthorized",
            email="unauth-idor@example.com",
        )
        try:
            owner_doc_id = await _upload_pdf(owner_client, csrf=owner_csrf, filename="owner.pdf")
            unauth_doc_id = await _upload_pdf(
                unauth_client,
                csrf=unauth_csrf,
                filename="attacker.pdf",
            )

            # Owner shares with Recipient (download)
            share_resp = await owner_client.post(
                f"/api/documents/{owner_doc_id}/share",
                headers={"X-CSRF-Token": owner_csrf},
                json={"recipient_id": recipient_id, "permission": "download"},
            )
            assert share_resp.status_code == 201
            share_id = share_resp.json()["id"]

            # 1. Recipient cannot share document further, list shares, update, or revoke
            assert (
                await recipient_client.post(
                    f"/api/documents/{owner_doc_id}/share",
                    headers={"X-CSRF-Token": recipient_csrf},
                    json={"recipient_id": unauth_id, "permission": "view"},
                )
            ).status_code == 403
            assert (
                await recipient_client.get(f"/api/documents/{owner_doc_id}/shares")
            ).status_code == 403
            assert (
                await recipient_client.patch(
                    f"/api/documents/{owner_doc_id}/shares/{share_id}",
                    headers={"X-CSRF-Token": recipient_csrf},
                    json={"permission": "view"},
                )
            ).status_code == 403
            assert (
                await recipient_client.delete(
                    f"/api/documents/{owner_doc_id}/shares/{share_id}",
                    headers={"X-CSRF-Token": recipient_csrf},
                )
            ).status_code == 403

            # 2. Unauthorized user cannot access shares, grant, update, or revoke on Owner's doc
            assert (
                await unauth_client.post(
                    f"/api/documents/{owner_doc_id}/share",
                    headers={"X-CSRF-Token": unauth_csrf},
                    json={"recipient_id": unauth_id, "permission": "download"},
                )
            ).status_code == 403
            assert (
                await unauth_client.get(f"/api/documents/{owner_doc_id}/shares")
            ).status_code == 403
            assert (
                await unauth_client.patch(
                    f"/api/documents/{owner_doc_id}/shares/{share_id}",
                    headers={"X-CSRF-Token": unauth_csrf},
                    json={"permission": "view"},
                )
            ).status_code == 403
            assert (
                await unauth_client.delete(
                    f"/api/documents/{owner_doc_id}/shares/{share_id}",
                    headers={"X-CSRF-Token": unauth_csrf},
                )
            ).status_code == 403
            assert (await unauth_client.get("/api/documents/shared-with-me")).json()["total"] == 0

            # 3. Cross-document share_id IDOR attack: Unauthorized user owns unauth_doc_id
            #    and tries to target Owner's share_id under unauth_doc_id -> 404 Not Found
            cross_patch = await unauth_client.patch(
                f"/api/documents/{unauth_doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": unauth_csrf},
                json={"permission": "view"},
            )
            assert cross_patch.status_code == 404

            cross_delete = await unauth_client.delete(
                f"/api/documents/{unauth_doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": unauth_csrf},
            )
            assert cross_delete.status_code == 404

            # Verify Owner's share remained active and unchanged
            owner_shares = await owner_client.get(f"/api/documents/{owner_doc_id}/shares")
            assert owner_shares.status_code == 200
            assert owner_shares.json()["items"][0]["permission"] == "download"
            assert owner_shares.json()["items"][0]["is_active"] is True
        finally:
            await owner_client.aclose()
            await recipient_client.aclose()
            await unauth_client.aclose()


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_share_validation_owner_id_rejection_and_admin_capability(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Rejects owner_id injection, self-share, duplicate share; allows authorized admin management."""
    async with _isolated_app_env(pg_session_factory):
        owner_client, owner_id, owner_csrf = await _login_new_client(
            name="Owner",
            email="owner-val@example.com",
        )
        recipient_client, recipient_id, _ = await _login_new_client(
            name="Recipient",
            email="recipient-val@example.com",
        )

        # Provision an admin user directly in DB
        admin_pw = "AdminStrongPass!2026"
        with pg_session_factory() as db:
            db.add(
                User(
                    name="Admin User",
                    email="admin-share@example.com",
                    password_hash=hash_password(admin_pw),
                    role="admin",
                )
            )
            db.commit()

        admin_client, admin_id, admin_csrf = await _login_new_client(
            name="Admin User",
            email="admin-share@example.com",
            password=admin_pw,
            register=False,
        )
        try:
            doc_id = await _upload_pdf(owner_client, csrf=owner_csrf)

            # Reject client-supplied owner_id
            forged_owner_payload = await owner_client.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": owner_csrf},
                json={
                    "owner_id": recipient_id,
                    "recipient_id": recipient_id,
                    "permission": "view",
                },
            )
            assert forged_owner_payload.status_code == 422

            # Reject self-share
            self_share = await owner_client.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": owner_csrf},
                json={"recipient_id": owner_id, "permission": "view"},
            )
            assert self_share.status_code == 400

            # Reject nonexistent user
            missing_user = await owner_client.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": owner_csrf},
                json={"recipient_id": str(uuid.uuid4()), "permission": "view"},
            )
            assert missing_user.status_code == 404

            # Authorized admin can share Owner's document (owner_id remains doc.owner_id)
            admin_share = await admin_client.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": admin_csrf},
                json={"recipient_id": recipient_id, "permission": "view"},
            )
            assert admin_share.status_code == 201
            assert admin_share.json()["owner_id"] == owner_id
            share_id = admin_share.json()["id"]

            # Duplicate active share rejected with 409
            dup_share = await owner_client.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": owner_csrf},
                json={"recipient_id": recipient_id, "permission": "download"},
            )
            assert dup_share.status_code == 409

            # Authorized admin can revoke share and audit records admin_id as actor_id
            admin_revoke = await admin_client.delete(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": admin_csrf},
            )
            assert admin_revoke.status_code == 200

            with pg_session_factory() as db:
                revoke_audit = db.execute(
                    select(AuditLog).where(AuditLog.action == "ACCESS_REVOKED")
                ).scalar_one()
                assert str(revoke_audit.actor_id) == admin_id
                assert AuditChainService.verify_chain(db).valid is True
        finally:
            await owner_client.aclose()
            await recipient_client.aclose()
            await admin_client.aclose()
