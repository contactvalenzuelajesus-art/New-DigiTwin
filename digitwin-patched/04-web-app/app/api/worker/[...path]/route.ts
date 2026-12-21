import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  ACCESS_COOKIE,
  clearAuthCookies,
  isSameOrigin,
  refreshWithCookie,
  setAuthCookies,
  TokenPayload,
  withNoStore,
  workerUrl,
} from "@/lib/server-worker";

const ALLOWED_ROUTES: Array<{ pattern: RegExp; methods: readonly string[] }> = [
  { pattern: /^chat$/, methods: ["POST"] },
  { pattern: /^tasks$/, methods: ["GET"] },
  { pattern: /^tasks\/[0-9a-fA-F-]{36}\/(approve|cancel)$/, methods: ["POST"] },
  { pattern: /^agents$/, methods: ["GET", "POST"] },
  { pattern: /^radar$/, methods: ["GET", "POST"] },
];

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

async function proxy(req: Request, context: { params: { path: string[] } }) {
  const method = req.method.toUpperCase();
  const joined = context.params.path.join("/");
  const routeRule = ALLOWED_ROUTES.find((r) => r.pattern.test(joined));
  if (!routeRule) {
    return withNoStore(NextResponse.json({ detail: "Endpoint not allowed via BFF proxy" }, { status: 403 }));
  }
  if (!routeRule.methods.includes(method)) {
    return withNoStore(NextResponse.json({ detail: "Method not allowed" }, { status: 405 }));
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && !isSameOrigin(req)) {
    return withNoStore(NextResponse.json({ detail: "Cross-origin request denied" }, { status: 403 }));
  }

  const reqUrl = new URL(req.url);
  const bodyText = method === "GET" || method === "HEAD" ? undefined : await req.text();
  const reqContentType = req.headers.get("content-type");

  async function forward(token: string) {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (bodyText !== undefined && bodyText.length > 0) {
      headers["Content-Type"] = reqContentType || "application/json";
    }
    return fetch(workerUrl(`/v1/${joined}`, reqUrl.search), {
      method,
      headers,
      body: bodyText,
      cache: "no-store",
      signal: AbortSignal.timeout(45_000),
    });
  }

  let access = cookies().get(ACCESS_COOKIE)?.value;
  let refreshedTokens: TokenPayload | null = null;
  if (!access) {
    try {
      refreshedTokens = await refreshWithCookie();
    } catch {
      return withNoStore(NextResponse.json({ detail: "Authentication service unavailable" }, { status: 502 }));
    }
    if (!refreshedTokens) {
      const unauth = withNoStore(NextResponse.json({ detail: "Authentication required" }, { status: 401 }));
      clearAuthCookies(unauth);
      return unauth;
    }
    access = refreshedTokens.access_token;
  }

  let upstream: Response;
  try {
    upstream = await forward(access);
    if (upstream.status === 401 && !refreshedTokens) {
      refreshedTokens = await refreshWithCookie();
      if (refreshedTokens) {
        upstream = await forward(refreshedTokens.access_token);
      }
    }
  } catch {
    return withNoStore(NextResponse.json({ detail: "Worker service unavailable" }, { status: 502 }));
  }

  const body = NULL_BODY_STATUSES.has(upstream.status) ? null : await upstream.text();
  const res = withNoStore(
    new NextResponse(body, {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("content-type") || "application/json" },
    })
  );
  if (upstream.status === 401) {
    clearAuthCookies(res);
  } else if (refreshedTokens) {
    setAuthCookies(res, refreshedTokens);
  }
  return res;
}

export { proxy as GET, proxy as POST };
