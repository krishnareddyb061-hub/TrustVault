"""User ORM model with normalized email enforcement and role constraint."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, CheckConstraint, DateTime, Integer, String, Text, Uuid, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.audit_log import AuditLog
    from app.models.document import Document
    from app.models.document_share import DocumentShare
    from app.models.session import SessionModel


class User(Base):
    """Registered TrustVault user identity and credential record."""

    __tablename__ = "users"
    __table_args__ = (
        # Security: enforce lowercase, whitespace-free, structurally valid email at DB level.
        CheckConstraint(
            "email = lower(btrim(email)) AND length(btrim(email)) > 3 AND position('@' in email) > 1",
            name="ck_users_email_normalized",
        ),
        CheckConstraint(
            "role IN ('user', 'admin')",
            name="ck_users_role_valid",
        ),
        CheckConstraint(
            "failed_login_attempts >= 0",
            name="ck_users_failed_attempts_non_negative",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    email: Mapped[str] = mapped_column(String(320), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    role: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="user",
        server_default=text("'user'"),
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
    )
    failed_login_attempts: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    locked_until: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    totp_secret: Mapped[str | None] = mapped_column(String(64), nullable=True)
    mfa_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
    )
    preferences: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
    )

    sessions: Mapped[list["SessionModel"]] = relationship(
        back_populates="user",
        passive_deletes=True,
    )
    owned_documents: Mapped[list["Document"]] = relationship(
        back_populates="owner",
        passive_deletes=True,
    )
    shares_granted: Mapped[list["DocumentShare"]] = relationship(
        back_populates="owner",
        foreign_keys="DocumentShare.owner_id",
        passive_deletes=True,
    )
    shares_received: Mapped[list["DocumentShare"]] = relationship(
        back_populates="recipient",
        foreign_keys="DocumentShare.recipient_id",
        passive_deletes=True,
    )
    audit_logs: Mapped[list["AuditLog"]] = relationship(
        back_populates="actor",
        passive_deletes=True,
    )

    @validates("email")
    def _normalize_email(self, _key: str, value: str) -> str:
        """Normalize emails to trimmed lowercase before persistence."""
        normalized = value.strip().lower()
        if "@" not in normalized or len(normalized) <= 3:
            raise ValueError("Email must be a valid non-empty address.")
        return normalized
