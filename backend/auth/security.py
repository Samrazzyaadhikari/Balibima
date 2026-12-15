import base64
import binascii
import hashlib
import hmac
import os
import re
import secrets
import time
from pathlib import Path

from fastapi import Depends, Header, HTTPException

from ..database import get_connection

_KEY_FILE = Path(__file__).resolve().parent / ".secret_key"
TOKEN_TTL = 60 * 60 * 24 * 7  # 7 days


def _secret() -> bytes:
    env = os.environ.get("BALIBIMA_SECRET")
    if env:
        if len(env.encode()) < 32:
            raise RuntimeError("BALIBIMA_SECRET must contain at least 32 bytes")
        return env.encode()
    if os.environ.get("BALIBIMA_ENV", "development").lower() in {"prod", "production"}:
        raise RuntimeError("BALIBIMA_SECRET is required in production")
    if not _KEY_FILE.exists():
        _KEY_FILE.write_text(secrets.token_hex(32))
    secret = _KEY_FILE.read_text().strip().encode()
    if len(secret) < 32:
        raise RuntimeError("The local Balibima signing key is invalid; remove it and restart")
    return secret


def normalize_phone(phone: str) -> str:
    """Keep digits only; drop a leading Nepal country code (977)."""
    digits = re.sub(r"\D", "", phone)
    if digits.startswith("977") and len(digits) > 10:
        digits = digits[3:]
    return digits


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored:
        return False
    try:
        _, salt_hex, dk_hex = stored.split("$")
        dk = hashlib.scrypt(
            password.encode(), salt=bytes.fromhex(salt_hex),
            n=2**14, r=8, p=1,
        )
        return hmac.compare_digest(dk.hex(), dk_hex)
    except Exception:
        return False


def create_token(farmer_id: int) -> str:
    expires_at = int(time.time()) + TOKEN_TTL
    token_id = secrets.token_urlsafe(24)
    payload = f"{farmer_id}.{expires_at}.{token_id}"
    sig = hmac.new(_secret(), payload.encode(), hashlib.sha256).hexdigest()
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO auth_sessions(token_id, farmer_id, expires_at) VALUES (?, ?, ?)",
            (token_id, farmer_id, expires_at),
        )
    return base64.urlsafe_b64encode(f"{payload}.{sig}".encode()).decode()


def _token_identity(token: str) -> tuple[int, str]:
    try:
        if not token or len(token) > 1024:
            raise ValueError("Invalid token")
        token_bytes = token.encode()
        token_bytes += b"=" * (-len(token_bytes) % 4)
        decoded = base64.b64decode(
            token_bytes,
            altchars=b"-_",
            validate=True,
        ).decode()
        user_id, expires_at, token_id, signature = decoded.split(".")
        payload = f"{user_id}.{expires_at}.{token_id}"
        expected = hmac.new(
            _secret(),
            payload.encode(),
            hashlib.sha256,
        ).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise ValueError("Invalid token signature")
        if int(expires_at) <= int(time.time()):
            raise ValueError("Token has expired")
        return int(user_id), token_id
    except (ValueError, UnicodeDecodeError, binascii.Error):
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )


def get_current_user(authorization: str | None = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user_id, token_id = _token_identity(authorization[7:].strip())
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT f.id, f.full_name, f.phone, f.email, f.address, f.role,
                   f.is_active, f.verification_status
            FROM farmers f JOIN auth_sessions s ON s.farmer_id = f.id
            WHERE f.id = ? AND s.token_id = ? AND s.revoked_at IS NULL
                  AND s.expires_at > ?
            """,
            (user_id, token_id, int(time.time())),
        ).fetchone()
    if row is None or not row["is_active"]:
        raise HTTPException(
            status_code=401,
            detail="Account is unavailable",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user = dict(row)
    user["_session_id"] = token_id
    return user


def require_admin(user: dict = Depends(get_current_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(
            status_code=403,
            detail="Administrator access required",
        )
    return user


def require_insurance_staff(user: dict = Depends(get_current_user)) -> dict:
    if user["role"] not in {"admin", "insurance_officer"}:
        raise HTTPException(
            status_code=403,
            detail="Insurance officer access required",
        )
    return user


def require_inspector(user: dict = Depends(get_current_user)) -> dict:
    if user["role"] not in {"admin", "inspector"}:
        raise HTTPException(status_code=403, detail="Inspector access required")
    return user
