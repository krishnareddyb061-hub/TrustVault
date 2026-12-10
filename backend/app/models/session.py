"""Server-side session ORM model storing only hashed session tokens."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, Text, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.user import User


class SessionModel(Base):
    """Revocable server-side session record; never stores raw bearer tokens."""

    __tablename__ = "sessions"
    __table_args__ = (
        CheckConstraint(
            "session_token_hash ~ '^[0-9a-f]{64}$'",
            name="ck_sessions_token_hash_hex",
        ),
        CheckConstraint(
            "tab_secret_hash ~ '^[0-9a-f]{64}$'",
            name="ck_sessions_tab_secret_hash_hex",
        ),
        CheckConstraint(
            "expires_at > created_at",
            name="ck_sessions_expires_after_created",
        ),
        Index("ix_sessions_user_active", "user_id", "revoked_at", "expires_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    # Security: 64-char lowercase SHA-256 digest of the opaque CSPRNG cookie token.
    session_token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    # Security: 64-char lowercase HMAC-SHA256 digest uniquely identifying this browser tab session.
    tab_secret_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    pending_revoke_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    ip_address: Mapped[str | None] = mapped_column(String(45), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
    )
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    user: Mapped["User"] = relationship(back_populates="sessions")
