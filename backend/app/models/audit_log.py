"""Append-only, hash-chained audit log ORM model with application-level guards."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Sequence,
    String,
    Text,
    Uuid,
    desc,
    event,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, ORMExecuteState, Session, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.document import Document
    from app.models.user import User

AUDIT_SEQUENCE = Sequence("audit_logs_sequence_number_seq")


class AuditLog(Base):
    """Tamper-evident, strictly append-only audit trail entry."""

    __tablename__ = "audit_logs"
    __table_args__ = (
        CheckConstraint("sequence_number > 0", name="ck_audit_logs_sequence_positive"),
        CheckConstraint(
            "outcome IN ('SUCCESS', 'DENIED', 'FAILURE')",
            name="ck_audit_logs_outcome_valid",
        ),
        CheckConstraint(
            "previous_hash ~ '^[0-9a-f]{64}$'",
            name="ck_audit_logs_previous_hash_hex",
        ),
        CheckConstraint(
            "entry_hash ~ '^[0-9a-f]{64}$'",
            name="ck_audit_logs_entry_hash_hex",
        ),
        Index("ix_audit_logs_document_seq", "document_id", desc("sequence_number")),
        Index("ix_audit_logs_actor_seq", "actor_id", desc("sequence_number")),
        Index("ix_audit_logs_action_timestamp", "action", desc("timestamp")),
        Index(
            "uq_audit_logs_idempotency_key",
            "idempotency_key",
            unique=True,
            postgresql_where=text("idempotency_key IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    # Monotonic sequence guarantees deterministic total ordering even for simultaneous events.
    sequence_number: Mapped[int] = mapped_column(
        BigInteger,
        AUDIT_SEQUENCE,
        nullable=False,
        unique=True,
        server_default=text("nextval('audit_logs_sequence_number_seq')"),
    )
    # Security: RESTRICT prevents deleting users/documents referenced by immutable audit records.
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True,
    )
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    document_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("documents.id", ondelete="RESTRICT"),
        nullable=True,
    )
    resource_type: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        default="system",
        server_default=text("'system'"),
    )
    resource_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        nullable=True,
    )
    outcome: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default="SUCCESS",
        server_default=text("'SUCCESS'"),
    )
    ip_address: Mapped[str | None] = mapped_column(String(45), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(Text, nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
    )
    # Column name in DB is `metadata`; mapped to `event_metadata` to avoid DeclarativeBase.metadata clash.
    event_metadata: Mapped[dict[str, Any]] = mapped_column(
        "metadata",
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    previous_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    entry_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)

    actor: Mapped["User | None"] = relationship(back_populates="audit_logs")
    document: Mapped["Document | None"] = relationship(back_populates="audit_logs")


# Security: application-level append-only guards prevent ORM UPDATE/DELETE before SQL execution.
@event.listens_for(AuditLog, "before_update")
def _prevent_audit_log_orm_update(_mapper, _connection, _target) -> None:
    raise PermissionError("audit_logs is append-only: application-level UPDATE is forbidden")


@event.listens_for(AuditLog, "before_delete")
def _prevent_audit_log_orm_delete(_mapper, _connection, _target) -> None:
    raise PermissionError("audit_logs is append-only: application-level DELETE is forbidden")


@event.listens_for(Session, "before_flush")
def _prevent_audit_log_session_mutation(session: Session, _flush_context, _instances) -> None:
    for obj in session.dirty:
        if isinstance(obj, AuditLog) and session.is_modified(obj, include_collections=False):
            raise PermissionError(
                "audit_logs is append-only: application-level UPDATE is forbidden"
            )
    for obj in session.deleted:
        if isinstance(obj, AuditLog):
            raise PermissionError(
                "audit_logs is append-only: application-level DELETE is forbidden"
            )


@event.listens_for(Session, "do_orm_execute")
def _prevent_audit_log_bulk_mutation(orm_execute_state: ORMExecuteState) -> None:
    if orm_execute_state.is_update or orm_execute_state.is_delete:
        statement = orm_execute_state.statement
        target_table = getattr(statement, "table", None)
        if target_table is not None and target_table.name == AuditLog.__tablename__:
            raise PermissionError(
                "audit_logs is append-only: application-level bulk UPDATE/DELETE is forbidden"
            )
