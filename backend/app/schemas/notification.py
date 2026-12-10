"""Pydantic v2 response schemas for user document-sharing notifications."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class NotificationItemResponse(BaseModel):
    """Safe notification DTO; never exposes private R2 storage keys or buckets."""

    id: uuid.UUID
    recipient_id: uuid.UUID
    sender_id: uuid.UUID
    sender_name: str
    sender_email: str
    document_id: uuid.UUID
    document_title: str | None
    document_filename: str
    share_id: uuid.UUID
    notification_type: Literal["document_shared"]
    title: str
    message: str
    permission: Literal["view", "download"]
    share_status: Literal["active", "expired", "revoked", "deleted"]
    is_read: bool
    created_at: datetime
    read_at: datetime | None


class NotificationListResponse(BaseModel):
    """Paginated notification feed with authoritative unread count."""

    items: list[NotificationItemResponse]
    total: int
    unread_count: int
    limit: int
    offset: int


class UnreadCountResponse(BaseModel):
    """Lightweight unread notification counter response."""

    unread_count: int
