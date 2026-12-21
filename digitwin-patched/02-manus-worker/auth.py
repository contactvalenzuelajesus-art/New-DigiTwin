from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from typing import Any
from uuid import UUID, uuid4

from config import settings

try:
    import jwt as _pyjwt  # type: ignore[import-not-found]
    from jwt import PyJWKClient  # type: ignore[import-not-found]
    from jwt.exceptions import PyJWTError as _PyJWTError  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - optional for OIDC/RS256
    _pyjwt = None
    PyJWKClient = None  # type: ignore[assignment]
    _PyJWTError = Exception  # type: ignore[assignment,misc]

_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1
_MIN_SECRET_LEN = 32
_MAX_SCRYPT_N = 2**17
_MAX_SCRYPT_R = 16
_MAX_SCRYPT_P = 4
_jwks_client: Any = None
_DUMMY_PASSWORD_HASH: str | None = None


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def hash_password(password: str) -> str:
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters.")
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=32,
    )
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${_b64url_encode(salt)}${_b64url_encode(dk)}"


def dummy_verify_password(password: str) -> None:
    """Run an equivalent scrypt verification to avoid login timing enumeration."""
    global _DUMMY_PASSWORD_HASH
    if _DUMMY_PASSWORD_HASH is None:
        _DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(18))
    verify_password(password, _DUMMY_PASSWORD_HASH)


def verify_password(password: str, stored_hash: str | None) -> bool:
    if not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 6:
        return False
    _, n_s, r_s, p_s, salt_b64, expected_b64 = parts
    try:
        n_val, r_val, p_val = int(n_s), int(r_s), int(p_s)
        if not (1024 <= n_val <= _MAX_SCRYPT_N and 1 <= r_val <= _MAX_SCRYPT_R and 1 <= p_val <= _MAX_SCRYPT_P):
            return False
        salt = _b64url_decode(salt_b64)
        expected = _b64url_decode(expected_b64)
        dk = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=n_val,
            r=r_val,
            p=p_val,
            dklen=len(expected),
        )
    except Exception:
        return False
    return hmac.compare_digest(dk, expected)


def hash_refresh_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def generate_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def _require_jwt_secret() -> bytes:
    secret = settings.jwt_secret
    if not secret:
        raise RuntimeError("JWT_SECRET is not configured")
    if len(secret) < _MIN_SECRET_LEN:
        raise RuntimeError(f"JWT_SECRET must be at least {_MIN_SECRET_LEN} characters")
    return secret.encode("utf-8")


def create_access_token(
    user_id: UUID | str,
    email: str,
    *,
    ttl_seconds: int | None = None,
    now_ts: int | None = None,
) -> tuple[str, int]:
    secret = _require_jwt_secret()
    iat = int(time.time()) if now_ts is None else int(now_ts)
    ttl = settings.jwt_access_ttl_seconds if ttl_seconds is None else int(ttl_seconds)
    exp = iat + ttl

    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": str(user_id),
        "email": email,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": iat,
        "exp": exp,
        "jti": str(uuid4()),
        "typ": "access",
    }
    signing_input = (
        f"{_b64url_encode(json.dumps(header, separators=(',', ':')).encode('utf-8'))}."
        f"{_b64url_encode(json.dumps(payload, separators=(',', ':')).encode('utf-8'))}"
    )
    sig = hmac.new(secret, signing_input.encode("ascii"), hashlib.sha256).digest()
    return f"{signing_input}.{_b64url_encode(sig)}", ttl


def _verify_hs256_token(token: str, *, now_ts: int | None = None) -> dict[str, Any]:
    secret = _require_jwt_secret()
    parts = token.split(".")
    if len(parts) != 3:
        raise ValueError("malformed JWT")
    header_b64, payload_b64, sig_b64 = parts
    try:
        header = json.loads(_b64url_decode(header_b64))
        payload = json.loads(_b64url_decode(payload_b64))
        provided_sig = _b64url_decode(sig_b64)
    except Exception as exc:
        raise ValueError("invalid JWT encoding") from exc

    if not isinstance(header, dict) or not isinstance(payload, dict):
        raise ValueError("invalid JWT object")
    if header.get("alg") != "HS256":
        raise ValueError("unsupported JWT algorithm")

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(secret, signing_input, hashlib.sha256).digest()
    if not hmac.compare_digest(provided_sig, expected_sig):
        raise ValueError("invalid JWT signature")

    now = int(time.time()) if now_ts is None else int(now_ts)
    exp = payload.get("exp")
    if not _is_number(exp) or exp <= now:
        raise ValueError("JWT expired")
    nbf = payload.get("nbf")
    if _is_number(nbf) and nbf > now:
        raise ValueError("JWT not yet valid")
    if payload.get("iss") != settings.jwt_issuer:
        raise ValueError("invalid JWT issuer")
    aud = payload.get("aud")
    if isinstance(aud, list):
        if settings.jwt_audience not in aud:
            raise ValueError("invalid JWT audience")
    elif aud != settings.jwt_audience:
        raise ValueError("invalid JWT audience")
    if payload.get("typ") != "access":
        raise ValueError("invalid token type")
    if not payload.get("sub"):
        raise ValueError("JWT missing sub claim")
    return payload


def _verify_oidc_token(token: str) -> dict[str, Any]:
    global _jwks_client
    if _pyjwt is None or PyJWKClient is None:
        raise RuntimeError("PyJWT[crypto] is required for OIDC_JWKS_URL verification")
    if not settings.oidc_issuer or not settings.oidc_audience:
        raise RuntimeError("OIDC_ISSUER and OIDC_AUDIENCE must both be set when OIDC_JWKS_URL is configured")
    if _jwks_client is None:
        _jwks_client = PyJWKClient(settings.oidc_jwks_url)
    try:
        signing_key = _jwks_client.get_signing_key_from_jwt(token)
        claims = _pyjwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256", "ES256"],
            audience=settings.oidc_audience,
            issuer=settings.oidc_issuer,
            options={"require": ["exp", "sub", "iss", "aud"]},
        )
    except _PyJWTError as exc:
        raise ValueError(f"invalid OIDC token: {exc}") from exc
    return dict(claims)


def verify_access_token_with_kind(token: str, *, now_ts: int | None = None) -> tuple[str, dict[str, Any]]:
    """Return ('local' | 'oidc', claims) so callers never guess token origin from sub format."""
    if settings.oidc_jwks_url:
        try:
            header = json.loads(_b64url_decode(token.split(".", 1)[0]))
        except Exception as exc:
            raise ValueError("malformed JWT") from exc
        if isinstance(header, dict) and header.get("alg") in ("RS256", "ES256"):
            return "oidc", _verify_oidc_token(token)
    return "local", _verify_hs256_token(token, now_ts=now_ts)


def verify_access_token(token: str, *, now_ts: int | None = None) -> dict[str, Any]:
    _kind, claims = verify_access_token_with_kind(token, now_ts=now_ts)
    return claims
