import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const ACCESS_COOKIE = "dt_access";
export const REFRESH_COOKIE = "dt_refresh";

const WORKER_INTERNAL_URL = (process.env.WORKER_INTERNAL_URL || "http://localhost:8080").replace(/\/+$/, "");

function cookieSecure(): boolean {
  const override = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (override === "true") return true;
  if (override === "false") return false;
  return process.env.NODE_ENV === "production";
}

export function workerUrl(path: string, search = ""): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${WORKER_INTERNAL_URL}${normalized}${search}`;
}

export function setAuthCookies(
  res: NextResponse,
  tokens: { access_token: string; refresh_token: string; expires_in: number }
): void {
  const secure = cookieSecure();
  const refreshTtlDays = Number(process.env.REFRESH_COOKIE_MAX_AGE_DAYS || 30);
  const refreshMaxAge = Number.isFinite(refreshTtlDays) && refreshTtlDays > 0 ? Math.floor(refreshTtlDays * 86400) : 60 * 60 * 24 * 30;
  res.cookies.set(ACCESS_COOKIE, tokens.access_token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: tokens.expires_in,
  });
  res.cookies.set(REFRESH_COOKIE, tokens.refresh_token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: refreshMaxAge,
  });
}

export function clearAuthCookies(res: NextResponse): void {
  const secure = cookieSecure();
  res.cookies.set(ACCESS_COOKIE, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
  res.cookies.set(REFRESH_COOKIE, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
}

export function withNoStore(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export function isSameOrigin(req: Request): boolean {
  const originHeader = req.headers.get("origin");
  const refererHeader = req.headers.get("referer");
  const rawCandidate = originHeader || refererHeader;

  if (!rawCandidate) {
    // Reject mutating requests with neither Origin nor Referer unless explicitly marked via custom header.
    const secFetchSite = req.headers.get("sec-fetch-site");
    if (secFetchSite && secFetchSite !== "same-origin") return false;
    return req.headers.get("x-requested-with") === "XMLHttpRequest" || secFetchSite === "same-origin";
  }

  let candidate: URL;
  try {
    candidate = new URL(rawCandidate);
  } catch {
    return false;
  }

  const configuredOrigin = process.env.APP_ORIGIN?.trim();
  if (configuredOrigin) {
    try {
      return candidate.origin === new URL(configuredOrigin).origin;
    } catch {
      return false;
    }
  }

  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || req.headers.get("host") || new URL(req.url).host;
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const expectedProto = forwardedProto ? `${forwardedProto}:` : new URL(req.url).protocol;

  return candidate.host === host && candidate.protocol === expectedProto;
}

export interface TokenPayload {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: Record<string, unknown>;
}

// Single-flight deduplication per refresh token hash so concurrent requests
// (/api/auth/me + /api/worker/*) share one rotation instead of logging the user out.
const inFlightRefreshes = new Map<string, Promise<TokenPayload | null>>();

export async function refreshWithCookie(): Promise<TokenPayload | null> {
  const refreshToken = cookies().get(REFRESH_COOKIE)?.value;
  if (!refreshToken) return null;

  const key = createHash("sha256").update(refreshToken).digest("hex");
  const existing = inFlightRefreshes.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const res = await fetch(workerUrl("/v1/auth/refresh"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) {
      throw new Error(`Upstream refresh failed with status ${res.status}`);
    }
    return (await res.json()) as TokenPayload;
  })().finally(() => {
    setTimeout(() => inFlightRefreshes.delete(key), 2_000).unref?.();
  });

  inFlightRefreshes.set(key, promise);
  return promise;
}
