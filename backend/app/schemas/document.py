"""Pydantic v2 response schemas for document upload and metadata endpoints."""

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class DocumentMetadataResponse(BaseModel):
    """Safe document metadata DTO; never exposes storage_key, storage_bucket, or R2 URLs."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    owner_id: uuid.UUID
    title: str | None
    original_filename: str
    mime_type: str
    file_size: int
    checksum_sha256: str
    access_level: str
    active_share_count: int = 0
    created_at: datetime
    updated_at: datetime


class OwnedDocumentsResponse(BaseModel):
    """Paginated/list wrapper for owned documents."""

    items: list[DocumentMetadataResponse]
    total: int


class DocumentPermissionsResponse(BaseModel):
    """Effective permissions for the authenticated user on a document."""

    document_id: uuid.UUID
    access_level: str
    can_view: bool
    can_download: bool
    can_print: bool
    can_copy: bool
