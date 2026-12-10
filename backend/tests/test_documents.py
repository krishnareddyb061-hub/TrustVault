"""Security and integration tests for private document upload, ownership, and metadata."""

import hashlib
import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import get_storage_backend
from app.core.config import get_settings
from app.core.exceptions import BadRequestError, StorageError
from app.main import app
from app.models.document import Document
from app.models.document_share import DocumentShare
from app.models.user import User
from app.services.audit_chain import AuditChainService
from app.services.document_service import DocumentService
from app.utils.file_validation import sanitize_filename


class InMemoryTestStorage:
    """Isolated in-memory storage adapter matching StorageBackend for deterministic tests."""

    def __init__(self, *, fail_put: bool = False) -> None:
        self.bucket_name = "trustvault-private"
        self.fail_put = fail_put
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.deleted_keys: list[str] = []

    def put_object(self, *, storage_key: str, content: bytes, content_type: str) -> None:
        if self.fail_put:
            raise StorageError("Simulated R2 outage.")
        self.objects[storage_key] = (content, content_type)

    def open_stream(self, *, storage_key: str):
        data, _ = self.objects[storage_key]
        return iter([data])

    def delete_object(self, *, storage_key: str) -> None:
        self.deleted_keys.append(storage_key)
        self.objects.pop(storage_key, None)


async def _register_and_login(
    client: httpx.AsyncClient,
    *,
    name: str,
    email: str,
    password: str = "StrongPassphrase!2026",
) -> tuple[str, str]:
    reg = await client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": password},
    )
    assert reg.status_code == 201
    user_id = reg.json()["user"]["id"]

    login = await client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )
    assert login.status_code == 200
    body = login.json()
    client.headers["X-Tab-Session"] = body["tab_token"]
    csrf = body["csrf_token"]
    return user_id, csrf


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_unauthorized_upload_and_missing_csrf_rejected(
    api_client: httpx.AsyncClient,
) -> None:
    """Unauthenticated upload returns 401; authenticated upload without CSRF returns 403."""
    storage = InMemoryTestStorage()
    app.dependency_overrides[get_storage_backend] = lambda: storage

    pdf_bytes = b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n"

    # Unauthenticated
    unauth = await api_client.post(
        "/api/documents/upload",
        files={"file": ("secret.pdf", pdf_bytes, "application/pdf")},
    )
    assert unauth.status_code == 401
    assert len(storage.objects) == 0

    # Authenticated without X-CSRF-Token
    await _register_and_login(api_client, name="Alice", email="alice-doc@example.com")
    no_csrf = await api_client.post(
        "/api/documents/upload",
        files={"file": ("secret.pdf", pdf_bytes, "application/pdf")},
    )
    assert no_csrf.status_code == 403
    assert no_csrf.json()["error"]["code"] == "CSRF_VALIDATION_FAILED"
    assert len(storage.objects) == 0


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_upload_validates_extension_mime_magic_bytes_and_path_traversal(
    api_client: httpx.AsyncClient,
) -> None:
    """Invalid extensions, MIME mismatches, spoofed signatures, empty files, and traversal fail."""
    storage = InMemoryTestStorage()
    app.dependency_overrides[get_storage_backend] = lambda: storage

    _, csrf = await _register_and_login(
        api_client,
        name="Validator",
        email="validator@example.com",
    )
    headers = {"X-CSRF-Token": csrf}

    bad_payloads = [
        ("malware.exe", b"MZ\x90\x00", "application/octet-stream"),
        ("xss.html", b"<html><script>alert(1)</script></html>", "text/html"),
        ("spoofed.pdf", b"<html>not a pdf</html>", "application/pdf"),
        ("mime_mismatch.pdf", b"%PDF-1.7\nbody", "text/html"),
        ("fake.png", b"MZ\x90\x00not-png", "image/png"),
        ("empty.txt", b"", "text/plain"),
        ("../../etc/passwd.txt", b"hello", "text/plain"),
        ("..\\windows\\win.txt", b"hello", "text/plain"),
        ("null%00byte.txt", b"hello", "text/plain"),
        ("evil;filename=x.txt", b"hello", "text/plain"),
    ]

    with pytest.raises(BadRequestError):
        sanitize_filename("null\x00byte.txt")
    with pytest.raises(BadRequestError):
        sanitize_filename("crlf\r\ninjection.txt")

    for filename, payload, mime in bad_payloads:
        resp = await api_client.post(
            "/api/documents/upload",
            headers=headers,
            files={"file": (filename, payload, mime)},
        )
        assert resp.status_code == 400, f"Expected 400 for {filename}, got {resp.status_code}"

    assert len(storage.objects) == 0


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_oversized_upload_rejected_with_413(
    api_client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Files exceeding MAX_UPLOAD_SIZE_BYTES return 413 without touching R2 storage."""
    storage = InMemoryTestStorage()
    app.dependency_overrides[get_storage_backend] = lambda: storage

    settings = get_settings()
    monkeypatch.setattr(settings, "max_upload_size_bytes", 128)

    _, csrf = await _register_and_login(api_client, name="Big", email="big@example.com")
    oversized_pdf = b"%PDF-1.7\n" + (b"A" * 256)

    resp = await api_client.post(
        "/api/documents/upload",
        headers={"X-CSRF-Token": csrf},
        files={"file": ("large.pdf", oversized_pdf, "application/pdf")},
    )
    assert resp.status_code == 413
    assert resp.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"
    assert len(storage.objects) == 0


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_duplicate_filenames_and_ownership_private_by_default(
    api_client: httpx.AsyncClient,
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Duplicate filenames use unique UUID keys; documents are private by default and hide keys."""
    storage = InMemoryTestStorage()
    app.dependency_overrides[get_storage_backend] = lambda: storage

    alice_id, alice_csrf = await _register_and_login(
        api_client,
        name="Alice",
        email="alice-own@example.com",
    )

    content_1 = b"%PDF-1.7\nversion-one"
    content_2 = b"%PDF-1.7\nversion-two"

    up1 = await api_client.post(
        "/api/documents/upload",
        headers={"X-CSRF-Token": alice_csrf},
        files={"file": ("report.pdf", content_1, "application/pdf")},
        data={"title": "Q4 Report"},
    )
    assert up1.status_code == 201
    doc1 = up1.json()
    assert doc1["owner_id"] == alice_id
    assert doc1["original_filename"] == "report.pdf"
    assert doc1["checksum_sha256"] == hashlib.sha256(content_1).hexdigest()
    assert doc1["file_size"] == len(content_1)
    assert doc1["access_level"] == "owner"
    # Never expose internal storage paths, bucket, or credentials
    assert "storage_key" not in doc1
    assert "storage_bucket" not in doc1
    assert "r2" not in str(doc1).lower()

    # Upload same filename again -> must not overwrite doc1
    up2 = await api_client.post(
        "/api/documents/upload",
        headers={"X-CSRF-Token": alice_csrf},
        files={"file": ("report.pdf", content_2, "application/pdf")},
    )
    assert up2.status_code == 201
    doc2 = up2.json()
    assert doc2["id"] != doc1["id"]
    assert len(storage.objects) == 2

    # Verify DB records & zero default shares
    with pg_session_factory() as db:
        docs = db.execute(select(Document)).scalars().all()
        assert len(docs) == 2
        keys = {d.storage_key for d in docs}
        assert len(keys) == 2
        assert all(k.startswith(f"documents/{alice_id}/") for k in keys)
        shares = db.execute(select(DocumentShare)).scalars().all()
        assert shares == []

    # Alice sees both owned documents
    owned_alice = await api_client.get("/api/documents/owned")
    assert owned_alice.status_code == 200
    assert owned_alice.json()["total"] == 2

    # Switch to Bob: cannot see Alice's docs in /owned and gets 403 on metadata
    bob_id, bob_csrf = await _register_and_login(
        api_client,
        name="Bob",
        email="bob-own@example.com",
    )
    owned_bob = await api_client.get("/api/documents/owned")
    assert owned_bob.status_code == 200
    assert owned_bob.json()["total"] == 0

    denied_meta = await api_client.get(f"/api/documents/{doc1['id']}/metadata")
    assert denied_meta.status_code == 403

    # Bob uploading report.pdf does not overwrite Alice's objects
    up_bob = await api_client.post(
        "/api/documents/upload",
        headers={"X-CSRF-Token": bob_csrf},
        files={"file": ("report.pdf", b"%PDF-1.7\nbob-version", "application/pdf")},
    )
    assert up_bob.status_code == 201
    assert up_bob.json()["owner_id"] == bob_id
    assert len(storage.objects) == 3

    # Unknown UUID returns 404
    missing_meta = await api_client.get(f"/api/documents/{uuid.uuid4()}/metadata")
    assert missing_meta.status_code == 404


@pytest.mark.anyio
@pytest.mark.integration
@pytest.mark.security
async def test_storage_failure_and_db_failure_compensating_rollback(
    api_client: httpx.AsyncClient,
    pg_session_factory: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Storage failures create no DB rows; DB failures trigger compensating R2 object deletion."""
    failing_storage = InMemoryTestStorage(fail_put=True)
    app.dependency_overrides[get_storage_backend] = lambda: failing_storage

    _, csrf = await _register_and_login(
        api_client,
        name="FailTest",
        email="failtest@example.com",
    )

    resp = await api_client.post(
        "/api/documents/upload",
        headers={"X-CSRF-Token": csrf},
        files={"file": ("note.txt", b"hello trustvault", "text/plain")},
    )
    assert resp.status_code == 502
    assert resp.json()["error"]["code"] == "STORAGE_ERROR"

    with pg_session_factory() as db:
        assert db.execute(select(Document)).scalars().all() == []
        chain = AuditChainService.verify_chain(db)
        assert chain.valid is True

    # Now simulate DB commit failure AFTER R2 put_object succeeds -> must delete R2 object
    working_storage = InMemoryTestStorage(fail_put=False)
    with pg_session_factory() as db:
        user = db.execute(select(User).where(User.email == "failtest@example.com")).scalar_one()

        def _boom() -> None:
            raise SQLAlchemyError("Simulated DB commit failure")

        monkeypatch.setattr(db, "commit", _boom)
        with pytest.raises(StorageError):
            DocumentService.upload_document(
                db,
                working_storage,
                actor=user,
                raw_filename="rollback.txt",
                declared_content_type="text/plain",
                content=b"rollback content",
            )

    assert len(working_storage.objects) == 0
    assert len(working_storage.deleted_keys) == 1
