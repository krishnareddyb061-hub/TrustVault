"""Repository for revocable server-side sessions."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session, joinedload

from app.models.session import SessionModel


class SessionRepository:
    """Encapsulates SQLAlchemy queries for hashed server-side sessions."""

    @staticmethod
    def create(
        db: Session,
        *,
        user_id: uuid.UUID,
        session_token_hash: str,
        tab_secret_hash: str,
        expires_at: datetime,
        ip_address: str | None = None,
        user_agent: str | None = None,
    ) -> SessionModel:
        now = datetime.now(timezone.utc)
        session = SessionModel(
            user_id=user_id,
            session_token_hash=session_token_hash,
            tab_secret_hash=tab_secret_hash,
            ip_address=ip_address,
            user_agent=user_agent,
            created_at=now,
            last_seen_at=now,
            expires_at=expires_at,
        )
        db.add(session)
        db.flush()
        return session

    @staticmethod
    def get_by_token_hash(db: Session, session_token_hash: str) -> SessionModel | None:
        return db.execute(
            select(SessionModel)
            .options(joinedload(SessionModel.user))
            .where(SessionModel.session_token_hash == session_token_hash)
        ).scalar_one_or_none()

    @staticmethod
    def get_by_tab_secret_hash(db: Session, tab_secret_hash: str) -> SessionModel | None:
        return db.execute(
            select(SessionModel)
            .options(joinedload(SessionModel.user))
            .where(SessionModel.tab_secret_hash == tab_secret_hash)
        ).scalar_one_or_none()

    @staticmethod
    def touch(db: Session, session: SessionModel, now: datetime) -> None:
        session.last_seen_at = now
        db.flush()

    @staticmethod
    def revoke(db: Session, session: SessionModel, revoked_at: datetime) -> None:
        if session.revoked_at is None:
            session.revoked_at = revoked_at
            db.flush()

    @staticmethod
    def revoke_all_for_user(
        db: Session,
        user_id: uuid.UUID,
        revoked_at: datetime,
    ) -> int:
        result = db.execute(
            update(SessionModel)
            .where(
                SessionModel.user_id == user_id,
                SessionModel.revoked_at.is_(None),
            )
            .values(revoked_at=revoked_at)
        )
        db.flush()
        return int(result.rowcount or 0)
