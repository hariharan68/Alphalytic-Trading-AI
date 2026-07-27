"""
services/auth_service.py
------------------------
All authentication business logic lives here.
Router calls service. Service calls DB. Never the other way.
"""
import json
import logging
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AuthenticationError, ConflictError
from app.core.security import (
    create_access_token,
    create_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.core.config import settings
from app.db.models import AuditLog, EmailToken, RefreshToken, User
from app.domain.schemas import ProfileUpdate, RegisterRequest, TokenResponse, UserOut
from app.services import email_service
from app.tenancy.org_service import provision_personal_org, resolve_active_org

logger = logging.getLogger(__name__)

_VERIFY = "verify_email"
_RESET = "reset_password"


class AuthService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ── Email-token helpers ───────────────────────────────────
    async def _issue_email_token(self, user_id: int, purpose: str, ttl: timedelta) -> str:
        """Create a single-use hashed email token, invalidating any prior
        unconsumed token of the same purpose for this user. Returns the RAW token
        (only ever exposed via the emailed link). Caller commits."""
        # Invalidate outstanding tokens of this purpose so only the newest link works.
        rows = (
            await self.db.execute(
                select(EmailToken).where(
                    EmailToken.user_id == user_id,
                    EmailToken.purpose == purpose,
                    EmailToken.consumed_at.is_(None),
                )
            )
        ).scalars().all()
        now = datetime.now(timezone.utc)
        for r in rows:
            r.consumed_at = now

        raw = secrets.token_urlsafe(32)
        self.db.add(EmailToken(
            user_id=user_id,
            purpose=purpose,
            token_hash=hash_token(raw),
            expires_at=now + ttl,
        ))
        return raw

    def _link(self, purpose: str, raw: str) -> str:
        base = settings.APP_BASE_URL.rstrip("/")
        path = "verify-email" if purpose == _VERIFY else "reset-password"
        return f"{base}/{path}?token={raw}"

    def _dev_link(self, link: str) -> str | None:
        """Surface the link in the API response ONLY in development without SMTP,
        so the flow is testable. Always None in production or when email is sent."""
        if settings.APP_ENV == "development" and not settings.email_enabled:
            return link
        return None

    async def _consume_email_token(self, raw_token: str, purpose: str) -> EmailToken:
        """Validate + return a live token row (unconsumed, unexpired). Raises
        AuthenticationError otherwise. Does NOT mark consumed — caller does after
        the action succeeds."""
        token_hash = hash_token((raw_token or "").strip())
        now = datetime.now(timezone.utc)
        row = (
            await self.db.execute(
                select(EmailToken).where(
                    EmailToken.token_hash == token_hash,
                    EmailToken.purpose == purpose,
                    EmailToken.consumed_at.is_(None),
                    EmailToken.expires_at > now,
                )
            )
        ).scalar_one_or_none()
        if row is None:
            raise AuthenticationError("This link is invalid or has expired")
        return row

    # ── Register ──────────────────────────────────────────────
    async def register(
        self,
        body: RegisterRequest,
        ip: str | None = None,
    ) -> UserOut:
        """
        Creates a new user account.
        Raises ConflictError if email already exists.
        """
        # Check duplicate email
        result = await self.db.execute(
            select(User).where(User.email == body.email)
        )
        if result.scalar_one_or_none():
            raise ConflictError("Email already registered")

        # Create user
        user = User(
            email=body.email,
            password_hash=hash_password(body.password),
            display_name=body.display_name,
        )
        self.db.add(user)
        await self.db.flush()  # get user_id before audit log

        # Give every new user a personal organization (they're its owner).
        await provision_personal_org(self.db, user)

        # Issue an email-verification token (new sign-ups start unverified).
        raw_verify = await self._issue_email_token(
            user.user_id, _VERIFY, timedelta(hours=settings.EMAIL_VERIFY_TTL_HOURS)
        )

        # Audit
        self.db.add(AuditLog(
            user_id=user.user_id,
            action="REGISTER",
            ip=ip,
            detail=json.dumps({"email": body.email}),
        ))

        await self.db.commit()
        await self.db.refresh(user)

        # Best-effort verification email (logged in dev; never blocks signup).
        await email_service.send_verification_email(
            user.email, self._link(_VERIFY, raw_verify), settings.EMAIL_VERIFY_TTL_HOURS
        )
        return UserOut.model_validate(user)

    # ── Login ─────────────────────────────────────────────────
    async def login(
        self,
        email: str,
        password: str,
        ip: str | None = None,
        device_info: str | None = None,
    ) -> dict:
        """
        Validates credentials.
        Returns access token + refresh token on success.
        Raises AuthenticationError on bad credentials.
        """
        # Find user
        result = await self.db.execute(
            select(User).where(User.email == email)
        )
        user = result.scalar_one_or_none()

        # Same error for wrong email or wrong password
        # — prevents email enumeration attacks
        if not user or not verify_password(password, user.password_hash):
            raise AuthenticationError("Invalid email or password")

        if not user.is_active:
            raise AuthenticationError("Account is disabled")

        # Optional gate: block unverified users when verification is enforced.
        if settings.EMAIL_VERIFICATION_REQUIRED and not user.email_verified:
            raise AuthenticationError("Please verify your email before logging in")

        # Resolve the active org (lazily provision one for pre-M5 users), then
        # mint the token with org + role claims.
        active = await resolve_active_org(self.db, user.user_id)
        if active is None:
            await provision_personal_org(self.db, user)
            active = await resolve_active_org(self.db, user.user_id)

        access_token = create_access_token(
            user.user_id,
            org_id=active.org_id if active else None,
            role=active.role if active else None,
        )
        raw_refresh, expires_at = create_refresh_token()

        # Store hashed refresh token
        self.db.add(RefreshToken(
            user_id=user.user_id,
            token_hash=hash_token(raw_refresh),
            expires_at=expires_at,
            device_info=device_info,
        ))

        # Update last login
        user.last_login_at = datetime.now(timezone.utc)

        # Audit
        self.db.add(AuditLog(
            user_id=user.user_id,
            action="LOGIN",
            ip=ip,
        ))

        await self.db.commit()

        return {
            "access_token":  access_token,
            "refresh_token": raw_refresh,
            "token_type":    "bearer",
            "expires_in":    settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        }

    # ── Refresh ───────────────────────────────────────────────
    async def refresh(self, raw_refresh_token: str) -> dict:
        """
        Validates refresh token, revokes it, issues a new pair.
        Raises AuthenticationError if token is invalid/expired/revoked.
        """
        token_hash = hash_token(raw_refresh_token)
        now = datetime.now(timezone.utc)

        result = await self.db.execute(
            select(RefreshToken).where(
                RefreshToken.token_hash == token_hash,
                RefreshToken.revoked_at == None,   # noqa: E711
                RefreshToken.expires_at > now,
            )
        )
        stored = result.scalar_one_or_none()

        if not stored:
            raise AuthenticationError("Refresh token invalid or expired")

        # Revoke old token
        stored.revoked_at = now

        # Issue new pair (carry the active org + role claims forward).
        active = await resolve_active_org(self.db, stored.user_id)
        new_access = create_access_token(
            stored.user_id,
            org_id=active.org_id if active else None,
            role=active.role if active else None,
        )
        raw_new_refresh, expires_at = create_refresh_token()

        self.db.add(RefreshToken(
            user_id=stored.user_id,
            token_hash=hash_token(raw_new_refresh),
            expires_at=expires_at,
        ))

        await self.db.commit()

        return {
            "access_token":  new_access,
            "refresh_token": raw_new_refresh,
            "token_type":    "bearer",
            "expires_in":    settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        }

    # ── Logout ────────────────────────────────────────────────
    async def logout(
        self,
        raw_refresh_token: str,
        user_id: int,
        ip: str | None = None,
    ) -> None:
        """
        Revokes the refresh token.
        Silent success even if token not found (idempotent).
        """
        token_hash = hash_token(raw_refresh_token)

        result = await self.db.execute(
            select(RefreshToken).where(
                RefreshToken.token_hash == token_hash,
                RefreshToken.revoked_at == None,   # noqa: E711
            )
        )
        stored = result.scalar_one_or_none()

        if stored:
            stored.revoked_at = datetime.now(timezone.utc)

        # Audit
        self.db.add(AuditLog(
            user_id=user_id,
            action="LOGOUT",
            ip=ip,
        ))

        await self.db.commit()

    # ── Me ────────────────────────────────────────────────────
    async def get_me(self, user_id: int) -> UserOut:
        """Returns current user profile."""
        result = await self.db.execute(
            select(User).where(User.user_id == user_id)
        )
        user = result.scalar_one_or_none()
        if not user:
            from app.core.exceptions import NotFoundError
            raise NotFoundError("User")
        return UserOut.model_validate(user)

    # ── Update profile ────────────────────────────────────────
    async def update_profile(self, user_id: int, body: ProfileUpdate) -> UserOut:
        """Partial profile update (display_name / phone / state). Only fields
        explicitly provided in the request body are applied."""
        result = await self.db.execute(
            select(User).where(User.user_id == user_id)
        )
        user = result.scalar_one_or_none()
        if not user:
            from app.core.exceptions import NotFoundError
            raise NotFoundError("User")

        changes = body.model_dump(exclude_unset=True)
        for field, value in changes.items():
            setattr(user, field, value)

        if changes:
            await self.db.commit()
            await self.db.refresh(user)
        return UserOut.model_validate(user)

    # ── Email verification ────────────────────────────────────
    async def verify_email(self, raw_token: str) -> UserOut:
        """Confirm an email from its verification token. Idempotent-ish: a used
        or expired token raises; a valid one flips email_verified and consumes
        the token."""
        row = await self._consume_email_token(raw_token, _VERIFY)
        user = await self.db.get(User, row.user_id)
        if user is None:
            raise AuthenticationError("This link is invalid or has expired")

        user.email_verified = True
        row.consumed_at = datetime.now(timezone.utc)
        self.db.add(AuditLog(user_id=user.user_id, action="EMAIL_VERIFIED"))
        await self.db.commit()
        await self.db.refresh(user)
        return UserOut.model_validate(user)

    async def resend_verification(self, email: str) -> str | None:
        """Re-issue a verification email. Always 'succeeds' from the caller's
        view (no account enumeration); only actually sends when the account
        exists and is still unverified. Returns a dev link when applicable."""
        user = (
            await self.db.execute(select(User).where(User.email == email))
        ).scalar_one_or_none()
        if user is None or user.email_verified or not user.is_active:
            return None

        raw = await self._issue_email_token(
            user.user_id, _VERIFY, timedelta(hours=settings.EMAIL_VERIFY_TTL_HOURS)
        )
        await self.db.commit()
        link = self._link(_VERIFY, raw)
        await email_service.send_verification_email(
            user.email, link, settings.EMAIL_VERIFY_TTL_HOURS
        )
        return self._dev_link(link)

    # ── Password reset ────────────────────────────────────────
    async def request_password_reset(self, email: str, ip: str | None = None) -> str | None:
        """Start a password reset. Always returns without revealing whether the
        email exists; only sends when the account exists. Returns a dev link when
        applicable."""
        user = (
            await self.db.execute(select(User).where(User.email == email))
        ).scalar_one_or_none()
        if user is None or not user.is_active:
            return None

        raw = await self._issue_email_token(
            user.user_id, _RESET, timedelta(minutes=settings.PASSWORD_RESET_TTL_MINUTES)
        )
        self.db.add(AuditLog(user_id=user.user_id, action="PASSWORD_RESET_REQUESTED", ip=ip))
        await self.db.commit()
        link = self._link(_RESET, raw)
        await email_service.send_password_reset_email(
            user.email, link, settings.PASSWORD_RESET_TTL_MINUTES
        )
        return self._dev_link(link)

    async def reset_password(self, raw_token: str, new_password: str, ip: str | None = None) -> None:
        """Complete a password reset: set the new hash, consume the token, and
        revoke ALL of the user's refresh tokens so every existing session is
        forced to re-authenticate."""
        row = await self._consume_email_token(raw_token, _RESET)
        user = await self.db.get(User, row.user_id)
        if user is None:
            raise AuthenticationError("This link is invalid or has expired")

        user.password_hash = hash_password(new_password)
        row.consumed_at = datetime.now(timezone.utc)

        # Invalidate every active session — a reset should log out all devices.
        now = datetime.now(timezone.utc)
        sessions = (
            await self.db.execute(
                select(RefreshToken).where(
                    RefreshToken.user_id == user.user_id,
                    RefreshToken.revoked_at.is_(None),
                )
            )
        ).scalars().all()
        for s in sessions:
            s.revoked_at = now

        self.db.add(AuditLog(user_id=user.user_id, action="PASSWORD_RESET", ip=ip))
        await self.db.commit()