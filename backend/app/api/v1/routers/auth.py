"""
api/v1/routers/auth.py
----------------------
Auth endpoints. All public except /me.
POST /api/v1/auth/register
POST /api/v1/auth/login
POST /api/v1/auth/refresh
POST /api/v1/auth/logout
GET  /api/v1/auth/me
"""
from fastapi import APIRouter, Depends, Request, status

from app.core.deps import DBSession, CurrentUserId
from app.core.rate_limit import (
    login_rate_limit,
    password_reset_rate_limit,
    verification_resend_rate_limit,
)
from app.core.exceptions import to_http_exception, AppError
from app.domain.schemas import (
    ForgotPasswordRequest,
    LoginRequest,
    LogoutRequest,
    MessageResponse,
    ProfileUpdate,
    RefreshRequest,
    RegisterRequest,
    ResendVerificationRequest,
    ResetPasswordRequest,
    TokenResponse,
    UserOut,
    VerifyEmailRequest,
)
from app.services.auth_service import AuthService

router = APIRouter(prefix="/auth", tags=["auth"])


# ── Register ──────────────────────────────────────────────────
@router.post(
    "/register",
    response_model=UserOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(login_rate_limit)],
)
async def register(
    body: RegisterRequest,
    request: Request,
    db: DBSession,
):
    try:
        svc = AuthService(db)
        return await svc.register(
            body=body,
            ip=request.client.host if request.client else None,
        )
    except AppError as e:
        raise to_http_exception(e)


# ── Login ─────────────────────────────────────────────────────
@router.post(
    "/login",
    response_model=TokenResponse,
    dependencies=[Depends(login_rate_limit)],
)
async def login(
    body: LoginRequest,
    request: Request,
    db: DBSession,
):
    try:
        svc = AuthService(db)
        return await svc.login(
            email=body.email,
            password=body.password,
            ip=request.client.host if request.client else None,
            device_info=request.headers.get("user-agent", "")[:300],
        )
    except AppError as e:
        raise to_http_exception(e)


# ── Refresh ───────────────────────────────────────────────────
@router.post("/refresh", response_model=TokenResponse)
async def refresh(
    body: RefreshRequest,
    db: DBSession,
):
    try:
        svc = AuthService(db)
        return await svc.refresh(body.refresh_token)
    except AppError as e:
        raise to_http_exception(e)


# ── Logout ────────────────────────────────────────────────────
@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    body: LogoutRequest,
    request: Request,
    db: DBSession,
    current_user_id: CurrentUserId,
):
    try:
        svc = AuthService(db)
        await svc.logout(
            raw_refresh_token=body.refresh_token,
            user_id=current_user_id,
            ip=request.client.host if request.client else None,
        )
    except AppError as e:
        raise to_http_exception(e)


# ── Verify email ──────────────────────────────────────────────
@router.post("/verify-email", response_model=UserOut)
async def verify_email(body: VerifyEmailRequest, db: DBSession):
    """Confirm an email address from the token in the verification link."""
    try:
        return await AuthService(db).verify_email(body.token)
    except AppError as e:
        raise to_http_exception(e)


@router.post(
    "/verify-email/resend",
    response_model=MessageResponse,
    dependencies=[Depends(verification_resend_rate_limit)],
)
async def resend_verification(body: ResendVerificationRequest, db: DBSession):
    """Re-send the verification email. Always returns success without revealing
    whether the account exists or is already verified."""
    try:
        dev_link = await AuthService(db).resend_verification(body.email)
        return MessageResponse(
            message="If that account needs verification, a link has been sent.",
            dev_link=dev_link,
        )
    except AppError as e:
        raise to_http_exception(e)


# ── Password reset ────────────────────────────────────────────
@router.post(
    "/forgot-password",
    response_model=MessageResponse,
    dependencies=[Depends(password_reset_rate_limit)],
)
async def forgot_password(body: ForgotPasswordRequest, request: Request, db: DBSession):
    """Start a password reset. Always returns success (no account enumeration);
    only sends a reset link when the account exists."""
    try:
        dev_link = await AuthService(db).request_password_reset(
            body.email, ip=request.client.host if request.client else None
        )
        return MessageResponse(
            message="If that account exists, a password reset link has been sent.",
            dev_link=dev_link,
        )
    except AppError as e:
        raise to_http_exception(e)


@router.post(
    "/reset-password",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(password_reset_rate_limit)],
)
async def reset_password(body: ResetPasswordRequest, request: Request, db: DBSession):
    """Complete a password reset with the token from the reset link. Revokes all
    existing sessions on success."""
    try:
        await AuthService(db).reset_password(
            body.token, body.new_password,
            ip=request.client.host if request.client else None,
        )
    except AppError as e:
        raise to_http_exception(e)


# ── Me ────────────────────────────────────────────────────────
@router.get("/me", response_model=UserOut)
async def me(
    db: DBSession,
    current_user_id: CurrentUserId,
):
    try:
        svc = AuthService(db)
        return await svc.get_me(current_user_id)
    except AppError as e:
        raise to_http_exception(e)


# ── Update profile ────────────────────────────────────────────
@router.patch("/me", response_model=UserOut)
async def update_me(
    body: ProfileUpdate,
    db: DBSession,
    current_user_id: CurrentUserId,
):
    try:
        svc = AuthService(db)
        return await svc.update_profile(current_user_id, body)
    except AppError as e:
        raise to_http_exception(e)