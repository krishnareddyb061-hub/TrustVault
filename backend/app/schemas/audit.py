"""Pydantic v2 response schemas for audit trail and hash-chain verification."""

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict


class AuditLogEntryResponse(BaseModel):
    """Read-only representation of an immutable audit_logs record."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    sequence_number: int
    actor_id: uuid.UUID | None
    actor_email: str | None = None
    action: str
    document_id: uuid.UUID | None
    document_filename: str | None = None
    resource_type: str
    resource_id: uuid.UUID | None
    outcome: str
    ip_address: str | None
    request_id: str | None
    timestamp: datetime
    metadata: dict[str, Any]
    previous_hash: str
    entry_hash: str


class DocumentAuditListResponse(BaseModel):
    """Paginated audit trail for a single document."""

    document_id: uuid.UUID
    items: list[AuditLogEntryResponse]
    total: int
    limit: int
    offset: int


class AuditFeedResponse(BaseModel):
    """Paginated audit feed for user activity or admin overview."""

    items: list[AuditLogEntryResponse]
    total: int
    limit: int
    offset: int


class AuditAnchorResponse(BaseModel):
    """Checkpoint snapshot for external anchoring."""

    sequence_number: int
    entry_hash: str
    timestamp: datetime


class AuditChainVerifyResponse(BaseModel):
    """Verification report for the global audit hash chain."""

    valid: bool
    checked_count: int
    first_broken_sequence: int | None
    reason: str | None
    latest_anchor: AuditAnchorResponse | None


class AdminSummaryResponse(BaseModel):
    """Real-time system overview for administrators."""

    total_users: int
    active_users: int
    total_documents: int
    active_shares: int
    total_audit_events: int
    chain_verification: AuditChainVerifyResponse
