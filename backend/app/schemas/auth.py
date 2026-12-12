"""Strict Pydantic v2 schemas for authentication and session endpoints."""

import re
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

_EMAIL_RE = re.compile(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$")


def _validate_and_normalize_email(value: str) -> str:
    normalized = value.strip().lower()
    if len(normalized) > 320 or not _EMAIL_RE.match(normalized):
        raise ValueError("Invalid email address format.")
    return normalized


class RegisterRequest(BaseModel):
    """Payload for new user registration (extra fields forbidden to block mass assignment)."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=150)
    email: str = Field(..., min_length=5, max_length=320)
    password: str = Field(..., min_length=12, max_length=128)

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Name cannot be blank.")
        return cleaned

    @field_validator("email")
    @classmethod
    def _normalize_email(cls, value: str) -> str:
        return _validate_and_normalize_email(value)


class LoginRequest(BaseModel):
    """Payload for user login."""

    model_config = ConfigDict(extra="forbid")

    email: str = Field(..., min_length=5, max_length=320)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def _normalize_email(cls, value: str) -> str:
        return _validate_and_normalize_email(value)


class ChangePasswordRequest(BaseModel):
    """Payload for rotating the authenticated user's Argon2id passphrase."""

    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=12, max_length=128)


class MfaEnrollResponse(BaseModel):
    """TOTP enrollment payload containing base32 secret and otpauth:// URI."""

    secret: str
    provisioning_uri: str


class MfaVerifyRequest(BaseModel):
    """6-digit TOTP verification payload."""

    model_config = ConfigDict(extra="forbid")

    code: str = Field(..., min_length=6, max_length=8)


class UserPreferencesResponse(BaseModel):
    """Notification and privacy preferences for the authenticated user."""

    security_alerts: bool = True
    share_notifications: bool = True
    hide_email_in_audits: bool = False
    require_mfa_for_external_shares: bool = False


class UpdateUserPreferencesRequest(BaseModel):
    """Partial update payload for user notification and privacy preferences."""

    model_config = ConfigDict(extra="forbid")

    security_alerts: bool | None = None
    share_notifications: bool | None = None
    hide_email_in_audits: bool | None = None
    require_mfa_for_external_shares: bool | None = None


class AuthUserResponse(BaseModel):
    """Safe user profile returned to authenticated callers (never exposes password_hash)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    email: str
    role: str
    is_active: bool
    mfa_enabled: bool = False
    created_at: datetime


class AuthSessionResponse(BaseModel):
    """Safe session metadata (never exposes raw token or token hash)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    created_at: datetime
    last_seen_at: datetime
    expires_at: datetime


class RegisterResponse(BaseModel):
    """Response returned after successful account registration."""

    user: AuthUserResponse


class LoginResponse(BaseModel):
    """Response returned after login; session token stays in HttpOnly cookie, tab_token stays in tab sessionStorage."""

    user: AuthUserResponse
    session: AuthSessionResponse
    csrf_token: str
    tab_token: str


class MeResponse(BaseModel):
    """Response returned by GET /api/auth/me."""

    user: AuthUserResponse
    session: AuthSessionResponse


class CsrfTokenResponse(BaseModel):
    """Response returned by GET /api/auth/csrf."""

    csrf_token: str
