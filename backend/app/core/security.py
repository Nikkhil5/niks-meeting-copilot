"""LiveKit WebRTC AccessToken (HS256 JWT) generation and verification."""

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any, Dict, Optional

from app.core.config import get_settings

# One-time short-TTL pairing code store: code -> (session_id, expires_at)
_PAIRING_CODES: Dict[str, tuple[str, float]] = {}


def get_session_secret() -> str:
    return os.getenv("NIKS_SESSION_SECRET", "niks-local-dev-session-secret")


def is_auth_required() -> bool:
    return os.getenv("NIKS_AUTH_REQUIRED", "false").strip().lower() == "true"


def create_session_token(
    session_id: str,
    role: str = "host",
    ttl_seconds: Optional[int] = None,
) -> str:
    ttl = ttl_seconds or int(os.getenv("NIKS_SESSION_TOKEN_TTL_SECONDS", "3600"))
    return create_jwt(
        {"session_id": session_id, "role": role},
        secret=get_session_secret(),
        expires_in_seconds=ttl,
    )


def verify_session_token(token: str, expected_session_id: Optional[str] = None) -> Dict[str, Any]:
    claims = decode_jwt(token, secret=get_session_secret())
    if expected_session_id and claims.get("session_id") != expected_session_id:
        raise ValueError("Token session_id mismatch")
    return claims


def create_pairing_code(session_id: str, ttl_seconds: int = 120) -> str:
    now = time.time()
    # Prune expired codes in O(k)
    for k in [c for c, (_, exp) in _PAIRING_CODES.items() if exp <= now]:
        _PAIRING_CODES.pop(k, None)
    code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(6))
    _PAIRING_CODES[code] = (session_id, now + ttl_seconds)
    return code


def consume_pairing_code(code: str) -> Optional[str]:
    normalized = (code or "").strip().upper()
    entry = _PAIRING_CODES.pop(normalized, None)
    if entry is None:
        return None
    session_id, exp = entry
    if time.time() > exp:
        return None
    return session_id


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def create_jwt(payload: Dict[str, Any], secret: str, expires_in_seconds: int) -> str:
    """Create a standard HS256 JWT for LiveKit room access."""
    now = int(time.time())
    claims = {
        **payload,
        "iat": now,
        "nbf": now,
        "exp": now + expires_in_seconds,
    }
    header = {"alg": "HS256", "typ": "JWT"}
    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header_b64}.{payload_b64}.{_b64url_encode(sig)}"


def decode_jwt(token: str, secret: str) -> Dict[str, Any]:
    """Verify and decode an HS256 JWT."""
    parts = token.split(".")
    if len(parts) != 3:
        raise ValueError("Malformed JWT")
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    actual_sig = _b64url_decode(sig_b64)
    if not hmac.compare_digest(expected_sig, actual_sig):
        raise ValueError("Invalid JWT signature")

    claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    now = int(time.time())
    if "exp" in claims and now >= int(claims["exp"]):
        raise ValueError("JWT expired")
    return claims


def create_livekit_token(
    room_name: str,
    identity: str,
    name: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
    can_publish: bool = True,
    can_subscribe: bool = True,
    ttl_seconds: Optional[int] = None,
) -> str:
    """Generate a short-lived LiveKit AccessToken JWT using server-side credentials."""
    settings = get_settings()
    if not settings.LIVEKIT_API_KEY or not settings.LIVEKIT_API_SECRET:
        raise RuntimeError("LiveKit API credentials are not configured")

    ttl = ttl_seconds or settings.LIVEKIT_TOKEN_TTL_SECONDS
    claims: Dict[str, Any] = {
        "iss": settings.LIVEKIT_API_KEY,
        "sub": identity,
        "name": name or identity,
        "jti": identity,
        "video": {
            "roomJoin": True,
            "room": room_name,
            "canPublish": can_publish,
            "canSubscribe": can_subscribe,
            "canPublishData": True,
        },
    }
    if metadata is not None:
        claims["metadata"] = json.dumps(metadata)

    return create_jwt(claims, secret=settings.LIVEKIT_API_SECRET, expires_in_seconds=ttl)
