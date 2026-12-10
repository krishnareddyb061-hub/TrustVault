"""PostgreSQL integration tests for CHECK, UNIQUE, partial index, FK, and concurrency constraints."""

import hashlib
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.models.document import Document
from app.models.document_share import DocumentShare
from app.models.session import SessionModel
from app.models.user import User
from app.services.audit_chain import AuditChainService


def _make_user(
    db: Session,
    email: str,
    name: str = "Test User",
    role: str = "user",
) -> User:
    user = User(
        name=name,
        email=email,
        password_hash="$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNo",
        role=role,
    )
    db.add(user)
    db.flush()
    return user


def _make_document(db: Session, owner_id: uuid.UUID, filename: str = "secret.pdf") -> Document:
    doc_id = uuid.uuid4()
    doc = Document(
        id=doc_id,
        owner_id=owner_id,
        title=filename,
        original_filename=filename,
        storage_bucket="trustvault-private",
        storage_key=f"documents/{owner_id}/{doc_id}",
        mime_type="application/pdf",
        file_size=1024,
        checksum_sha256=hashlib.sha256(filename.encode()).hexdigest(),
    )
    db.add(doc)
    db.flush()
    return doc


@pytest.mark.integration
def test_normalized_email_and_role_constraints(db_session: Session) -> None:
    """ORM normalizes emails and DB rejects non-normalized emails, duplicates, and bad roles."""
    user = _make_user(db_session, "  Alice.Smith@Example.COM  ", "Alice", role="admin")
    db_session.commit()
    assert user.email == "alice.smith@example.com"
    assert user.role == "admin"

    # Duplicate normalized email rejected by UNIQUE constraint
    with pytest.raises(IntegrityError):
        _make_user(db_session, "alice.smith@example.com", "Alice 2")
        db_session.commit()
    db_session.rollback()

    # Invalid role rejected by DB CHECK constraint
    with pytest.raises(IntegrityError):
        _make_user(db_session, "badrole@example.com", "Bad Role", role="superadmin")
        db_session.commit()
    db_session.rollback()

    # Direct SQL with uppercase/whitespace/invalid email rejected by DB CHECK constraint
    for bad_email in ("Bob@Example.com", "  bob@example.com ", "invalid-email"):
        with pytest.raises(IntegrityError):
            db_session.execute(
                text(
                    """
                    INSERT INTO users (name, email, password_hash, role)
                    VALUES ('Bad', :email, 'hash', 'user')
                    """
                ),
                {"email": bad_email},
            )
            db_session.commit()
        db_session.rollback()


@pytest.mark.integration
def test_session_constraints(db_session: Session) -> None:
    """Sessions enforce hex session_token_hash, uniqueness, and expires_at > created_at."""
    user = _make_user(db_session, "sess@example.com")
    now = datetime.now(timezone.utc)
    valid_hash = hashlib.sha256(b"token-1").hexdigest()
    valid_tab_hash = hashlib.sha256(b"tab-1").hexdigest()

    sess = SessionModel(
        user_id=user.id,
        session_token_hash=valid_hash,
        tab_secret_hash=valid_tab_hash,
        created_at=now,
        last_seen_at=now,
        expires_at=now + timedelta(hours=1),
    )
    db_session.add(sess)
    db_session.commit()

    # Duplicate session_token_hash rejected
    with pytest.raises(IntegrityError):
        db_session.add(
            SessionModel(
                user_id=user.id,
                session_token_hash=valid_hash,
                tab_secret_hash=hashlib.sha256(b"tab-dup-token").hexdigest(),
                created_at=now,
                last_seen_at=now,
                expires_at=now + timedelta(hours=1),
            )
        )
        db_session.commit()
    db_session.rollback()

    # Duplicate tab_secret_hash rejected
    with pytest.raises(IntegrityError):
        db_session.add(
            SessionModel(
                user_id=user.id,
                session_token_hash=hashlib.sha256(b"token-dup-tab").hexdigest(),
                tab_secret_hash=valid_tab_hash,
                created_at=now,
                last_seen_at=now,
                expires_at=now + timedelta(hours=1),
            )
        )
        db_session.commit()
    db_session.rollback()

    # Invalid hex format rejected by DB
    with pytest.raises(IntegrityError):
        db_session.execute(
            text(
                """
                INSERT INTO sessions (user_id, session_token_hash, tab_secret_hash, created_at, last_seen_at, expires_at)
                VALUES (:uid, 'not-hex', :tab, :now, :now, :exp)
                """
            ),
            {"uid": user.id, "tab": valid_tab_hash, "now": now, "exp": now + timedelta(hours=1)},
        )
        db_session.commit()
    db_session.rollback()

    # expires_at <= created_at rejected by DB
    with pytest.raises(IntegrityError):
        db_session.add(
            SessionModel(
                user_id=user.id,
                session_token_hash=hashlib.sha256(b"token-2").hexdigest(),
                tab_secret_hash=valid_tab_hash,
                created_at=now,
                last_seen_at=now,
                expires_at=now - timedelta(minutes=1),
            )
        )
        db_session.commit()
    db_session.rollback()


@pytest.mark.integration
def test_document_checksum_and_size_constraints(db_session: Session) -> None:
    """Documents enforce positive file_size, unique storage_key, and 64-hex SHA-256."""
    owner = _make_user(db_session, "owner@example.com")
    doc = _make_document(db_session, owner.id)
    db_session.commit()

    # ORM validator rejects bad checksum
    with pytest.raises(ValueError, match="64-character lowercase hexadecimal"):
        Document(
            owner_id=owner.id,
            original_filename="bad.pdf",
            storage_bucket="trustvault-private",
            storage_key=f"documents/{owner.id}/{uuid.uuid4()}",
            mime_type="application/pdf",
            file_size=10,
            checksum_sha256="xyz123",
        )

    # DB CHECK constraint rejects bad checksums even on raw SQL INSERT
    for bad_checksum in ("not-hex", "A" * 64, "a" * 63):
        with pytest.raises(IntegrityError):
            db_session.execute(
                text(
                    """
                    INSERT INTO documents (
                        owner_id, original_filename, storage_bucket, storage_key,
                        mime_type, file_size, checksum_sha256
                    ) VALUES (
                        :oid, 't.pdf', 'bucket', :key,
                        'application/pdf', 100, :chk
                    )
                    """
                ),
                {"oid": owner.id, "chk": bad_checksum, "key": f"k/{uuid.uuid4()}"},
            )
            db_session.commit()
        db_session.rollback()

    # Zero file_size rejected
    with pytest.raises(IntegrityError):
        db_session.add(
            Document(
                owner_id=owner.id,
                original_filename="empty.pdf",
                storage_bucket="trustvault-private",
                storage_key=f"documents/{owner.id}/{uuid.uuid4()}",
                mime_type="application/pdf",
                file_size=0,
                checksum_sha256="a" * 64,
            )
        )
        db_session.commit()
    db_session.rollback()

    # Duplicate storage_key rejected
    with pytest.raises(IntegrityError):
        db_session.add(
            Document(
                owner_id=owner.id,
                original_filename="dup.pdf",
                storage_bucket="trustvault-private",
                storage_key=doc.storage_key,
                mime_type="application/pdf",
                file_size=100,
                checksum_sha256="b" * 64,
            )
        )
        db_session.commit()
    db_session.rollback()


@pytest.mark.integration
def test_document_share_constraints_and_partial_index(db_session: Session) -> None:
    """Shares enforce view/download, revocation consistency, no self-share, and partial uniqueness."""
    owner = _make_user(db_session, "doc-owner@example.com")
    other = _make_user(db_session, "doc-other@example.com")
    recipient = _make_user(db_session, "doc-recipient@example.com")
    doc = _make_document(db_session, owner.id)
    db_session.commit()

    # 1. Invalid permission rejected
    with pytest.raises(IntegrityError):
        db_session.add(
            DocumentShare(
                document_id=doc.id,
                owner_id=owner.id,
                recipient_id=recipient.id,
                permission="admin",
            )
        )
        db_session.commit()
    db_session.rollback()

    # 2. Direct self-share by non-owner rejected by CHECK constraint
    with pytest.raises(IntegrityError):
        db_session.add(
            DocumentShare(
                document_id=doc.id,
                owner_id=recipient.id,
                recipient_id=recipient.id,
                permission="view",
            )
        )
        db_session.commit()
    db_session.rollback()

    # 2b. Owner sharing with themselves rejected by DB trigger
    with pytest.raises(DBAPIError, match="Document owner cannot share a document with themselves"):
        db_session.add(
            DocumentShare(
                document_id=doc.id,
                owner_id=owner.id,
                recipient_id=owner.id,
                permission="download",
            )
        )
        db_session.commit()
    db_session.rollback()

    # 3. Indirect share targeting document owner rejected by DB trigger
    with pytest.raises(DBAPIError, match="Document owner cannot share a document with themselves"):
        db_session.add(
            DocumentShare(
                document_id=doc.id,
                owner_id=other.id,
                recipient_id=owner.id,
                permission="view",
            )
        )
        db_session.commit()
    db_session.rollback()

    # 4. Inconsistent revocation states rejected by CHECK constraint
    now = datetime.now(timezone.utc)
    with pytest.raises(IntegrityError):
        db_session.add(
            DocumentShare(
                document_id=doc.id,
                owner_id=owner.id,
                recipient_id=recipient.id,
                permission="view",
                is_active=True,
                revoked_at=now,
            )
        )
        db_session.commit()
    db_session.rollback()

    with pytest.raises(IntegrityError):
        db_session.add(
            DocumentShare(
                document_id=doc.id,
                owner_id=owner.id,
                recipient_id=recipient.id,
                permission="view",
                is_active=False,
                revoked_at=None,
            )
        )
        db_session.commit()
    db_session.rollback()

    # 5. Valid active share succeeds; duplicate active share blocked by partial unique index
    share = DocumentShare(
        document_id=doc.id,
        owner_id=owner.id,
        recipient_id=recipient.id,
        permission="view",
        is_active=True,
    )
    db_session.add(share)
    db_session.commit()

    with pytest.raises(IntegrityError):
        db_session.add(
            DocumentShare(
                document_id=doc.id,
                owner_id=owner.id,
                recipient_id=recipient.id,
                permission="download",
                is_active=True,
            )
        )
        db_session.commit()
    db_session.rollback()

    # 6. Revoking existing share allows creating a new active share cleanly
    share.is_active = False
    share.revoked_at = datetime.now(timezone.utc)
    db_session.commit()

    re_share = DocumentShare(
        document_id=doc.id,
        owner_id=owner.id,
        recipient_id=recipient.id,
        permission="download",
        is_active=True,
    )
    db_session.add(re_share)
    db_session.commit()
    assert re_share.is_active is True
    assert re_share.permission == "download"


@pytest.mark.integration
def test_concurrent_share_creation_enforces_single_active_share(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Two concurrent transactions sharing the same document with the same user yield one winner."""
    with pg_session_factory() as setup_db:
        owner = _make_user(setup_db, "race-owner@example.com")
        recipient = _make_user(setup_db, "race-recipient@example.com")
        doc = _make_document(setup_db, owner.id, filename="race.pdf")
        setup_db.commit()
        owner_id, recipient_id, doc_id = owner.id, recipient.id, doc.id

    def _create_share() -> str:
        with pg_session_factory() as db:
            try:
                db.add(
                    DocumentShare(
                        document_id=doc_id,
                        owner_id=owner_id,
                        recipient_id=recipient_id,
                        permission="view",
                        is_active=True,
                    )
                )
                db.commit()
                return "created"
            except IntegrityError:
                db.rollback()
                return "conflict"

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(_create_share), pool.submit(_create_share)]
        results = sorted(f.result() for f in futures)

    assert results == ["conflict", "created"]


@pytest.mark.integration
def test_audit_foreign_keys_restrict_deletion(db_session: Session) -> None:
    """Deleting users or documents referenced by immutable audit_logs is restricted by FK."""
    actor = _make_user(db_session, "audit-fk@example.com")
    doc = _make_document(db_session, actor.id, filename="audited.pdf")
    db_session.commit()

    AuditChainService.append_event(
        db_session,
        action="DOCUMENT_UPLOAD",
        resource_type="document",
        outcome="SUCCESS",
        actor_id=actor.id,
        document_id=doc.id,
        resource_id=doc.id,
        commit=True,
    )

    with pytest.raises(IntegrityError):
        db_session.execute(
            text("DELETE FROM documents WHERE id = :doc_id"),
            {"doc_id": doc.id},
        )
        db_session.commit()
    db_session.rollback()

    with pytest.raises(IntegrityError):
        db_session.execute(
            text("DELETE FROM users WHERE id = :uid"),
            {"uid": actor.id},
        )
        db_session.commit()
    db_session.rollback()
