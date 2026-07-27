"""
services/email_service.py
-------------------------
Transactional email for the auth lifecycle (verification + password reset).

Delivery is best-effort and MUST NEVER break the request that triggers it:
- If SMTP is configured (settings.SMTP_HOST set) the message is sent over
  SMTP+STARTTLS in a worker thread (smtplib is blocking).
- If SMTP is NOT configured (dev) the message is logged instead and nothing is
  sent — the caller surfaces the link directly in development so the flow is
  testable without a mail server.

No third-party dependency — uses the stdlib `smtplib` / `email` packages.
"""
from __future__ import annotations

import asyncio
import logging
import smtplib
from email.message import EmailMessage

from app.core.config import settings

logger = logging.getLogger(__name__)


def _send_sync(to: str, subject: str, text: str, html: str) -> None:
    msg = EmailMessage()
    msg["From"] = settings.SMTP_FROM
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")

    with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as s:
        if settings.SMTP_STARTTLS:
            s.starttls()
        if settings.SMTP_USER:
            s.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
        s.send_message(msg)


async def send_email(to: str, subject: str, text: str, html: str) -> bool:
    """Send one email. Returns True if it was actually dispatched over SMTP,
    False if delivery is not configured (dev) or failed. Never raises."""
    if not settings.email_enabled:
        logger.info("[email:dev] to=%s subject=%s (SMTP not configured — not sent)", to, subject)
        return False
    try:
        await asyncio.to_thread(_send_sync, to, subject, text, html)
        logger.info("email sent to=%s subject=%s", to, subject)
        return True
    except Exception:
        logger.warning("email send failed to=%s subject=%s", to, subject, exc_info=True)
        return False


# ─────────────────────────────────────────────────────────────
# Templated messages
# ─────────────────────────────────────────────────────────────

def _shell(title: str, body_html: str, cta_url: str, cta_label: str) -> str:
    return f"""\
<div style="font-family:'Segoe UI',Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111">
  <div style="font-size:12px;font-weight:700;letter-spacing:1px;color:#E2562A">STRIKFIN</div>
  <h1 style="font-size:20px;margin:12px 0">{title}</h1>
  <div style="font-size:14px;line-height:1.6;color:#333">{body_html}</div>
  <p style="margin:24px 0">
    <a href="{cta_url}" style="display:inline-block;background:#0b1020;color:#fff;
       text-decoration:none;padding:12px 22px;border-radius:9px;font-weight:700;font-size:14px">{cta_label}</a>
  </p>
  <p style="font-size:12px;color:#888;word-break:break-all">Or paste this link into your browser:<br>{cta_url}</p>
  <p style="font-size:11px;color:#aaa;margin-top:24px">
    Strikfin is market intelligence, not investment advice. If you didn't request this, ignore this email.
  </p>
</div>"""


async def send_verification_email(to: str, link: str, ttl_hours: int) -> bool:
    subject = "Verify your Strikfin email"
    text = (
        f"Welcome to Strikfin.\n\nVerify your email by opening this link "
        f"(valid {ttl_hours}h):\n{link}\n\nIf you didn't sign up, ignore this email."
    )
    html = _shell(
        "Verify your email",
        f"Welcome to Strikfin. Confirm this is your email to activate your account. "
        f"This link is valid for {ttl_hours} hours.",
        link, "Verify email",
    )
    return await send_email(to, subject, text, html)


async def send_password_reset_email(to: str, link: str, ttl_minutes: int) -> bool:
    subject = "Reset your Strikfin password"
    text = (
        f"We received a request to reset your Strikfin password.\n\nReset it here "
        f"(valid {ttl_minutes} minutes):\n{link}\n\nIf you didn't request this, ignore this email."
    )
    html = _shell(
        "Reset your password",
        f"We received a request to reset your password. This link is valid for "
        f"{ttl_minutes} minutes. If you didn't request it, you can safely ignore this email.",
        link, "Reset password",
    )
    return await send_email(to, subject, text, html)
