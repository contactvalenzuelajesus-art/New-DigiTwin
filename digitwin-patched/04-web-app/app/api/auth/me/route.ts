import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  ACCESS_COOKIE,
  clearAuthCookies,
  refreshWithCookie,
  setAuthCookies,
  withNoStore,
  workerUrl,
} from "@/lib/server-worker";

export async function GET() {
  const access = cookies().get(ACCESS_COOKIE)?.value;
  if (access) {
    let upstream: Response;
    try {
      upstream = await fetch(workerUrl("/v1/auth/me"), {
        headers: { Authorization: `Bearer ${access}` },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return withNoStore(NextResponse.json({ detail: "Authentication service unavailable" }, { status: 502 }));
    }
    if (upstream.ok) {
      return withNoStore(NextResponse.json({ user: await upstream.json() }));
    }
    if (upstream.status !== 401) {
      return withNoStore(NextResponse.json({ detail: "Authentication service error" }, { status: 502 }));
    }
  }

  let refreshed;
  try {
    refreshed = await refreshWithCookie();
  } catch {
    return withNoStore(NextResponse.json({ detail: "Authentication service unavailable" }, { status: 502 }));
  }

  if (!refreshed) {
    const unauth = withNoStore(NextResponse.json({ detail: "unauthenticated" }, { status: 401 }));
    clearAuthCookies(unauth);
    return unauth;
  }

  const res = withNoStore(NextResponse.json({ user: refreshed.user }));
  setAuthCookies(res, refreshed);
  return res;
}
