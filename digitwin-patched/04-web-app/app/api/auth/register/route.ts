import { NextResponse } from "next/server";
import { isSameOrigin, setAuthCookies, TokenPayload, withNoStore, workerUrl } from "@/lib/server-worker";

export async function POST(req: Request) {
  if (!isSameOrigin(req)) {
    return withNoStore(NextResponse.json({ detail: "Cross-origin request denied" }, { status: 403 }));
  }
  const body = await req.text();
  let upstream: Response;
  try {
    upstream = await fetch(workerUrl("/v1/auth/register"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return withNoStore(NextResponse.json({ detail: "Authentication service unavailable" }, { status: 502 }));
  }

  const text = await upstream.text();
  if (!upstream.ok) {
    return withNoStore(
      new NextResponse(text, {
        status: upstream.status,
        headers: { "Content-Type": upstream.headers.get("content-type") || "application/json" },
      })
    );
  }

  let data: TokenPayload;
  try {
    data = JSON.parse(text) as TokenPayload;
  } catch {
    return withNoStore(NextResponse.json({ detail: "Invalid response from authentication service" }, { status: 502 }));
  }

  const res = withNoStore(NextResponse.json({ user: data.user }));
  setAuthCookies(res, data);
  return res;
}
