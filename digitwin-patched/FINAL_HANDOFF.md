# DigiTwin — Production Handoff & Deployment Guide (Patched)

## Security & Reliability Fixes Included in This Bundle
1. **Worker Auth & OIDC (`02-manus-worker/auth.py`, `main.py`, `models.py`)**
   - `verify_access_token_with_kind()` explicitly tags tokens as `'local'` or `'oidc'` so UUID-formatted OIDC `sub` claims never collide with local user IDs.
   - OIDC verification requires both `OIDC_ISSUER` and `OIDC_AUDIENCE` when `OIDC_JWKS_URL` is configured, maps `PyJWTError` to `401`, requires `email_verified=true`, and blocks silent account auto-linking/hijacking on `email` conflicts.
   - `/v1/auth/login` runs a dummy `scrypt` verification when a user is missing or passwordless to reduce timing enumeration.
   - `/v1/auth/logout` revokes a session strictly by its opaque `refresh_token` hash so expired access JWTs never block sign-out.
   - `/internal/reap-stuck-tasks` also prunes expired and old revoked `refresh_sessions` rows.

2. **Connect-Time IP-Pinning Egress Proxy (`02-manus-worker/egress_proxy.py`, `security.py`, `Dockerfile.egress`)**
   - Incremental bounded chunked transfer reader prevents memory-exhaustion from oversized chunk headers.
   - Single overall `asyncio.timeout` deadline per hop prevents slow-drip hangs.
   - Strips `Authorization`, `Proxy-Authorization`, `Cookie`, and `X-DigiTwin-Signature` on cross-origin redirects.
   - Blocks NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), 6to4, and Teredo IPv6 forms in addition to non-global and IPv4-mapped IPv6 addresses.
   - Falls back across all validated resolved IPs if the first address is unreachable (dual-stack IPv6 containers).
   - Minimal `requirements-egress.txt` container dependency surface.

3. **Connectors, Planner & Task Execution (`02-manus-worker/connectors.py`, `tasks.py`, `main.py`)**
   - Webhook HMAC-SHA256 signs and sends the exact same canonical JSON `raw_body` bytes.
   - `calendar_event` validates timezone-aware ISO-8601 timestamps (`end > start`), applies RFC 5545 escaping, and supports both Google Calendar API and SMTP `.ics` attachment delivery.
   - `smtp_starttls` env toggle supports plaintext local dev relays.
   - DB connections (`max_size=5`) are released before LLM, HTTP, and SMTP calls to prevent pool exhaustion.
   - Stuck-task reaper never auto-retries non-idempotent `external_action` steps; retries skip already-completed `task_steps`.
   - Radar alerts edge-trigger (`false` → `true`) and `wake()` reports failed radar evaluations accurately.
   - LLM-initiated `http_check` steps now require human approval, and `GET /v1/tasks` returns `steps` outputs.

4. **Database & Migrations (`01-db-and-scheduler/`)**
   - Removed `CREATE EXTENSION pgcrypto` from `0001` and `schema.sql` (`gen_random_uuid()` is native in PostgreSQL 13+).
   - Added `0003_hardening.py` (case-insensitive `lower(email)` unique index, `radar_watches(user_id)` index, partial active due index, and `CHECK` constraints).
   - Cron runners enforce `https://`, request timeouts, independent reaper vs. wakeup error handling, and pinned `tsx@4.19.2`.

5. **Web BFF (`04-web-app/`)**
   - Upgraded `next` to patched `^14.2.25` and added baseline security headers in `next.config.js`.
   - Proxy-aware `isSameOrigin()` with `APP_ORIGIN` override, `COOKIE_SECURE` override, single-flight refresh deduplication per token hash, per-route allowed HTTP methods, preserved query strings, `204/205/304` handling, `502` on upstream failures, and `Cache-Control: no-store`.
   - Fixed `AuthNav` stale state after login, Radar URL/keyword validation, Login `minLength` on Sign In, and Tasks/Agents/Radar loading & 401 handling.

6. **Android Shell (`03-android-shell/`)**
   - Separated debug vs. release `WORKER_BASE_URL` (release requires HTTPS, `isMinifyEnabled = true`, `targetSdk = 35`).
   - Removed unused `AccessibilityService` with `canRetrieveWindowContent="true"`.
   - Scoped debug cleartext traffic strictly to `10.0.2.2` via `network_security_config.xml`.
   - Atomic `StateFlow` `SessionStore`, single-flight `failedAccessToken` mutex guard, session preserved on transient `5xx` errors, post-retry `401` clears session, refresh-only logout, `imePadding`/`navigationBarsPadding`, and keyboard/scroll polish.
   - Note: For persistent Android token storage, encrypt tokens with Jetpack DataStore + Android Keystore/Tink (avoid deprecated `EncryptedSharedPreferences`).

## Deployment Checklist
1. **Database:** Set `DATABASE_URL` and run `cd 01-db-and-scheduler && pip install -r requirements-migrations.txt && alembic upgrade head`. (If initialized via Compose's `initdb` mount, run `alembic stamp head` once.)
2. **Docker Compose:** Set `POSTGRES_PASSWORD`, `JWT_SECRET` (32+ chars), `MANUS_WORKER_TOKEN`, `EGRESS_PROXY_TOKEN`, and connector/LLM keys in `.env`, then run `docker compose up --build`. Note that `worker` attaches to `frontend` for inbound HTTP and outbound OpenAI/SMTP; add host egress firewall rules if you require strict proxy-only outbound access.
3. **Web App:** Copy `04-web-app/.env.local.example` to `.env.local`, configure `WORKER_INTERNAL_URL` (and `APP_ORIGIN` behind a reverse proxy), then run `npm install && npm run build && npm start`.
4. **Scheduler:** Configure `MANUS_WORKER_URL` (HTTPS) and `MANUS_WORKER_TOKEN` in GitHub Actions or Cloudflare Workers.
5. **Android:** Build release with `-PWORKER_BASE_URL=https://your-api.example.com`.
