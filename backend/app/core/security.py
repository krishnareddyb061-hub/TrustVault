"""Cryptographic primitives: Argon2id password hashing, session token hashing, and CSRF."""

import hashlib
import hmac
import secrets
import uuid

from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.core.config import get_settings


def _build_password_hasher() -> PasswordHasher:
    settings = get_settings()
    return PasswordHasher(
        time_cost=settings.argon2_time_cost,
        memory_cost=settings.argon2_memory_cost,
        parallelism=settings.argon2_parallelism,
        hash_len=32,
        salt_len=16,
        type=Type.ID,
    )


# Precomputed dummy Argon2id hash used during failed email lookups to equalize timing.
_PASSWORD_HASHER = _build_password_hasher()
_DUMMY_ARGON2_HASH = _PASSWORD_HASHER.hash("trustvault-dummy-password-timing-padding")


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _PASSWORD_HASHER.hash(password)


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against an Argon2id hash without raising on mismatch."""
    try:
        return _PASSWORD_HASHER.verify(stored_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def verify_dummy_password(password: str) -> None:
    """Run Argon2id verification against a dummy hash to resist timing-based email enumeration."""
    verify_password(password, _DUMMY_ARGON2_HASH)


def needs_password_rehash(stored_hash: str) -> bool:
    """Return True if the stored Argon2id hash uses outdated cost parameters."""
    try:
        return _PASSWORD_HASHER.check_needs_rehash(stored_hash)
    except InvalidHashError:
        return False


def generate_session_token() -> str:
    """Generate a 256-bit cryptographically secure random opaque session token."""
    return secrets.token_urlsafe(32)


def hash_session_token(raw_token: str) -> str:
    """Compute a 64-char lowercase HMAC-SHA256 digest of a raw session token.

    Security: raw session tokens are never persisted or logged; only this digest is stored
    in `sessions.session_token_hash`.
    """
    secret = get_settings().secret_key.get_secret_value().encode("utf-8")
    return hmac.new(secret, raw_token.encode("utf-8"), hashlib.sha256).hexdigest()


def generate_csrf_token(session_id: uuid.UUID | None = None) -> str:
    """Generate an HMAC-signed CSRF token (`nonce.signature`) bound to session_id when present."""
    nonce = secrets.token_urlsafe(24)
    secret = get_settings().secret_key.get_secret_value().encode("utf-8")
    scope = str(session_id) if session_id is not None else "anon"
    sig = hmac.new(secret, f"{nonce}:{scope}".encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{nonce}.{sig}"


def verify_csrf_signature(
    header_token: str | None,
    *,
    session_id: uuid.UUID,
) -> bool:
    """Validate HMAC-signed CSRF token against the caller's active session ID."""
    if not header_token or "." not in header_token:
        return False
    nonce, provided_sig = header_token.split(".", 1)
    if not nonce or not provided_sig:
        return False
    secret = get_settings().secret_key.get_secret_value().encode("utf-8")
    expected_sig = hmac.new(
        secret,
        f"{nonce}:{session_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(provided_sig, expected_sig)


def verify_csrf_token(
    header_token: str | None,
    cookie_token: str | None,
    *,
    session_id: uuid.UUID,
) -> bool:
    """Validate double-submit CSRF token bound to the caller's active session ID."""
    if not header_token or not cookie_token:
        return False
    if not hmac.compare_digest(header_token, cookie_token):
        return False
    return verify_csrf_signature(header_token, session_id=session_id)
