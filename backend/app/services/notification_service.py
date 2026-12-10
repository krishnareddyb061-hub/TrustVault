"""Notification lifecycle service with strict per-user ownership checks."""

import uuid
from datetime import datetime, timezone
from typing import Literal

from sqlalchemy.orm import Session

from app.core.exceptions import AuthorizationError, NotFoundError
from app.models.document import Document
from app.models.document_share import DocumentShare
from app.models.notification import Notification
from app.models.user import User
from app.repositories.notification_repository import NotificationRepository
from app.schemas.notification import NotificationItemResponse
from app.services.notification_realtime import notification_broker


def _ensure_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def compute_share_status(
    share: DocumentShare,
    document: Document,
    *,
    now: datetime | None = None,
) -> Literal["active", "expired", "revoked", "deleted"]:
    """Compute authoritative current status of a document share."""
    current = now or datetime.now(timezone.utc)
    if document.deleted_at is not None:
        return "deleted"
    if not share.is_active or share.revoked_at is not None:
        return "revoked"
    if share.expires_at is not None and _ensure_utc(share.expires_at) <= current:
        return "expired"
    return "active"


def to_notification_dto(row: Notification) -> NotificationItemResponse:
    """Serialize Notification with dynamic live permission & share status (never leaks storage_key)."""
    status = compute_share_status(row.share, row.document)
    perm = row.share.permission if row.share.permission in ("view", "download") else "view"
    return NotificationItemResponse(
        id=row.id,
        recipient_id=row.recipient_id,
        sender_id=row.sender_id,
        sender_name=row.sender.name,
        sender_email=row.sender.email,
        document_id=row.document_id,
        document_title=row.document.title,
        document_filename=row.document.original_filename,
        share_id=row.share_id,
        notification_type="document_shared",
        title=row.title,
        message=row.message,
        permission=perm,  # type: ignore[arg-type]
        share_status=status,
        is_read=row.is_read,
        created_at=row.created_at,
        read_at=row.read_at,
    )


class NotificationService:
    """Enforces ownership on every notification read/mark/delete and emits safe broadcasts."""

    @staticmethod
    def build_document_shared_notification(
        db: Session,
        *,
        sender: User,
        recipient: User,
        document: Document,
        share: DocumentShare,
    ) -> Notification | None:
        """Persist a document-sharing notification inside the active DB transaction."""
        if recipient.id == sender.id:
            return None

        perm_label = "Download" if share.permission == "download" else "View Only"
        title = "New document shared with you"
        message = (
            f"{sender.name} shared {document.original_filename} with you "
            f"(Permission: {perm_label})."
        )
        return NotificationRepository.create_idempotent(
            db,
            recipient_id=recipient.id,
            sender_id=sender.id,
            document_id=document.id,
            share_id=share.id,
            title=title,
            message=message,
            notification_type="document_shared",
        )

    @staticmethod
    def publish_share_notification(db: Session, notification_id: uuid.UUID) -> None:
        """Broadcast a newly committed notification strictly to its recipient's WS room."""
        row = NotificationRepository.get_by_id(db, notification_id)
        if row is None:
            return
        dto = to_notification_dto(row)
        notification_broker.publish_to_user(
            row.recipient_id,
            {
                "type": "NOTIFICATION_CREATED",
                "notification": dto.model_dump(mode="json"),
            },
        )

    @staticmethod
    def list_notifications(
        db: Session,
        *,
        actor: User,
        limit: int = 20,
        offset: int = 0,
        unread_only: bool = False,
    ) -> tuple[list[NotificationItemResponse], int, int]:
        rows, total, unread_count = NotificationRepository.list_for_recipient(
            db,
            recipient_id=actor.id,
            limit=limit,
            offset=offset,
            unread_only=unread_only,
        )
        return [to_notification_dto(row) for row in rows], total, unread_count

    @staticmethod
    def get_unread_count(db: Session, *, actor: User) -> int:
        return NotificationRepository.count_unread(db, recipient_id=actor.id)

    @staticmethod
    def _require_owned_notification(
        db: Session,
        *,
        actor: User,
        notification_id: uuid.UUID,
    ) -> Notification:
        row = NotificationRepository.get_by_id(db, notification_id)
        if row is None:
            raise NotFoundError("Notification not found.")
        if row.recipient_id != actor.id:
            raise AuthorizationError("Not authorized to access or modify this notification.")
        return row

    @staticmethod
    def mark_read(
        db: Session,
        *,
        actor: User,
        notification_id: uuid.UUID,
    ) -> NotificationItemResponse:
        row = NotificationService._require_owned_notification(
            db,
            actor=actor,
            notification_id=notification_id,
        )
        now = datetime.now(timezone.utc)
        NotificationRepository.mark_read(db, row, read_at=now)
        db.commit()
        db.refresh(row)
        return to_notification_dto(row)

    @staticmethod
    def mark_all_read(db: Session, *, actor: User) -> int:
        now = datetime.now(timezone.utc)
        updated = NotificationRepository.mark_all_read(db, recipient_id=actor.id, read_at=now)
        db.commit()
        return updated

    @staticmethod
    def delete_notification(
        db: Session,
        *,
        actor: User,
        notification_id: uuid.UUID,
    ) -> None:
        row = NotificationService._require_owned_notification(
            db,
            actor=actor,
            notification_id=notification_id,
        )
        NotificationRepository.delete(db, row)
        db.commit()
