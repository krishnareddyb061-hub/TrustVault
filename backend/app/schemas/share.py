"""Strict Pydantic v2 schemas for document sharing and permission management."""

import uuid
from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator, model_validator

from app.schemas.auth import _validate_and_normalize_email


class CreateShareRequest(BaseModel):
    """Payload to share a document; extra fields (like owner_id) are strictly forbidden."""

    model_config = ConfigDict(extra="forbid")

    recipient_email: str | None = None
    recipient_id: uuid.UUID | None = None
    permission: Literal["view", "download", "download_only"] | None = None
    can_view: bool | None = None
    can_download: bool | None = None
    can_print: bool = False
    can_copy: bool = False
    expires_at: datetime | None = None

    @field_validator("recipient_email")
    @classmethod
    def _normalize_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_and_normalize_email(value)

    @field_validator("expires_at")
    @classmethod
    def _validate_expires_at(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        utc_val = (
            value.replace(tzinfo=timezone.utc)
            if value.tzinfo is None
            else value.astimezone(timezone.utc)
        )
        if utc_val <= datetime.now(timezone.utc):
            raise ValueError("expires_at must be in the future.")
        return utc_val

    @model_validator(mode="after")
    def _require_recipient_and_permissions(self) -> "CreateShareRequest":
        if self.recipient_email is None and self.recipient_id is None:
            raise ValueError("Either recipient_email or recipient_id must be provided.")
        if self.can_view is None and self.can_download is None:
            if self.permission == "download":
                self.can_view, self.can_download = True, True
            elif self.permission == "download_only":
                self.can_view, self.can_download = False, True
            else:
                self.can_view, self.can_download = True, False
        else:
            self.can_view = bool(self.can_view) if self.can_view is not None else True
            self.can_download = bool(self.can_download) if self.can_download is not None else False
        if not self.can_view and not self.can_download:
            raise ValueError("At least one of can_view or can_download must be enabled.")
        if self.can_view and self.can_download:
            self.permission = "download"
        elif self.can_download:
            self.permission = "download_only"
        else:
            self.permission = "view"
        return self


class UpdateShareRequest(BaseModel):
    """Payload to update an active share's permission level."""

    model_config = ConfigDict(extra="forbid")

    permission: Literal["view", "download", "download_only"] | None = None
    can_view: bool | None = None
    can_download: bool | None = None
    can_print: bool | None = None
    can_copy: bool | None = None

    @model_validator(mode="after")
    def _normalize_update(self) -> "UpdateShareRequest":
        if self.can_view is None and self.can_download is None:
            if self.permission == "download":
                self.can_view, self.can_download = True, True
            elif self.permission == "download_only":
                self.can_view, self.can_download = False, True
            elif self.permission == "view":
                self.can_view, self.can_download = True, False
        elif self.can_view is not None or self.can_download is not None:
            cv = bool(self.can_view) if self.can_view is not None else True
            cd = bool(self.can_download) if self.can_download is not None else False
            if not cv and not cd:
                raise ValueError("At least one of can_view or can_download must be enabled.")
            self.can_view, self.can_download = cv, cd
            self.permission = "download" if (cv and cd) else ("download_only" if cd else "view")
        return self


class ShareRecipientInfo(BaseModel):
    """Safe recipient identity included in share listings."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    email: str


class DocumentShareResponse(BaseModel):
    """Representation of a document share record."""

    id: uuid.UUID
    document_id: uuid.UUID
    owner_id: uuid.UUID
    recipient: ShareRecipientInfo
    permission: Literal["view", "download", "download_only"]
    can_view: bool = True
    can_download: bool = False
    can_print: bool = False
    can_copy: bool = False
    is_active: bool
    expires_at: datetime | None
    created_at: datetime
    revoked_at: datetime | None


class DocumentSharesListResponse(BaseModel):
    """List of active shares for a document."""

    items: list[DocumentShareResponse]
    total: int


class SharedWithMeItemResponse(BaseModel):
    """Safe shared document entry visible to an authorized recipient (never leaks storage_key)."""

    share_id: uuid.UUID
    document_id: uuid.UUID
    owner_id: uuid.UUID
    owner_name: str
    owner_email: str
    title: str | None
    original_filename: str
    mime_type: str
    file_size: int
    checksum_sha256: str
    permission: Literal["view", "download", "download_only"]
    can_view: bool = True
    can_download: bool = False
    can_print: bool = False
    can_copy: bool = False
    status: Literal["active", "expired", "revoked"] = "active"
    is_unread: bool = False
    notification_id: uuid.UUID | None = None
    shared_at: datetime
    expires_at: datetime | None


class SharedWithMeListResponse(BaseModel):
    """List of active documents shared with the authenticated user."""

    items: list[SharedWithMeItemResponse]
    total: int
