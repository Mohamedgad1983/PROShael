# JWT → httpOnly cookie migration (admin dashboard)

Status: **not started on the client side.** The backend pieces below exist, but
no web client relies on the cookie yet. Checked against branch
`fix/phase3-improvements` (December 2026).

## Why
The admin dashboard keeps the JWT in `localStorage`
(`alshuail-admin-arabic/src/services/api.js`, `src/contexts/AuthContext.js`,
`src/utils/RouteGuard.jsx`, `src/utils/websocket.js`, and several components
read `localStorage.getItem('token')` directly). Any injected script (XSS) can
read and exfiltrate it. Moving the token into an **httpOnly** cookie makes it
unreadable from JS.

This is a **coordinated backend + frontend cutover**. A mistake locks every
admin out, so it must be browser-tested before it reaches production and is
deliberately not part of any automated hardening pass.

Scope: the admin dashboard only. Members use the native iOS/Flutter apps
(Bearer tokens); the admin's `/mobile/*` and `/member/*` routes now just
redirect to `/login`. The legacy PWA source in `alshuail-mobile/` still stores
`alshuail_token` in `localStorage`; if that PWA is ever served again, give it
the same treatment.

## What already exists (backend)
- `alshuail-backend/src/middleware/cookie-auth.js` — `setAuthCookie`,
  `clearAuthCookie`, `extractToken` (cookie first, then `Bearer`),
  `verifyAuthToken`. Cookie name `auth_token`, `httpOnly`, 7-day `maxAge`,
  `secure` + `SameSite=Strict` in production, `SameSite=Lax` otherwise.
- `src/routes/auth.js` calls `setAuthCookie` on `POST /api/auth/login` (the
  endpoint the admin dashboard uses) and `clearAuthCookie` on
  `POST /api/auth/logout`. `/biometric-login` delegates to
  `loginWithFaceId` and does **not** set the cookie (mobile-only, fine).
- `cookie-parser` is mounted in `server.js`.
- CORS sends `credentials: true` with an explicit origin allowlist (never `*`).
- The admin's Cloudflare Pages `public/_headers` already enforces a strict CSP
  (`script-src 'self'`, `connect-src 'self' https://api.alshailfund.com
  wss://api.alshailfund.com`), so the XSS surface is already reduced.

## The gap
- The main `authenticate` middleware (`src/middleware/auth.js`) reads **only**
  the `Authorization` header, so the cookie set at login is never honored.
- `src/routes/passwordAuth.routes.js` (`/login`, `/verify-otp`,
  `/face-id-login`) does not set the cookie. These are member/mobile flows, so
  this only matters if a web client starts using them.
- The admin dashboard does not send credentials and reads the token from
  `localStorage`.

## Key facts that make this feasible
- `alshailfund.com` (admin) and `api.alshailfund.com` (API) share the same
  registrable domain, so they are **same-site**: the `SameSite=Strict` cookie
  WILL be sent on credentialed XHR/fetch from the admin to the API. No
  `SameSite=None` is needed.
- Cloudflare Pages preview URLs (`*.alshuail-admin.pages.dev`) are **not**
  same-site with `api.alshailfund.com`. They are on the CORS allowlist, but a
  `SameSite=Strict` cookie will not be sent from them, and the CSP
  `connect-src` must also allow the API. A preview on `pages.dev` therefore
  cannot prove the cookie flow: test from a custom subdomain of
  `alshailfund.com` pointed at the preview, or locally with a non-production
  backend (where the cookie is `SameSite=Lax`, which still differs from
  production).
- Mobile apps (iOS/Flutter) use `Bearer` and cannot use cookies. The backend
  must keep accepting **both**.

## Steps

### 1. Backend (backward-compatible, deploy first, verify nothing breaks)
1. In `src/middleware/auth.js` `authenticate`, take the token header-first,
   cookie-fallback, so existing Bearer clients behave byte-identically and
   cookie clients start working:
   ```js
   const token = (authHeader && authHeader.split(' ')[1]) || (req.cookies && req.cookies.auth_token);
   ```
   (Do not switch to `extractToken`, which is cookie-first: a stale cookie would
   then override a valid header.)
2. Keep returning the token in the JSON body for now (mobile needs it).
3. Only if a web client will use the member flows: call `setAuthCookie` in the
   `passwordAuth.controller.js` login / OTP verify / Face ID responses.
4. CSRF: `server.js` skips CSRF validation for any request carrying a
   `Bearer` header, so today's admin never needs a CSRF token. Once the admin
   drops the header, every non-GET request is checked by `validateCSRFToken`
   (double-submit, token from `GET /api/csrf-token`). The admin must fetch and
   send that token on every mutating request, or all writes will fail with
   403 after the cutover.

Deploy as a normal release (see the deploy section of the root `CLAUDE.md`)
and confirm: header-based auth still returns 200, and `POST /api/auth/login`
responses still include `Set-Cookie: auth_token=…; HttpOnly; Secure;
SameSite=Strict`.

### 2. Frontend (the actual cutover)
1. Admin (`src/services/api.js`, `AuthContext`, `RouteGuard`, `websocket.js`,
   `auth.ts`, and every component that builds its own `Authorization` header):
   set `withCredentials: true` (axios) / `credentials: 'include'` (fetch) on
   all API calls. Same-site WebSocket upgrades carry the cookie automatically.
2. Stop persisting the JWT in `localStorage`; rely on the cookie. Non-secret UI
   state (role, name) may stay, never the token.
3. Logout calls `POST /api/auth/logout` (clears the cookie) instead of only
   clearing `localStorage`.
4. Keep CORS specific (never `*`) once credentials are on.

### 3. Verify before production
- Log in → `auth_token` cookie is set `HttpOnly; Secure; SameSite=Strict` and
  no token is written to `localStorage`.
- Navigate protected pages, refresh, and log out; the cookie is cleared.
- iOS/Flutter (Bearer) still authenticate unchanged.
- Only then deploy the admin build to production Pages.
