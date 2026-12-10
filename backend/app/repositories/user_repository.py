"""Repository for user persistence and credential state queries."""

import uuid
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.user import User


class UserRepository:
    """Encapsulates SQLAlchemy queries for User records."""

    @staticmethod
    def get_by_id(db: Session, user_id: uuid.UUID) -> User | None:
        return db.get(User, user_id)

    @staticmethod
    def get_by_email(db: Session, email: str) -> User | None:
        normalized = email.strip().lower()
        return db.execute(
            select(User).where(User.email == normalized)
        ).scalar_one_or_none()

    @staticmethod
    def create(
        db: Session,
        *,
        name: str,
        email: str,
        password_hash: str,
        role: str = "user",
    ) -> User:
        user = User(
            name=name.strip(),
            email=email.strip().lower(),
            password_hash=password_hash,
            role=role,
            is_active=True,
        )
        db.add(user)
        db.flush()
        return user

    @staticmethod
    def record_failed_login(
        db: Session,
        user: User,
        *,
        max_attempts: int,
        locked_until: datetime,
    ) -> None:
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= max_attempts:
            user.locked_until = locked_until
        db.flush()

    @staticmethod
    def reset_login_failures(db: Session, user: User) -> None:
        user.failed_login_attempts = 0
        user.locked_until = None
        db.flush()
