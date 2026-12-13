# Security and Access

## Authentication

Implemented flows:

- Admin login through `/api/auth/login`.
- Member password login through `/api/auth/password/login`.
- WhatsApp OTP login/reset through `/api/otp/*` and password-auth OTP endpoints.
- JWT bearer token on API requests.
- First-login/password creation support is present in password auth routes and mobile/native clients.
- Face ID/biometric token support appears in backend password auth config/routes and native client code.

Important files:

- `alshuail-backend/src/middleware/auth.js`
- `alshuail-backend/src/middleware/rbacMiddleware.js`
- `alshuail-backend/src/routes/auth.js`
- `alshuail-backend/src/routes/otp.routes.js`
- `alshuail-backend/src/routes/passwordAuth.routes.js`
- `alshuail-backend/src/controllers/passwordAuth.controller.js`
- `alshuail-backend/src/utils/passwordPolicy.js`
- `alshuail-backend/src/utils/secureOtp.js`

Token defaults from `alshuail-backend/src/config/env.js`:

- Admin JWT TTL: `7d`
- Member JWT TTL: `30d`

## Authorization

Role checks are implemented through:

- `alshuail-backend/src/middleware/rbacMiddleware.js`
- `alshuail-backend/src/middleware/auth.js`
- `alshuail-backend/src/middleware/roleExpiration.js`
- route-local middleware in some modules, such as `fundBalance.routes.js`

Roles verified in source:

- `super_admin`
- `admin`
- `financial_manager`
- `family_tree_manager`
- `viewer`
- `brouj_partner`
- `marriage_committee_chair`
- `committee_witness`
- `member`

Permissions verified in source:

- `manage_members`
- `approve_members`
- `manage_finances`
- `manage_family_tree`
- `view_reports`
- `manage_users`

Time-based multi-role support:

- `alshuail-backend/migrations/20250201_multi_role_time_based_system.sql`
- `alshuail-backend/src/middleware/roleExpiration.js`

## CSRF and Browser Security

CSRF:

- Uses `csrf-csrf` double-submit cookie pattern.
- Cookie name: `x-csrf-token`.
- Cookie is `secure` in production and `sameSite: strict` in production.
- GET/HEAD/OPTIONS are skipped.
- Server-level skip list exists in `alshuail-backend/server.js`.

Other middleware:

- Helmet is enabled in `server.js`.
- CORS allows production domains and local development origins.
- Express rate limit is applied to `/api`.
- Upload filters restrict file MIME/extensions in route modules and document storage.

Important files:

- `alshuail-backend/src/middleware/csrf.js`
- `alshuail-backend/src/middleware/securityHeaders.js`
- `alshuail-backend/server.js`

## Secrets Management

Expected secret sources:

- Backend `.env`/`.env.production` or deployment secret manager.
- GitHub Secrets for Cloudflare/API URLs.
- Firebase service account vars.
- Ultramsg/Twilio credentials.
- PostgreSQL credentials.

Repository state:

- `.gitignore` ignores `.env`, `.env.*`, `.env.production`, `.mcp.local.json`, `*.local.json`.
- `alshuail-backend/.env` exists locally and is untracked.
- Committed env files found: root `.env.example`, `alshuail-backend/.env.example`, `alshuail-mobile/.env.example`, `alshuail-admin-arabic/.env.development`, `alshuail-admin-arabic/.env.production`.
- `git ls-files` shows env examples and admin env files tracked, but not backend `.env`.

Do not copy live secret values into documentation or prompts.

## Security Validation Results

Commands run during discovery:

- `npm audit --json --audit-level=moderate` at repo root: 0 vulnerabilities.
- Backend audit: 2 vulnerabilities: 1 high transitive `@grpc/grpc-js`, 1 moderate direct `joi`.
- Admin audit: 1 critical transitive `shell-quote`.
- Mobile audit: 1 high transitive `@grpc/grpc-js`.
- Backend syntax check: `npm --prefix alshuail-backend run type-check` passed.
- Admin type check: `npm --prefix alshuail-admin-arabic run type-check` passed.
- Mobile lint: `npm --prefix alshuail-mobile run lint` passed.

## Security Risks

- Active audit advisories exist in backend/admin/mobile package trees.
- Auth/authorization logic is duplicated across multiple middleware styles, increasing risk of inconsistent enforcement.
- `auth.js` allows public/malformed-token access for selected read-only dashboard/member-monitoring endpoints. This may be intended, but should be reviewed for data exposure.
- CSRF skip lists exist in both middleware and server-level wrapper logic; divergence risk exists.
- Payment gateway placeholders exist but gateway/webhook verification is not implemented in active services.
- Local `alshuail-backend/.env` exists in the workspace. It is untracked, but local credential hygiene should be audited before handoff.
- iOS/Flutter hardcode production API URLs, which complicates staging and test isolation.
- Native app tests are absent/not passing, increasing risk for authentication and payment flows on app-store clients.
