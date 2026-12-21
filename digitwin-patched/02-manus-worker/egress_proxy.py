from __future__ import annotations

import asyncio
import hmac
import ipaddress
import json
import logging
import socket
import ssl
from typing import Any, Literal
from urllib.parse import urljoin, urlparse

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from config import settings

logging.basicConfig(level=settings.log_level)
log = logging.getLogger("digitwin.egress")

MAX_REDIRECTS = 3
MAX_BODY_BYTES = 1_000_000
_NAT64_NET = ipaddress.ip_network("64:ff9b::/96")
_NAT64_LOCAL_NET = ipaddress.ip_network("64:ff9b:1::/48")
_FORBIDDEN_HEADER_NAMES = frozenset(
    {"host", "content-length", "transfer-encoding", "connection", "accept-encoding"}
)
_CROSS_ORIGIN_SENSITIVE_HEADERS = frozenset(
    {"authorization", "proxy-authorization", "cookie", "x-digitwin-signature"}
)


class UpstreamFetchError(RuntimeError):
    """Raised when the remote server returns malformed data or fails at the transport layer."""


def _is_disallowed_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return not ip.ipv4_mapped.is_global
        if ip.sixtofour is not None or ip.teredo is not None:
            return True
        if ip in _NAT64_NET or ip in _NAT64_LOCAL_NET:
            return True
    return not ip.is_global


def resolve_and_validate_url(
    url: str,
    *,
    allow_private: bool | None = None,
) -> tuple[str, str, int, str, list[str]]:
    """Parse, validate, and resolve URL ONCE to prevent TOCTOU DNS rebinding."""
    if not isinstance(url, str):
        raise ValueError("URL must be a string")
    cleaned = url.strip()
    if any(ch in cleaned for ch in ("\r", "\n", "\x00")):
        raise ValueError("URL contains control characters")

    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("URL scheme must be http or https")
    if not parsed.hostname:
        raise ValueError("URL must include a hostname")
    if parsed.username or parsed.password:
        raise ValueError("URLs with embedded credentials are not allowed")

    hostname = parsed.hostname
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    bypass_private = settings.allow_private_urls if allow_private is None else allow_private

    try:
        literal = ipaddress.ip_address(hostname)
        addresses = [literal]
    except ValueError:
        try:
            infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise ValueError(f"could not resolve hostname: {hostname}") from exc
        addresses = [ipaddress.ip_address(info[4][0]) for info in infos]
        if not addresses:
            raise ValueError(f"hostname did not resolve to any address: {hostname}")

    validated_ips: list[str] = []
    for addr in addresses:
        if not bypass_private and _is_disallowed_ip(addr):
            raise ValueError(f"URL resolves to a disallowed IP address: {addr}")
        ip_str = str(addr)
        if ip_str not in validated_ips:
            validated_ips.append(ip_str)

    return cleaned, parsed.scheme, port, hostname, validated_ips


def _origin_tuple(url: str) -> tuple[str, str, int]:
    parsed = urlparse(url)
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").lower()
    port = parsed.port or (443 if scheme == "https" else 80)
    return scheme, host, port


def _format_host_header(hostname: str, scheme: str, port: int) -> str:
    host = f"[{hostname}]" if ":" in hostname else hostname
    default_port = 443 if scheme == "https" else 80
    return host if port == default_port else f"{host}:{port}"


def _sanitize_headers(headers: dict[str, str] | None) -> dict[str, str]:
    clean: dict[str, str] = {}
    seen_lower: dict[str, str] = {}
    if not headers:
        return clean
    for key, value in headers.items():
        k = str(key).strip()
        v = str(value).strip()
        kl = k.lower()
        if not k or kl in _FORBIDDEN_HEADER_NAMES:
            continue
        if any(ch in k or ch in v for ch in ("\r", "\n", "\x00")):
            raise ValueError("header contains invalid control characters")
        if kl in seen_lower:
            del clean[seen_lower[kl]]
        seen_lower[kl] = k
        clean[k] = v
    return clean


async def _read_chunked(reader: asyncio.StreamReader, max_bytes: int) -> bytes:
    """Read chunked transfer encoding incrementally without allocating unbounded memory."""
    chunks: list[bytes] = []
    total = 0
    while True:
        size_line = await reader.readline()
        if not size_line:
            break
        size_token = size_line.split(b";", 1)[0].strip()
        if not size_token:
            continue
        try:
            chunk_size = int(size_token, 16)
        except ValueError as exc:
            raise UpstreamFetchError(f"invalid chunk size: {size_token!r}") from exc
        if chunk_size < 0:
            raise UpstreamFetchError("negative chunk size")
        if chunk_size == 0:
            break

        remaining = chunk_size
        while remaining > 0:
            to_read = min(65536, remaining)
            piece = await reader.read(to_read)
            if not piece:
                raise UpstreamFetchError("unexpected EOF in chunked body")
            remaining -= len(piece)
            if total < max_bytes:
                keep = min(len(piece), max_bytes - total)
                chunks.append(piece[:keep])
                total += keep
        await reader.readline()  # trailing CRLF
        if total >= max_bytes:
            break
    return b"".join(chunks)


async def _read_bounded(reader: asyncio.StreamReader, max_bytes: int) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while total < max_bytes:
        chunk = await reader.read(min(65536, max_bytes - total))
        if not chunk:
            break
        chunks.append(chunk)
        total += len(chunk)
    return b"".join(chunks)


async def _connect_pinned(
    validated_ips: list[str],
    port: int,
    ssl_ctx: ssl.SSLContext | None,
    hostname: str,
) -> tuple[asyncio.StreamReader, asyncio.StreamWriter]:
    last_exc: Exception | None = None
    for pinned_ip in validated_ips:
        connect_kwargs: dict[str, Any] = {"host": pinned_ip, "port": port, "ssl": ssl_ctx}
        if ssl_ctx is not None:
            connect_kwargs["server_hostname"] = hostname
        try:
            return await asyncio.open_connection(**connect_kwargs)
        except OSError as exc:
            last_exc = exc
            continue
    assert last_exc is not None
    raise last_exc


async def _single_pinned_request(
    *,
    method: str,
    url: str,
    headers: dict[str, str] | None = None,
    body_bytes: bytes = b"",
    timeout: float = 10.0,
    max_bytes: int = MAX_BODY_BYTES,
    allow_private: bool | None = None,
) -> tuple[int, dict[str, str], bytes]:
    cleaned, scheme, port, hostname, validated_ips = resolve_and_validate_url(
        url, allow_private=allow_private
    )
    parsed = urlparse(cleaned)
    target = parsed.path or "/"
    if parsed.query:
        target = f"{target}?{parsed.query}"

    ssl_ctx = ssl.create_default_context() if scheme == "https" else None
    req_headers = _sanitize_headers(headers)
    lines = [
        f"{method} {target} HTTP/1.1",
        f"Host: {_format_host_header(hostname, scheme, port)}",
        "Accept-Encoding: identity",
        "Connection: close",
        "User-Agent: DigiTwin-EgressProxy/1.0",
    ]
    for k, v in req_headers.items():
        lines.append(f"{k}: {v}")
    if body_bytes or method == "POST":
        lines.append(f"Content-Length: {len(body_bytes)}")
    try:
        header_bytes = ("\r\n".join(lines) + "\r\n\r\n").encode("latin-1")
    except UnicodeEncodeError as exc:
        raise ValueError("request line or headers contain non-latin-1 characters") from exc
    raw_req = header_bytes + body_bytes

    async with asyncio.timeout(timeout):
        reader, writer = await _connect_pinned(validated_ips, port, ssl_ctx, hostname)
        try:
            writer.write(raw_req)
            await writer.drain()

            status_line = await reader.readline()
            if not status_line:
                raise UpstreamFetchError("empty response from upstream server")
            status_parts = status_line.decode("latin-1").strip().split(" ", 2)
            if len(status_parts) < 2 or not (status_parts[1].isascii() and status_parts[1].isdigit()):
                raise UpstreamFetchError(f"malformed HTTP status line: {status_line!r}")
            status_code = int(status_parts[1])

            resp_headers: dict[str, str] = {}
            while True:
                hdr_line = await reader.readline()
                if hdr_line in (b"\r\n", b"\n", b""):
                    break
                decoded = hdr_line.decode("latin-1").strip()
                if ":" in decoded:
                    hk, hv = decoded.split(":", 1)
                    resp_headers[hk.strip().lower()] = hv.strip()

            if method == "HEAD" or status_code in (204, 304):
                body = b""
            elif "chunked" in resp_headers.get("transfer-encoding", "").lower():
                body = await _read_chunked(reader, max_bytes)
            elif "content-length" in resp_headers:
                cl_raw = resp_headers["content-length"].strip()
                if not (cl_raw.isascii() and cl_raw.isdigit()):
                    raise UpstreamFetchError(f"invalid Content-Length header: {cl_raw!r}")
                expected = min(int(cl_raw), max_bytes)
                chunks: list[bytes] = []
                remaining = expected
                while remaining > 0:
                    piece = await reader.read(min(65536, remaining))
                    if not piece:
                        break
                    chunks.append(piece)
                    remaining -= len(piece)
                body = b"".join(chunks)
            else:
                body = await _read_bounded(reader, max_bytes)

            return status_code, resp_headers, body
        finally:
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass


async def pinned_http_request(
    url: str,
    *,
    method: Literal["GET", "POST"] = "GET",
    headers: dict[str, str] | None = None,
    body_bytes: bytes = b"",
    timeout: float = 10.0,
    max_bytes: int = MAX_BODY_BYTES,
    max_redirects: int = MAX_REDIRECTS,
    allow_private: bool | None = None,
) -> tuple[str, int, bool, str]:
    """Perform a connect-time IP-pinned HTTP(S) request with safe redirect handling."""
    current_url = url
    current_method = method
    current_body = body_bytes
    current_headers = dict(headers or {})

    for _ in range(max_redirects + 1):
        status_code, resp_headers, raw_body = await _single_pinned_request(
            method=current_method,
            url=current_url,
            headers=current_headers,
            body_bytes=current_body,
            timeout=timeout,
            max_bytes=max_bytes,
            allow_private=allow_private,
        )
        if status_code in (301, 302, 303, 307, 308):
            location = resp_headers.get("location")
            if not location:
                raise UpstreamFetchError("redirect response missing Location header")
            next_url = urljoin(current_url, location)
            if _origin_tuple(next_url) != _origin_tuple(current_url):
                current_headers = {
                    k: v for k, v in current_headers.items() if k.lower() not in _CROSS_ORIGIN_SENSITIVE_HEADERS
                }
            current_url = next_url
            if status_code == 303 or (status_code in (301, 302) and current_method == "POST"):
                current_method = "GET"
                current_body = b""
                current_headers = {
                    k: v for k, v in current_headers.items() if k.lower() != "content-type"
                }
            continue

        charset = "utf-8"
        ctype = resp_headers.get("content-type", "")
        if "charset=" in ctype.lower():
            charset = ctype.lower().split("charset=", 1)[1].split(";", 1)[0].strip() or "utf-8"
        try:
            text = raw_body.decode(charset, errors="replace")
        except LookupError:
            text = raw_body.decode("utf-8", errors="replace")
        return current_url, status_code, 200 <= status_code < 300, text

    raise UpstreamFetchError(f"too many redirects (max {max_redirects})")


class ProxyFetchRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2048)
    method: Literal["GET", "POST"] = "GET"
    headers: dict[str, str] = Field(default_factory=dict)
    json_body: dict[str, Any] | None = None
    raw_body: str | None = Field(default=None, max_length=MAX_BODY_BYTES)
    timeout_seconds: float = Field(default=10.0, ge=1.0, le=30.0)
    max_bytes: int = Field(default=MAX_BODY_BYTES, ge=1, le=MAX_BODY_BYTES)
    max_redirects: int = Field(default=MAX_REDIRECTS, ge=0, le=5)


def _require_proxy_token(authorization: str | None = Header(default=None)) -> None:
    if not settings.egress_proxy_token:
        raise HTTPException(status_code=503, detail="egress proxy token not configured")
    if not authorization:
        raise HTTPException(status_code=401, detail="missing proxy bearer token")
    parts = authorization.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(status_code=401, detail="invalid authorization header")
    if not hmac.compare_digest(parts[1].strip(), settings.egress_proxy_token):
        raise HTTPException(status_code=403, detail="invalid proxy token")


app = FastAPI(title="DigiTwin Egress Proxy")


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/fetch", dependencies=[Depends(_require_proxy_token)])
async def fetch(req: ProxyFetchRequest) -> dict[str, Any]:
    headers = dict(req.headers)
    body_bytes = b""
    if req.raw_body is not None:
        body_bytes = req.raw_body.encode("utf-8")
    elif req.json_body is not None:
        body_bytes = json.dumps(req.json_body, separators=(",", ":"), sort_keys=True).encode("utf-8")
        headers.setdefault("Content-Type", "application/json")
    try:
        final_url, status_code, ok, body = await pinned_http_request(
            req.url,
            method=req.method,
            headers=headers,
            body_bytes=body_bytes,
            timeout=req.timeout_seconds,
            max_bytes=req.max_bytes,
            max_redirects=req.max_redirects,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (TimeoutError, asyncio.TimeoutError) as exc:
        raise HTTPException(status_code=504, detail="upstream request timed out") from exc
    except UpstreamFetchError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        log.exception("egress fetch failed for %s", req.url)
        raise HTTPException(status_code=502, detail=f"upstream fetch failed: {exc}") from exc

    return {"url": final_url, "status_code": status_code, "ok": ok, "body": body}
