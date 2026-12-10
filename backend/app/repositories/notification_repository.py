"""Repository for recipient-scoped document sharing notifications."""

import uuid
from datetime import datetime

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, joinedload

from app.models.notification import Notification


class NotificationRepository:
    """Encapsulates SQLAlchemy queries for Notification records."""

    @staticmethod
    def get_by_share_and_type(
        db: Session,
        *,
        share_id: uuid.UUID,
        notification_type: str = "document_shared",
    ) -> Notification | None:
        return db.execute(
            select(Notification).where(
                Notification.share_id == share_id,
                Notification.notification_type == notification_type,
            )
        ).scalar_one_or_none()

    @staticmethod
    def create_idempotent(
        db: Session,
        *,
        recipient_id: uuid.UUID,
        sender_id: uuid.UUID,
        document_id: uuid.UUID,
        share_id: uuid.UUID,
        title: str,
        message: str,
        notification_type: str = "document_shared",
    ) -> Notification:
        existing = NotificationRepository.get_by_share_and_type(
            db,
            share_id=share_id,
            notification_type=notification_type,
        )
        if existing is not None:
            return existing

        notification = Notification(
            recipient_id=recipient_id,
            sender_id=sender_id,
            document_id=document_id,
            share_id=share_id,
            notification_type=notification_type,
            title=title,
            message=message,
            is_read=False,
        )
        db.add(notification)
        db.flush()
        return notification

    @staticmethod
    def get_by_id(db: Session, notification_id: uuid.UUID) -> Notification | None:
        return db.execute(
            select(Notification)
            .options(
                joinedload(Notification.sender),
                joinedload(Notification.document),
                joinedload(Notification.share),
            )
            .where(Notification.id == notification_id)
        ).scalar_one_or_none()

    @staticmethod
    def list_for_recipient(
        db: Session,
        *,
        recipient_id: uuid.UUID,
        limit: int = 20,
        offset: int = 0,
        unread_only: bool = False,
    ) -> tuple[list[Notification], int, int]:
        base_filter = [Notification.recipient_id == recipient_id]
        unread_count = NotificationRepository.count_unread(db, recipient_id=recipient_id)

        filtered = [*base_filter]
        if unread_only:
            filtered.append(Notification.is_read.is_(False))

        total = int(
            db.execute(select(func.count(Notification.id)).where(*filtered)).scalar_one() or 0
        )

        rows = list(
            db.execute(
                select(Notification)
                .options(
                    joinedload(Notification.sender),
                    joinedload(Notification.document),
                    joinedload(Notification.share),
                )
                .where(*filtered)
                .order_by(Notification.created_at.desc())
                .limit(limit)
                .offset(offset)
            )
            .scalars()
            .all()
        )
        return rows, total, unread_count

    @staticmethod
    def count_unread(db: Session, *, recipient_id: uuid.UUID) -> int:
        return int(
            db.execute(
                select(func.count(Notification.id)).where(
                    Notification.recipient_id == recipient_id,
                    Notification.is_read.is_(False),
                )
            ).scalar_one()
            or 0
        )

    @staticmethod
    def mark_read(
        db: Session,
        notification: Notification,
        *,
        read_at: datetime,
    ) -> Notification:
        if not notification.is_read:
            notification.is_read = True
            notification.read_at = read_at
            db.flush()
        return notification

    @staticmethod
    def mark_all_read(
        db: Session,
        *,
        recipient_id: uuid.UUID,
        read_at: datetime,
    ) -> int:
        result = db.execute(
            update(Notification)
            .where(
                Notification.recipient_id == recipient_id,
                Notification.is_read.is_(False),
            )
            .values(is_read=True, read_at=read_at)
        )
        db.flush()
        return int(result.rowcount or 0)

    @staticmethod
    def delete(db: Session, notification: Notification) -> None:
        db.delete(notification)
        db.flush()

    @staticmethod
    def get_unread_share_map(
        db: Session,
        *,
        recipient_id: uuid.UUID,
        share_ids: list[uuid.UUID],
    ) -> dict[uuid.UUID, Notification]:
        if not share_ids:
            return {}
        rows = db.execute(
            select(Notification).where(
                Notification.recipient_id == recipient_id,
                Notification.share_id.in_(share_ids),
            )
        ).scalars().all()
        return {row.share_id: row for row in rows}
