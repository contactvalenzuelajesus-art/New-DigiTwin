import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { clearAuthCookies, isSameOrigin, REFRESH_COOKIE, withNoStore, workerUrl } from "@/lib/server-worker";

export async function POST(req: Request) {
  if (!isSameOrigin(req)) {
    return withNoStore(NextResponse.json({ detail: "Cross-origin request denied" }, { status: 403 }));
  }
  const refresh = cookies().get(REFRESH_COOKIE)?.value;
  if (refresh) {
    try {
      await fetch(workerUrl("/v1/auth/logout"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refresh }),
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // Clear local cookies regardless of upstream availability.
    }
  }
  const res = withNoStore(NextResponse.json({ ok: true }));
  clearAuthCookies(res);
  return res;
}
