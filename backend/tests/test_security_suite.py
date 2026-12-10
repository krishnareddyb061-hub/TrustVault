"""Independent application security test suite covering G1-G5 and attack vectors."""

import uuid
from collections.abc import AsyncGenerator, Generator
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import get_storage_backend
from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import login_rate_limiter
from app.core.security import hash_password
from app.main import app
from app.models.audit_log import AuditLog
from app.models.document_share import DocumentShare
from app.models.session import SessionModel
from app.models.user import User
from app.services.audit_chain import AuditChainService


class _RedTeamStorage:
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
async def _security_env(
    pg_session_factory: sessionmaker[Session],
) -> AsyncGenerator[_RedTeamStorage, None]:
    login_rate_limiter.reset()
    storage = _RedTeamStorage()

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


async def _create_actor(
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
    filename: str,
    content: bytes,
) -> str:
    resp = await client.post(
        "/api/documents/upload",
        headers={"X-CSRF-Token": csrf},
        files={"file": (filename, content, "application/pdf")},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_g1_g2_g3_g4_g5_comprehensive_security_scenarios(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Full red-team verification across Alice, Bob, Charlie, and Admin on Docs A, B, C."""
    async with _security_env(pg_session_factory):
        alice, _alice_id, alice_csrf = await _create_actor(
            name="Alice",
            email="alice-sec@example.com",
        )
        bob, bob_id, bob_csrf = await _create_actor(
            name="Bob",
            email="bob-sec@example.com",
        )
        charlie, _charlie_id, charlie_csrf = await _create_actor(
            name="Charlie",
            email="charlie-sec@example.com",
        )

        admin_pw = "AdminSecurityPass!2026"
        with pg_session_factory() as db:
            db.add(
                User(
                    name="Admin",
                    email="admin-sec@example.com",
                    password_hash=hash_password(admin_pw),
                    role="admin",
                )
            )
            db.commit()

        admin, _admin_id, _admin_csrf = await _create_actor(
            name="Admin",
            email="admin-sec@example.com",
            password=admin_pw,
            register=False,
        )

        try:
            # Create Document A (private), Document B (view-only for Bob), Document C (download for Bob)
            doc_a = await _upload_pdf(
                alice,
                csrf=alice_csrf,
                filename="doc-a-private.pdf",
                content=b"%PDF-1.7\ndoc-a-secret",
            )
            doc_b = await _upload_pdf(
                alice,
                csrf=alice_csrf,
                filename="doc-b-view.pdf",
                content=b"%PDF-1.7\ndoc-b-view-only",
            )
            doc_c = await _upload_pdf(
                alice,
                csrf=alice_csrf,
                filename="doc-c-download.pdf",
                content=b"%PDF-1.7\ndoc-c-downloadable",
            )

            share_b_resp = await alice.post(
                f"/api/documents/{doc_b}/share",
                headers={"X-CSRF-Token": alice_csrf},
                json={"recipient_id": bob_id, "permission": "view"},
            )
            assert share_b_resp.status_code == 201
            share_b_id = share_b_resp.json()["id"]

            share_c_resp = await alice.post(
                f"/api/documents/{doc_c}/share",
                headers={"X-CSRF-Token": alice_csrf},
                json={"recipient_id": bob_id, "permission": "download"},
            )
            assert share_c_resp.status_code == 201
            share_c_id = share_c_resp.json()["id"]

            # ---------------- G1: Unauthorized access (Charlie) ----------------
            for target_doc in (doc_a, doc_b, doc_c):
                assert (await charlie.get(f"/api/documents/{target_doc}/metadata")).status_code == 403
                assert (await charlie.get(f"/api/documents/{target_doc}/view")).status_code == 403
                assert (await charlie.get(f"/api/documents/{target_doc}/download")).status_code == 403
                assert (await charlie.get(f"/api/audit/documents/{target_doc}")).status_code == 403

            # Charlie enumerating random UUIDs -> 404
            random_uuid = str(uuid.uuid4())
            assert (await charlie.get(f"/api/documents/{random_uuid}/view")).status_code == 404
            assert (await charlie.get(f"/api/documents/{random_uuid}/download")).status_code == 404
            assert (await charlie.get("/api/audit/verify")).status_code == 403

            # ---------------- G3: Permission enforcement (Bob on B & C) ----------------
            # Bob has view on Doc B -> /view succeeds (inline + sandbox CSP), /download rejected (403)
            bob_view_b = await bob.get(f"/api/documents/{doc_b}/view")
            assert bob_view_b.status_code == 200
            assert "inline" in bob_view_b.headers["content-disposition"]
            assert "sandbox" in bob_view_b.headers["content-security-policy"]

            bob_dl_b = await bob.get(f"/api/documents/{doc_b}/download")
            assert bob_dl_b.status_code == 403

            # Bob has download on Doc C -> both /view and /download succeed
            assert (await bob.get(f"/api/documents/{doc_c}/view")).status_code == 200
            bob_dl_c = await bob.get(f"/api/documents/{doc_c}/download")
            assert bob_dl_c.status_code == 200
            assert "attachment" in bob_dl_c.headers["content-disposition"]

            # Upgrade Bob on Doc B to download -> now Bob can download Doc B
            assert (
                await alice.patch(
                    f"/api/documents/{doc_b}/shares/{share_b_id}",
                    headers={"X-CSRF-Token": alice_csrf},
                    json={"permission": "download"},
                )
            ).status_code == 200
            assert (await bob.get(f"/api/documents/{doc_b}/download")).status_code == 200

            # ---------------- G2: Immediate revocation ----------------
            saved_view_url = f"/api/documents/{doc_b}/view"
            saved_dl_url = f"/api/documents/{doc_b}/download"
            saved_meta_url = f"/api/documents/{doc_b}/metadata"

            assert (
                await alice.delete(
                    f"/api/documents/{doc_b}/shares/{share_b_id}",
                    headers={"X-CSRF-Token": alice_csrf},
                )
            ).status_code == 200

            # Bob immediately retries exact same URLs and UUID -> all denied (403)
            assert (await bob.get(saved_view_url)).status_code == 403
            assert (await bob.get(saved_dl_url)).status_code == 403
            assert (await bob.get(saved_meta_url)).status_code == 403

            # ---------------- G4: Owner-only control ----------------
            # Charlie cannot share, update, revoke, or delete Alice's documents
            assert (
                await charlie.post(
                    f"/api/documents/{doc_c}/share",
                    headers={"X-CSRF-Token": charlie_csrf},
                    json={"recipient_email": "charlie-sec@example.com", "permission": "download"},
                )
            ).status_code == 403
            assert (
                await charlie.patch(
                    f"/api/documents/{doc_c}/shares/{share_c_id}",
                    headers={"X-CSRF-Token": charlie_csrf},
                    json={"permission": "view"},
                )
            ).status_code == 403
            assert (
                await charlie.delete(
                    f"/api/documents/{doc_c}/shares/{share_c_id}",
                    headers={"X-CSRF-Token": charlie_csrf},
                )
            ).status_code == 403
            assert (
                await charlie.delete(
                    f"/api/documents/{doc_c}",
                    headers={"X-CSRF-Token": charlie_csrf},
                )
            ).status_code == 403

            # Bob (recipient on C) also cannot share, update, revoke, or delete C
            assert (
                await bob.post(
                    f"/api/documents/{doc_c}/share",
                    headers={"X-CSRF-Token": bob_csrf},
                    json={"recipient_email": "charlie-sec@example.com", "permission": "view"},
                )
            ).status_code == 403
            assert (
                await bob.delete(
                    f"/api/documents/{doc_c}",
                    headers={"X-CSRF-Token": bob_csrf},
                )
            ).status_code == 403

            # ---------------- G5: Audit integrity & exact counts ----------------
            with pg_session_factory() as db:
                assert (
                    db.execute(
                        select(AuditLog).where(
                            AuditLog.action == "DOCUMENT_UPLOADED",
                            AuditLog.document_id == uuid.UUID(doc_a),
                            AuditLog.outcome == "SUCCESS",
                        )
                    ).scalar_one_or_none()
                    is not None
                )
                assert (
                    len(
                        db.execute(
                            select(AuditLog).where(
                                AuditLog.action == "DOCUMENT_SHARED",
                                AuditLog.document_id == uuid.UUID(doc_b),
                                AuditLog.outcome == "SUCCESS",
                            )
                        )
                        .scalars()
                        .all()
                    )
                    == 1
                )
                assert (
                    len(
                        db.execute(
                            select(AuditLog).where(
                                AuditLog.action == "ACCESS_REVOKED",
                                AuditLog.document_id == uuid.UUID(doc_b),
                                AuditLog.outcome == "SUCCESS",
                            )
                        )
                        .scalars()
                        .all()
                    )
                    == 1
                )
                assert (
                    len(
                        db.execute(
                            select(AuditLog).where(
                                AuditLog.action == "DOCUMENT_VIEWED",
                                AuditLog.document_id == uuid.UUID(doc_c),
                                AuditLog.outcome == "SUCCESS",
                            )
                        )
                        .scalars()
                        .all()
                    )
                    == 1
                )
                assert (
                    len(
                        db.execute(
                            select(AuditLog).where(
                                AuditLog.action == "DOCUMENT_DOWNLOADED",
                                AuditLog.document_id == uuid.UUID(doc_c),
                                AuditLog.outcome == "SUCCESS",
                            )
                        )
                        .scalars()
                        .all()
                    )
                    == 1
                )
                assert (
                    len(
                        db.execute(
                            select(AuditLog).where(
                                AuditLog.action == "LOGIN_SUCCESS",
                                AuditLog.outcome == "SUCCESS",
                            )
                        )
                        .scalars()
                        .all()
                    )
                    == 4  # Alice, Bob, Charlie, Admin
                )

            # Admin verifies intact global HMAC chain
            verify_ok = await admin.get("/api/audit/verify")
            assert verify_ok.status_code == 200
            assert verify_ok.json()["valid"] is True
        finally:
            await alice.aclose()
            await bob.aclose()
            await charlie.aclose()
            await admin.aclose()


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_session_fixation_cross_session_csrf_and_sqli_attacks(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Tests session fixation defense, session-bound CSRF, and SQL injection resistance."""
    async with _security_env(pg_session_factory):
        alice, alice_id, alice_csrf = await _create_actor(
            name="Alice",
            email="alice-atk@example.com",
        )
        charlie, _charlie_id, charlie_csrf = await _create_actor(
            name="Charlie",
            email="charlie-atk@example.com",
        )
        try:
            # 1. Cross-session CSRF attack: Charlie's valid CSRF token paired with Alice's session
            alice.cookies.set("tv_csrf", charlie_csrf)
            cross_csrf_resp = await alice.post(
                "/api/documents/upload",
                headers={"X-CSRF-Token": charlie_csrf},
                files={"file": ("test.txt", b"hello", "text/plain")},
            )
            assert cross_csrf_resp.status_code == 403
            assert cross_csrf_resp.json()["error"]["code"] == "CSRF_VALIDATION_FAILED"

            # Restore Alice's valid session-bound CSRF token before SQLi test
            alice.cookies.set("tv_csrf", alice_csrf)

            # Test session fixation:
            # Simulate a pre-existing session cookie (Charlie's session) carried when Alice logs in
            pre_login_token = charlie.cookies.get("tv_session")
            assert pre_login_token is not None
            charlie_relogin = await charlie.post(
                "/api/auth/login",
                json={"email": "alice-atk@example.com", "password": "StrongPassphrase!2026"},
            )
            assert charlie_relogin.status_code == 200
            assert charlie_relogin.json()["user"]["id"] == alice_id

            # The prior session cookie must now be revoked in PostgreSQL!
            replay_old = httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="https://testserver",
            )
            try:
                replay_old.cookies.set("tv_session", pre_login_token)
                assert (await replay_old.get("/api/auth/me")).status_code == 401
            finally:
                await replay_old.aclose()

            # 2. SQL Injection attempts on login, upload, and sharing endpoints
            sqli_login = await alice.post(
                "/api/auth/login",
                json={"email": "alice-atk@example.com' OR '1'='1", "password": "x"},
            )
            assert sqli_login.status_code == 422

            sqli_share = await alice.post(
                f"/api/documents/{uuid.uuid4()}/share",
                headers={"X-CSRF-Token": alice_csrf},
                json={"recipient_email": "' OR 1=1;--@example.com", "permission": "view"},
            )
            assert sqli_share.status_code in (404, 422)

            # 3. Expired session rejected immediately
            with pg_session_factory() as db:
                past = datetime.now(timezone.utc) - timedelta(hours=2)
                sessions = db.execute(select(SessionModel)).scalars().all()
                for s in sessions:
                    s.created_at = past
                    s.last_seen_at = past
                    s.expires_at = past + timedelta(seconds=1)
                db.commit()
            assert (await alice.get("/api/auth/me")).status_code == 401
        finally:
            await alice.aclose()
            await charlie.aclose()


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_expired_share_allows_reshare_and_blocks_update(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Expired shares cannot be modified via PATCH and do not deadlock fresh POST /share."""
    async with _security_env(pg_session_factory):
        alice, _alice_id, alice_csrf = await _create_actor(
            name="Alice",
            email="exp-alice@example.com",
        )
        _bob, bob_id, _ = await _create_actor(
            name="Bob",
            email="exp-bob@example.com",
        )
        try:
            doc_id = await _upload_pdf(
                alice,
                csrf=alice_csrf,
                filename="exp.pdf",
                content=b"%PDF-1.7\ntimed share",
            )
            sh = await alice.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": alice_csrf},
                json={
                    "recipient_id": bob_id,
                    "permission": "view",
                    "expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                },
            )
            assert sh.status_code == 201
            share_id = sh.json()["id"]

            # Force expiration in DB
            with pg_session_factory() as db:
                row = db.get(DocumentShare, uuid.UUID(share_id))
                assert row is not None
                row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
                db.commit()

            # PATCH on expired share rejected (400)
            patch_exp = await alice.patch(
                f"/api/documents/{doc_id}/shares/{share_id}",
                headers={"X-CSRF-Token": alice_csrf},
                json={"permission": "download"},
            )
            assert patch_exp.status_code == 400

            # Fresh POST /share retires expired share and succeeds (201, not 409 deadlock!)
            reshare = await alice.post(
                f"/api/documents/{doc_id}/share",
                headers={"X-CSRF-Token": alice_csrf},
                json={"recipient_id": bob_id, "permission": "download"},
            )
            assert reshare.status_code == 201
        finally:
            await alice.aclose()
            await _bob.aclose()


@pytest.mark.integration
@pytest.mark.security
def test_concurrent_revocation_and_download_access(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Concurrent revocation and downloads serialize safely and block access after revocation."""
    login_rate_limiter.reset()
    storage = _RedTeamStorage()

    def _override_get_db() -> Generator[Session, None, None]:
        db = pg_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_storage_backend] = lambda: storage
    try:
        import anyio

        async def _run() -> None:
            alice, _alice_id, alice_csrf = await _create_actor(
                name="Alice",
                email="conc-alice@example.com",
            )
            bob, bob_id, _ = await _create_actor(
                name="Bob",
                email="conc-bob@example.com",
            )
            try:
                doc_id = await _upload_pdf(
                    alice,
                    csrf=alice_csrf,
                    filename="race.pdf",
                    content=b"%PDF-1.7\nconcurrent payload",
                )
                sh = await alice.post(
                    f"/api/documents/{doc_id}/share",
                    headers={"X-CSRF-Token": alice_csrf},
                    json={"recipient_id": bob_id, "permission": "download"},
                )
                assert sh.status_code == 201
                share_id = sh.json()["id"]

                bob_session_cookie = bob.cookies.get("tv_session")
                bob_tab_token = bob.headers["X-Tab-Session"]
                assert bob_session_cookie is not None

                async def _bob_download() -> int:
                    async with httpx.AsyncClient(
                        transport=httpx.ASGITransport(app=app),
                        base_url="https://testserver",
                    ) as worker:
                        worker.cookies.set("tv_session", bob_session_cookie)
                        worker.headers["X-Tab-Session"] = bob_tab_token
                        resp = await worker.get(f"/api/documents/{doc_id}/download")
                        return resp.status_code

                async def _alice_revoke() -> int:
                    resp = await alice.delete(
                        f"/api/documents/{doc_id}/shares/{share_id}",
                        headers={"X-CSRF-Token": alice_csrf},
                    )
                    return resp.status_code

                results: list[int] = []

                async with anyio.create_task_group() as tg:
                    async def _run_revoke() -> None:
                        assert await _alice_revoke() == 200

                    async def _run_dl() -> None:
                        results.append(await _bob_download())

                    tg.start_soon(_run_revoke)
                    for _ in range(6):
                        tg.start_soon(_run_dl)

                assert len(results) == 6
                assert all(code in (200, 403) for code in results)
                assert (await bob.get(f"/api/documents/{doc_id}/download")).status_code == 403
            finally:
                await alice.aclose()
                await bob.aclose()

        anyio.run(_run)
        with pg_session_factory() as db:
            assert AuditChainService.verify_chain(db).valid is True
    finally:
        app.dependency_overrides.clear()
        login_rate_limiter.reset()
