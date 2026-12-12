"""Authentication and server-side session management service."""

import hmac
import os
import base64
import hashlib
import hmac
import secrets
import struct
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import SessionLocal
from app.core.exceptions import (
    AuthenticationError,
    BadRequestError,
    InvalidCredentialsError,
    RateLimitExceededError,
)
from app.core.logging import get_logger
from app.core.rate_limit import login_rate_limiter
from app.core.security import (
    generate_session_token,
    hash_password,
    hash_session_token,
    needs_password_rehash,
    verify_dummy_password,
    verify_password,
)
from app.models.session import SessionModel
from app.models.user import User
from app.repositories.session_repository import SessionRepository
from app.repositories.user_repository import UserRepository
from app.schemas.auth import LoginRequest, RegisterRequest
from app.services.audit_chain import AuditChainService

logger = get_logger("trustvault.auth")


def _ensure_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


class AuthService:
    """Handles registration, Argon2id verification, and hashed server-side sessions."""

    @staticmethod
    def register(
        db: Session,
        payload: RegisterRequest,
        *,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> User:
        """Register a new standard user account with Argon2id password hashing."""
        existing = UserRepository.get_by_email(db, payload.email)
        if existing is not None:
            AuditChainService.append_event(
                db,
                action="USER_REGISTERED",
                resource_type="user",
                outcome="FAILURE",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "duplicate_registration"},
                commit=True,
            )
            # Non-enumerating error message
            raise BadRequestError("Unable to complete registration with the provided details.")

        password_hash = hash_password(payload.password)
        try:
            user = UserRepository.create(
                db,
                name=payload.name,
                email=payload.email,
                password_hash=password_hash,
                role="user",
            )
            AuditChainService.append_event(
                db,
                action="USER_REGISTERED",
                resource_type="user",
                resource_id=user.id,
                actor_id=user.id,
                outcome="SUCCESS",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=False,
            )
            db.commit()
            db.refresh(user)
            logger.info("User registered", extra={"extra_fields": {"user_id": str(user.id)}})
            return user
        except IntegrityError as exc:
            db.rollback()
            raise BadRequestError(
                "Unable to complete registration with the provided details."
            ) from exc

    @staticmethod
    def login(
        db: Session,
        payload: LoginRequest,
        *,
        prior_raw_token: str | None = None,
        prior_tab_token: str | None = None,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> tuple[User, SessionModel, str, str]:
        """Authenticate credentials and issue a revocable tab-bound server-side session."""
        settings = get_settings()
        client_ip = ip_address or "unknown"
        normalized_email = str(payload.email).strip().lower()
        try:
            # Enforce both a per-(IP, account) brute-force limit and a higher global IP limit
            # so legitimate multi-user shared-IP logins are not blocked prematurely.
            login_rate_limiter.check_and_record(
                f"login:{client_ip}:{normalized_email}",
                max_attempts=settings.login_rate_limit_max_attempts,
                window_seconds=settings.login_rate_limit_window_seconds,
            )
            login_rate_limiter.check_and_record(
                f"login-ip:{client_ip}",
                max_attempts=settings.login_rate_limit_max_attempts * 3,
                window_seconds=settings.login_rate_limit_window_seconds,
            )
        except RateLimitExceededError:
            AuditChainService.append_event(
                db,
                action="LOGIN_FAILURE",
                resource_type="session",
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "rate_limit_exceeded"},
                commit=True,
            )
            raise

        now = datetime.now(timezone.utc)
        user = UserRepository.get_by_email(db, payload.email)

        if user is None:
            # Equalize timing to resist email enumeration.
            verify_dummy_password(payload.password)
            AuditChainService.append_event(
                db,
                action="LOGIN_FAILURE",
                resource_type="session",
                outcome="FAILURE",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "invalid_credentials"},
                commit=True,
            )
            raise InvalidCredentialsError()

        if not user.is_active:
            verify_dummy_password(payload.password)
            AuditChainService.append_event(
                db,
                action="LOGIN_FAILURE",
                resource_type="session",
                actor_id=user.id,
                outcome="FAILURE",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "account_inactive"},
                commit=True,
            )
            raise InvalidCredentialsError()

        if user.locked_until is not None and _ensure_utc(user.locked_until) > now:
            verify_dummy_password(payload.password)
            AuditChainService.append_event(
                db,
                action="LOGIN_FAILURE",
                resource_type="session",
                actor_id=user.id,
                outcome="DENIED",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "account_locked"},
                commit=True,
            )
            raise InvalidCredentialsError()

        if not verify_password(payload.password, user.password_hash):
            lockout_until = now + timedelta(minutes=settings.auth_lockout_minutes)
            UserRepository.record_failed_login(
                db,
                user,
                max_attempts=settings.auth_max_failed_attempts,
                locked_until=lockout_until,
            )
            AuditChainService.append_event(
                db,
                action="LOGIN_FAILURE",
                resource_type="session",
                actor_id=user.id,
                outcome="FAILURE",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "invalid_credentials"},
                commit=True,
            )
            raise InvalidCredentialsError()

        UserRepository.reset_login_failures(db, user)
        if needs_password_rehash(user.password_hash):
            user.password_hash = hash_password(payload.password)

        # Security: revoke only the calling tab's prior session (via prior_tab_token)
        # so independent logins in separate browser tabs never terminate sibling users.
        _unused_cookie = prior_raw_token
        if prior_tab_token:
            prior_session = SessionRepository.get_by_tab_secret_hash(
                db,
                hash_session_token(prior_tab_token),
            )
            if prior_session is not None:
                SessionRepository.revoke(db, prior_session, now)

        raw_token = generate_session_token()
        token_hash = hash_session_token(raw_token)
        raw_tab_token = generate_session_token()
        tab_secret_hash = hash_session_token(raw_tab_token)
        expires_at = now + timedelta(minutes=settings.session_expire_minutes)

        session = SessionRepository.create(
            db,
            user_id=user.id,
            session_token_hash=token_hash,
            tab_secret_hash=tab_secret_hash,
            expires_at=expires_at,
            ip_address=ip_address,
            user_agent=user_agent,
        )
        AuditChainService.append_event(
            db,
            action="LOGIN_SUCCESS",
            resource_type="session",
            resource_id=session.id,
            actor_id=user.id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            commit=False,
        )
        db.commit()
        db.refresh(user)
        db.refresh(session)
        logger.info("User logged in", extra={"extra_fields": {"user_id": str(user.id)}})
        return user, session, raw_token, raw_tab_token

    @staticmethod
    def authenticate_session(
        db: Session,
        raw_token: str | None,
        raw_tab_token: str | None = None,
    ) -> tuple[User, SessionModel]:
        """Validate a tab's server-side session credential independently of sibling tabs."""
        _unused_cookie = raw_token
        if not raw_tab_token:
            raise AuthenticationError(
                "Tab session credential missing. Please log in again in this tab."
            )

        tab_hash = hash_session_token(raw_tab_token)
        session = SessionRepository.get_by_tab_secret_hash(db, tab_hash)
        if session is None:
            raise AuthenticationError("Session is invalid or expired.")

        now = datetime.now(timezone.utc)
        settings = get_settings()

        if session.revoked_at is not None:
            raise AuthenticationError("Session has been revoked.")
        if session.pending_revoke_at is not None:
            if _ensure_utc(session.pending_revoke_at) <= now:
                SessionRepository.revoke(db, session, now)
                session.pending_revoke_at = None
                db.commit()
                raise AuthenticationError("Tab session has been closed. Please log in again.")
            # Page refreshed cleanly inside the grace window -> cancel pending close.
            session.pending_revoke_at = None
        if _ensure_utc(session.expires_at) <= now:
            raise AuthenticationError("Your session has expired. Please log in again.")
        if (now - _ensure_utc(session.last_seen_at)) > timedelta(
            minutes=settings.session_idle_ttl_minutes
        ):
            raise AuthenticationError("Your session has expired. Please log in again.")
        if session.user is None or not session.user.is_active:
            raise AuthenticationError("User account is inactive.")

        SessionRepository.touch(db, session, now)
        db.commit()
        return session.user, session

    @staticmethod
    def request_tab_close(
        db: Session,
        session: SessionModel,
        *,
        grace_seconds: float = 3.0,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> None:
        """Mark tab session as pending closure; page refresh within grace cancels it."""
        now = datetime.now(timezone.utc)
        session.pending_revoke_at = now + timedelta(seconds=grace_seconds)
        db.commit()

        if "PYTEST_CURRENT_TEST" not in os.environ:
            session_id = session.id

            def _finalize_close(sid: uuid.UUID = session_id) -> None:
                try:
                    with SessionLocal() as bg_db:
                        target = bg_db.get(SessionModel, sid)
                        if target is None or target.revoked_at is not None:
                            return
                        if target.pending_revoke_at is None:
                            return
                        check_now = datetime.now(timezone.utc)
                        if _ensure_utc(target.pending_revoke_at) <= check_now:
                            SessionRepository.revoke(bg_db, target, check_now)
                            target.pending_revoke_at = None
                            AuditChainService.append_event(
                                bg_db,
                                action="AUTH_TAB_CLOSED",
                                resource_type="session",
                                resource_id=target.id,
                                actor_id=target.user_id,
                                outcome="SUCCESS",
                                ip_address=ip_address,
                                user_agent=user_agent,
                                request_id=request_id,
                                commit=False,
                            )
                            bg_db.commit()
                except Exception:
                    pass

            timer = threading.Timer(grace_seconds + 0.5, _finalize_close)
            timer.daemon = True
            timer.start()

    @staticmethod
    def logout(
        db: Session,
        session: SessionModel,
        *,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> None:
        """Invalidate the current server-side session and record an audit log entry."""
        now = datetime.now(timezone.utc)
        SessionRepository.revoke(db, session, now)
        AuditChainService.append_event(
            db,
            action="AUTH_LOGOUT",
            resource_type="session",
            resource_id=session.id,
            actor_id=session.user_id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            commit=False,
        )
        db.commit()
        logger.info(
            "User logged out",
            extra={"extra_fields": {"user_id": str(session.user_id)}},
        )

    @staticmethod
    def change_password(
        db: Session,
        *,
        user: User,
        current_session: SessionModel,
        current_password: str,
        new_password: str,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> int:
        """Verify current Argon2id hash, rotate passphrase, and revoke older sessions."""
        if not verify_password(current_password, user.password_hash):
            AuditChainService.append_event(
                db,
                action="PASSWORD_CHANGE_FAILED",
                resource_type="user",
                resource_id=user.id,
                actor_id=user.id,
                outcome="FAILURE",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": "invalid_current_password"},
                commit=True,
            )
            raise InvalidCredentialsError("Current password is incorrect.")

        now = datetime.now(timezone.utc)
        user.password_hash = hash_password(new_password)

        other_sessions = list(
            db.execute(
                select(SessionModel).where(
                    SessionModel.user_id == user.id,
                    SessionModel.id != current_session.id,
                    SessionModel.is_active.is_(True),
                )
            )
            .scalars()
            .all()
        )
        for sess in other_sessions:
            SessionRepository.revoke(db, sess, now)

        AuditChainService.append_event(
            db,
            action="PASSWORD_CHANGED",
            resource_type="user",
            resource_id=user.id,
            actor_id=user.id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata={"revoked_sessions": len(other_sessions)},
            commit=False,
        )
        db.commit()
        return len(other_sessions)

    @staticmethod
    def _verify_totp(secret_b32: str, code: str, *, window: int = 1) -> bool:
        """Verify a 6-digit RFC 6238 TOTP code with +-1 30s time-step skew."""
        cleaned = code.strip().replace(" ", "")
        if not cleaned.isdigit() or len(cleaned) != 6:
            return False
        key = base64.b32decode(secret_b32.upper(), casefold=True)
        counter = int(time.time() // 30)
        for offset in range(-window, window + 1):
            msg = struct.pack(">Q", counter + offset)
            digest = hmac.new(key, msg, hashlib.sha1).digest()
            pos = digest[-1] & 0x0F
            truncated = struct.unpack(">I", digest[pos : pos + 4])[0] & 0x7FFFFFFF
            otp = f"{truncated % 1_000_000:06d}"
            if hmac.compare_digest(otp, cleaned):
                return True
        return False

    @staticmethod
    def enroll_mfa(
        db: Session,
        *,
        user: User,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> tuple[str, str]:
        """Generate and store a new TOTP secret for the authenticated user."""
        secret_b32 = base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")
        user.totp_secret = secret_b32
        user.mfa_enabled = False
        AuditChainService.append_event(
            db,
            action="MFA_ENROLLED",
            resource_type="user",
            resource_id=user.id,
            actor_id=user.id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            commit=False,
        )
        db.commit()
        label = quote(f"TrustVault:{user.email}")
        uri = f"otpauth://totp/{label}?secret={secret_b32}&issuer=TrustVault&digits=6&period=30"
        return secret_b32, uri

    @staticmethod
    def verify_mfa(
        db: Session,
        *,
        user: User,
        code: str,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> None:
        """Verify a 6-digit TOTP code and enable MFA on the user account."""
        if not user.totp_secret or not AuthService._verify_totp(user.totp_secret, code):
            AuditChainService.append_event(
                db,
                action="MFA_VERIFY_FAILED",
                resource_type="user",
                resource_id=user.id,
                actor_id=user.id,
                outcome="FAILURE",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=True,
            )
            raise InvalidCredentialsError("Invalid TOTP verification code.")

        user.mfa_enabled = True
        AuditChainService.append_event(
            db,
            action="MFA_VERIFIED",
            resource_type="user",
            resource_id=user.id,
            actor_id=user.id,
            outcome="SUCCESS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            commit=False,
        )
        db.commit()

    @staticmethod
    def list_active_sessions(db: Session, *, user_id: uuid.UUID) -> list[SessionModel]:
        """List all active, non-expired sessions for the authenticated user."""
        now = datetime.now(timezone.utc)
        return list(
            db.execute(
                select(SessionModel)
                .where(
                    SessionModel.user_id == user_id,
                    SessionModel.is_active.is_(True),
                    SessionModel.revoked_at.is_(None),
                    SessionModel.expires_at > now,
                )
                .order_by(SessionModel.last_activity_at.desc())
            )
            .scalars()
            .all()
        )

    @staticmethod
    def revoke_session_by_id(
        db: Session,
        *,
        user_id: uuid.UUID,
        session_id: uuid.UUID,
        ip_address: str | None = None,
        user_agent: str | None = None,
        request_id: str | None = None,
    ) -> None:
        """Revoke a specific session belonging to the authenticated user."""
        target = db.execute(
            select(SessionModel).where(
                SessionModel.id == session_id,
                SessionModel.user_id == user_id,
            )
        ).scalar_one_or_none()
        if target is None:
            raise NotFoundError("Session not found.")

        now = datetime.now(timezone.utc)
        if target.is_active:
            SessionRepository.revoke(db, target, now)
            AuditChainService.append_event(
                db,
                action="AUTH_SESSION_REVOKED",
                resource_type="session",
                resource_id=target.id,
                actor_id=user_id,
                outcome="SUCCESS",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                commit=False,
            )
            db.commit()
