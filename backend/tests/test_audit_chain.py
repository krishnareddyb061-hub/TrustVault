"""PostgreSQL integration tests for audit-log immutability, ORM guards, HMAC, and concurrency."""

from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import delete, select, text, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session, sessionmaker

from app.models.audit_log import AuditLog
from app.models.user import User
from app.services.audit_chain import GENESIS_PREVIOUS_HASH, AuditChainService


@pytest.mark.integration
@pytest.mark.security
def test_audit_chain_linkage_hmac_and_anchor(db_session: Session) -> None:
    """Audit entries form a monotonic hash chain supporting HMAC verification and anchoring."""
    user = User(
        name="Chain User",
        email="chain-user@example.com",
        password_hash="$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNo",
    )
    db_session.add(user)
    db_session.commit()

    hmac_key = "test-hmac-secret-key-for-chain-verification"

    e1 = AuditChainService.append_event(
        db_session,
        action="AUTH_REGISTER",
        resource_type="user",
        outcome="SUCCESS",
        actor_id=user.id,
        resource_id=user.id,
        metadata={"method": "password", "nested": {"b": 2, "a": 1}},
        hmac_secret=hmac_key,
        commit=True,
    )
    e2 = AuditChainService.append_event(
        db_session,
        action="AUTH_LOGIN",
        resource_type="session",
        outcome="SUCCESS",
        actor_id=user.id,
        ip_address="192.0.2.10",
        hmac_secret=hmac_key,
        commit=True,
    )
    e3 = AuditChainService.append_event(
        db_session,
        action="DOCUMENT_DOWNLOAD",
        resource_type="document",
        outcome="DENIED",
        actor_id=user.id,
        request_id="req-123",
        hmac_secret=hmac_key,
        commit=True,
    )

    assert e1.previous_hash == GENESIS_PREVIOUS_HASH
    assert e2.previous_hash == e1.entry_hash
    assert e3.previous_hash == e2.entry_hash
    assert e1.sequence_number < e2.sequence_number < e3.sequence_number

    verification = AuditChainService.verify_chain(db_session, hmac_secret=hmac_key)
    assert verification.valid is True
    assert verification.checked_count == 3
    assert verification.first_broken_sequence is None

    # Verification with wrong HMAC secret detects tampering/key mismatch
    wrong_key_result = AuditChainService.verify_chain(db_session, hmac_secret="wrong-key")
    assert wrong_key_result.valid is False
    assert wrong_key_result.first_broken_sequence == e1.sequence_number

    # Latest anchor matches chain head
    anchor = AuditChainService.get_latest_anchor(db_session)
    assert anchor is not None
    assert anchor.sequence_number == e3.sequence_number
    assert anchor.entry_hash == e3.entry_hash


@pytest.mark.integration
@pytest.mark.security
def test_audit_logs_prevent_app_level_and_db_level_mutations(db_session: Session) -> None:
    """Both SQLAlchemy ORM guards and PostgreSQL triggers reject UPDATE, DELETE, and TRUNCATE."""
    entry = AuditChainService.append_event(
        db_session,
        action="AUTH_LOGIN",
        resource_type="session",
        outcome="FAILURE",
        metadata={"reason": "invalid_password"},
        commit=True,
    )

    # 1. Application-level ORM instance UPDATE blocked before hitting PostgreSQL
    with pytest.raises(PermissionError, match="append-only"):
        entry.action = "tampered_via_orm"
        db_session.flush()
    db_session.rollback()

    # 2. Application-level ORM instance DELETE blocked before hitting PostgreSQL
    fresh_entry = db_session.get(AuditLog, entry.id)
    assert fresh_entry is not None
    with pytest.raises(PermissionError, match="append-only"):
        db_session.delete(fresh_entry)
        db_session.flush()
    db_session.rollback()

    # 3. Application-level bulk ORM UPDATE/DELETE blocked
    with pytest.raises(PermissionError, match="append-only"):
        db_session.execute(
            update(AuditLog).where(AuditLog.id == entry.id).values(action="tampered_bulk")
        )
    db_session.rollback()

    with pytest.raises(PermissionError, match="append-only"):
        db_session.execute(delete(AuditLog).where(AuditLog.id == entry.id))
    db_session.rollback()

    # 4. Direct SQL UPDATE blocked by PostgreSQL trigger
    with pytest.raises(DBAPIError, match="audit_logs is append-only: UPDATE and DELETE are forbidden"):
        db_session.execute(
            text("UPDATE audit_logs SET action = 'tampered' WHERE id = :entry_id"),
            {"entry_id": entry.id},
        )
        db_session.commit()
    db_session.rollback()

    # 5. Direct SQL DELETE blocked by PostgreSQL trigger
    with pytest.raises(DBAPIError, match="audit_logs is append-only: UPDATE and DELETE are forbidden"):
        db_session.execute(
            text("DELETE FROM audit_logs WHERE id = :entry_id"),
            {"entry_id": entry.id},
        )
        db_session.commit()
    db_session.rollback()

    # 6. Direct SQL TRUNCATE blocked by PostgreSQL statement trigger
    with pytest.raises(DBAPIError, match="audit_logs is append-only: TRUNCATE is forbidden"):
        db_session.execute(text("TRUNCATE TABLE audit_logs"))
        db_session.commit()
    db_session.rollback()

    # Chain remains completely intact
    verification = AuditChainService.verify_chain(db_session)
    assert verification.valid is True
    assert verification.checked_count == 1


@pytest.mark.integration
@pytest.mark.security
def test_concurrent_audit_writes_do_not_fork_chain(
    pg_session_factory: sessionmaker[Session],
) -> None:
    """Concurrent advisory-locked audit writes produce a single linear hash chain."""
    worker_count = 16

    def _write_audit(idx: int) -> int:
        with pg_session_factory() as db:
            entry = AuditChainService.append_event(
                db,
                action="CONCURRENT_ACCESS_CHECK",
                resource_type="document",
                outcome="SUCCESS",
                request_id=f"req-concurrent-{idx}",
                metadata={"worker": idx},
                commit=True,
            )
            return entry.sequence_number

    with ThreadPoolExecutor(max_workers=8) as pool:
        sequences = list(pool.map(_write_audit, range(worker_count)))

    assert len(sequences) == worker_count
    assert len(set(sequences)) == worker_count

    with pg_session_factory() as verify_db:
        rows = verify_db.execute(
            select(AuditLog).order_by(AuditLog.sequence_number.asc())
        ).scalars().all()
        assert len(rows) == worker_count

        verification = AuditChainService.verify_chain(verify_db)
        assert verification.valid is True
        assert verification.checked_count == worker_count
        assert verification.first_broken_sequence is None
