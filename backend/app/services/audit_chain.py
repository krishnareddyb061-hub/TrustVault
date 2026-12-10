"""Concurrency-safe, HMAC hash-chained audit logging and verification service."""

import hashlib
import hmac
import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.audit_log import AuditLog

# 64-bit signed integer key for PostgreSQL transaction-scoped advisory lock.
# Serializes audit-chain tail reads and inserts so concurrent writers cannot fork the chain.
AUDIT_CHAIN_LOCK_ID: int = 741928374610293847
GENESIS_PREVIOUS_HASH: str = "0" * 64


def _normalize_timestamp(ts: datetime) -> str:
    """Normalize a datetime to UTC ISO-8601 with fixed microsecond precision."""
    utc_dt = ts.replace(tzinfo=timezone.utc) if ts.tzinfo is None else ts.astimezone(timezone.utc)
    return utc_dt.strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def _resolve_hmac_secret(hmac_secret: str | bytes | None) -> bytes:
    """Resolve explicit HMAC key or external server secret stored outside PostgreSQL."""
    if hmac_secret is not None:
        raw = hmac_secret.encode("utf-8") if isinstance(hmac_secret, str) else hmac_secret
        if not raw:
            raise ValueError("HMAC secret must not be empty.")
        return raw
    settings = get_settings()
    configured = (
        settings.audit_hmac_secret.get_secret_value()
        or settings.secret_key.get_secret_value()
    )
    return configured.encode("utf-8")


def compute_entry_hash(
    *,
    entry_id: uuid.UUID,
    sequence_number: int,
    actor_id: uuid.UUID | None,
    action: str,
    document_id: uuid.UUID | None,
    resource_type: str,
    resource_id: uuid.UUID | None,
    outcome: str,
    ip_address: str | None,
    user_agent: str | None,
    request_id: str | None,
    metadata: dict[str, Any],
    previous_hash: str,
    timestamp: datetime,
    hmac_secret: str | bytes | None = None,
) -> str:
    """Compute a deterministic HMAC-SHA256 digest over immutable audit fields."""
    canonical_payload = {
        "id": str(entry_id),
        "sequence_number": sequence_number,
        "actor_id": str(actor_id) if actor_id is not None else None,
        "action": action,
        "document_id": str(document_id) if document_id is not None else None,
        "resource_type": resource_type,
        "resource_id": str(resource_id) if resource_id is not None else None,
        "outcome": outcome,
        "ip_address": ip_address,
        "user_agent": user_agent,
        "request_id": request_id,
        "metadata": metadata,
        "previous_hash": previous_hash,
        "timestamp": _normalize_timestamp(timestamp),
    }
    encoded = json.dumps(
        canonical_payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")

    key = _resolve_hmac_secret(hmac_secret)
    return hmac.new(key, encoded, hashlib.sha256).hexdigest()


@dataclass(frozen=True, slots=True)
class AuditChainVerificationResult:
    """Outcome of verifying the full audit_logs cryptographic hash chain."""

    valid: bool
    checked_count: int
    first_broken_sequence: int | None = None
    reason: str | None = None


@dataclass(frozen=True, slots=True)
class AuditChainAnchor:
    """External checkpoint snapshot for periodic off-database tamper anchoring."""

    sequence_number: int
    entry_hash: str
    timestamp: datetime


class AuditChainService:
    """Appends tamper-evident audit entries and verifies HMAC hash-chain integrity."""

    @staticmethod
    def append_event(
        db: Session,
        *,
        action: str,
        resource_type: str = "system",
        outcome: str = "SUCCESS",
        actor_id: uuid.UUID | None = None,
        document_id: uuid.UUID | None = None,
        resource_id: uuid.UUID | None = None,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
        idempotency_key: str | None = None,
        metadata: dict[str, Any] | None = None,
        hmac_secret: str | bytes | None = None,
        commit: bool = True,
    ) -> AuditLog:
        """Append an audit log entry under a PostgreSQL transaction-scoped advisory lock."""
        db.execute(
            text("SELECT pg_advisory_xact_lock(:lock_id)"),
            {"lock_id": AUDIT_CHAIN_LOCK_ID},
        )

        # Retry deduplication: return existing entry if the same idempotency_key was already recorded.
        if idempotency_key is not None:
            existing = db.execute(
                select(AuditLog).where(AuditLog.idempotency_key == idempotency_key)
            ).scalar_one_or_none()
            if existing is not None:
                return existing

        last_entry = db.execute(
            select(AuditLog).order_by(AuditLog.sequence_number.desc()).limit(1)
        ).scalar_one_or_none()

        previous_hash = (
            last_entry.entry_hash if last_entry is not None else GENESIS_PREVIOUS_HASH
        )

        sequence_number = int(
            db.execute(text("SELECT nextval('audit_logs_sequence_number_seq')")).scalar_one()
        )
        if last_entry is not None and sequence_number <= last_entry.sequence_number:
            raise RuntimeError(
                f"Non-monotonic audit sequence generated: {sequence_number} <= {last_entry.sequence_number}"
            )

        entry_id = uuid.uuid4()
        timestamp = datetime.now(timezone.utc)
        normalized_metadata = metadata if metadata is not None else {}

        entry_hash = compute_entry_hash(
            entry_id=entry_id,
            sequence_number=sequence_number,
            actor_id=actor_id,
            action=action,
            document_id=document_id,
            resource_type=resource_type,
            resource_id=resource_id,
            outcome=outcome,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata=normalized_metadata,
            previous_hash=previous_hash,
            timestamp=timestamp,
            hmac_secret=hmac_secret,
        )

        entry = AuditLog(
            id=entry_id,
            sequence_number=sequence_number,
            actor_id=actor_id,
            action=action,
            document_id=document_id,
            resource_type=resource_type,
            resource_id=resource_id,
            outcome=outcome,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            idempotency_key=idempotency_key,
            timestamp=timestamp,
            event_metadata=normalized_metadata,
            previous_hash=previous_hash,
            entry_hash=entry_hash,
        )
        db.add(entry)
        db.flush()
        if commit:
            db.commit()
            db.refresh(entry)
        return entry

    @staticmethod
    def verify_chain(
        db: Session,
        *,
        hmac_secret: str | bytes | None = None,
        expected_anchor: AuditChainAnchor | None = None,
    ) -> AuditChainVerificationResult:
        """Verify monotonic ordering, linkage, HMAC digests, and optional external anchor."""
        # Security: expire ORM identity map so verify_chain always reads live DB state.
        db.expire_all()
        entries = db.execute(
            select(AuditLog).order_by(AuditLog.sequence_number.asc())
        ).scalars().all()

        if not entries:
            if expected_anchor is not None:
                return AuditChainVerificationResult(
                    valid=False,
                    checked_count=0,
                    first_broken_sequence=expected_anchor.sequence_number,
                    reason="Audit log is empty but external anchor expects prior entries",
                )
            return AuditChainVerificationResult(valid=True, checked_count=0)

        expected_previous_hash = GENESIS_PREVIOUS_HASH
        prev_sequence = 0
        anchor_matched = expected_anchor is None

        for idx, entry in enumerate(entries, start=1):
            if entry.sequence_number <= prev_sequence:
                return AuditChainVerificationResult(
                    valid=False,
                    checked_count=idx,
                    first_broken_sequence=entry.sequence_number,
                    reason=(
                        f"Non-monotonic sequence_number {entry.sequence_number} "
                        f"after {prev_sequence}"
                    ),
                )

            if entry.previous_hash != expected_previous_hash:
                return AuditChainVerificationResult(
                    valid=False,
                    checked_count=idx,
                    first_broken_sequence=entry.sequence_number,
                    reason="previous_hash mismatch against preceding audit entry",
                )

            expected_hash = compute_entry_hash(
                entry_id=entry.id,
                sequence_number=entry.sequence_number,
                actor_id=entry.actor_id,
                action=entry.action,
                document_id=entry.document_id,
                resource_type=entry.resource_type,
                resource_id=entry.resource_id,
                outcome=entry.outcome,
                ip_address=entry.ip_address,
                user_agent=entry.user_agent,
                request_id=entry.request_id,
                metadata=entry.event_metadata,
                previous_hash=entry.previous_hash,
                timestamp=entry.timestamp,
                hmac_secret=hmac_secret,
            )

            if not hmac.compare_digest(entry.entry_hash, expected_hash):
                return AuditChainVerificationResult(
                    valid=False,
                    checked_count=idx,
                    first_broken_sequence=entry.sequence_number,
                    reason="entry_hash HMAC verification failed (payload mismatch)",
                )

            if (
                expected_anchor is not None
                and entry.sequence_number == expected_anchor.sequence_number
            ):
                if not hmac.compare_digest(entry.entry_hash, expected_anchor.entry_hash):
                    return AuditChainVerificationResult(
                        valid=False,
                        checked_count=idx,
                        first_broken_sequence=entry.sequence_number,
                        reason="External anchor entry_hash mismatch",
                    )
                anchor_matched = True

            expected_previous_hash = entry.entry_hash
            prev_sequence = entry.sequence_number

        if not anchor_matched and expected_anchor is not None:
            return AuditChainVerificationResult(
                valid=False,
                checked_count=len(entries),
                first_broken_sequence=expected_anchor.sequence_number,
                reason="External anchor sequence_number is missing (possible tail deletion)",
            )

        return AuditChainVerificationResult(valid=True, checked_count=len(entries))

    @staticmethod
    def get_latest_anchor(db: Session) -> AuditChainAnchor | None:
        """Return the latest chain head for periodic external anchoring."""
        db.expire_all()
        last_entry = db.execute(
            select(AuditLog).order_by(AuditLog.sequence_number.desc()).limit(1)
        ).scalar_one_or_none()
        if last_entry is None:
            return None
        return AuditChainAnchor(
            sequence_number=last_entry.sequence_number,
            entry_hash=last_entry.entry_hash,
            timestamp=last_entry.timestamp,
        )
