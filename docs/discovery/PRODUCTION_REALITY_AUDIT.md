# Production Reality Audit

Date: 2026-06-12

## Scope

Read-only VPS checks against:

- Server: `213.199.62.185`
- Backend path: `/var/www/PROShael/alshuail-backend`
- Public API: `https://api.alshailfund.com`

No files, services, database records, or environment variables were changed during this audit.

## Current Production Signals

Production backend health:

- `GET https://api.alshailfund.com/api/health`
- Result: `200`
- Status body reports `healthy`
- Rechecked on 2026-06-12: HTTP `200`, `checks.database=true`, `checks.jwt=true`, `checks.storage=configured`.

Payment gateway unauthenticated probe:

- `POST https://api.alshailfund.com/api/payments/gateway/session`
- Result: `401`
- Body: `{"success":false,"message":"الرجاء تسجيل الدخول للمتابعة"}`

This proves the gateway route is reachable and auth-protected.

Admin protected-route browser probe:

- Opened `https://alshailfund.com/admin/dashboard` without a session.
- Final URL became `https://alshailfund.com/login`.
- Visible DOM showed `صندوق شعيل العنزي`, `مرحباً بك`, email/password inputs, and `تسجيل الدخول`.

This proves the deployed admin dashboard entry is session-protected at the routing layer.

## Read-Only Production API Boundary Probes

Unauthenticated probes run on 2026-06-12 against `https://api.alshailfund.com`:

| Probe | HTTP status | Meaning |
|---|---:|---|
| `GET /api/health` | 200 | Backend is reachable and reports healthy |
| `GET /api/csrf-token` | 500 | CSRF token generation is failing in production |
| `GET /api/subscriptions/plans` | 200 | Subscription plans are publicly readable as designed by route source |
| `GET /api/members` | 401 | Member list is protected |
| `GET /api/payments` | 401 | Payments list is protected |
| `GET /api/bank-transfers` | 401 | Bank transfer queue is protected |
| `GET /api/loans/me` | 401 | Member loan list is protected |
| `GET /api/marriage-support/me` | 401 | Member marriage support list is protected |
| `GET /api/notifications` | 401 | Notifications list is protected |
| `GET /api/fund/balance` | 401 | Fund balance is protected |
| `POST /api/payments/gateway/session` without token | 401 | Gateway session creation is protected |

CSRF source context:

- `src/routes/csrf.js` declares `GET /api/csrf-token` as the endpoint that should generate a token for frontend form submissions.
- `src/middleware/csrf.js` calls `generateToken(req, res)` and returns `Security token generation failed` on failure.
- `src/config/env.js` reads `CSRF_SECRET`; in production the fallback is an empty string, so production must provide a valid secret in the environment.

The audit did not change CSRF settings. The operational action is to verify `CSRF_SECRET` presence/validity on the VPS and confirm whether current clients depend on this endpoint before enforcing CSRF broadly.

## Moyasar Production Configuration

Masked `.env.production` inspection:

- `PAYMENT_GATEWAY_ENABLED=SET`
- `IOS_PAYMENT_GATEWAY_ENABLED=SET`
- `PAYMENT_GATEWAY_PROVIDER=SET`
- `PAYMENT_GATEWAY_CURRENCY=SET`
- `MOYASAR_PUBLISHABLE_KEY=SET`
- `MOYASAR_SECRET_KEY=SET`
- `MOYASAR_WEBHOOK_SECRET=SET`

The earlier dashboard setup also created a Moyasar webhook:

`https://api.alshailfund.com/api/payments/gateway/moyasar/webhook`

Official Moyasar documentation check on 2026-06-12:

- [Webhook Reference](https://docs.moyasar.com/api/other/webhooks/webhook-reference/) documents the webhook object with `secret_token`.
- [Create Webhook](https://docs.moyasar.com/api/other/webhooks/create-webhook/) registers a webhook using `shared_secret`.
- [Webhook Attempts](https://docs.moyasar.com/api/other/webhooks/attempts/list-attempts/) can be used to confirm delivery result and HTTP response code after a payment event.

This supports the production approach of checking the incoming webhook `secret_token`, but delivery still needs to be proven from a real Moyasar attempt.

## Post-Enable Operational Checkpoint

User-observed production checkpoint on 2026-06-12 after entering Moyasar keys and enabling flags:

- `PAYMENT_GATEWAY_ENABLED=SET`
- `IOS_PAYMENT_GATEWAY_ENABLED=SET`
- `MOYASAR_PUBLISHABLE_KEY=SET`
- `MOYASAR_SECRET_KEY=SET`
- `MOYASAR_WEBHOOK_SECRET=SET`
- `pm2 restart alshuail-backend --update-env` was run.
- `GET https://api.alshailfund.com/api/health` returned HTTP `200`.
- `POST https://api.alshailfund.com/api/payments/gateway/session` without a bearer token returned HTTP `401` with `الرجاء تسجيل الدخول للمتابعة`.
- `pm2 save` completed successfully after the restart.

Interpretation:

- The gateway is enabled at configuration level.
- Required Moyasar secret values are present without exposing their values in this report.
- The backend remained healthy after restart.
- The gateway session endpoint is live and correctly protected by authentication.
- This still does not prove a completed payment, webhook update, or admin/report reconciliation.

## Production Gateway Code

Production contains:

- `src/controllers/paymentGatewayController.js`
- `src/services/moyasarService.js`
- Gateway imports in `src/routes/payments.js`
- Gateway CSRF skip in `server.js`

The production route map includes:

- `POST /api/payments/gateway/session`
- `POST /api/payments/gateway/session/:paymentId/verify`
- `POST /api/payments/gateway/moyasar/webhook`

## Git State On VPS

Production repo state:

`## main...origin/main [ahead 3]`

This means production has local commits not reflected in `origin/main`.

## Production vs Local Risk

The local workspace does not match production for gateway backend files. This is the most important operational risk now.

If the VPS is rebuilt from `origin/main` or another local checkout without preserving the production commits, the Moyasar gateway routes may disappear.

## Runtime Verification Matrix

| Area | Evidence | Result | Remaining proof |
|---|---|---|---|
| Public API health | `curl https://api.alshailfund.com/api/health` | healthy HTTP 200 | monitor over time |
| CSRF token endpoint | unauthenticated `GET /api/csrf-token` | HTTP 500, security token generation failed | verify `CSRF_SECRET` and frontend dependency |
| Gateway route existence | unauthenticated POST to session endpoint | HTTP 401 Arabic login message | authenticated session creation |
| Gateway env | masked `.env.production` inspection | all required keys/flags set | key validity through live payment |
| Webhook URL | Moyasar dashboard/user setup | webhook exists | webhook attempt success after payment |
| Admin public/protected UI | browser DOM at `/login` and unauthenticated `/admin/dashboard` | Arabic login page renders; protected route redirects to login | authenticated admin screen traversal |
| iOS build | Xcode simulator build | `BUILD SUCCEEDED` | App Store/release archive |
| iOS launch | simulator screenshot | app launches and asks notifications | authenticated screen traversal |
| PM2/backend | previous deployment state and health | backend online | PM2 dump/restart recovery drill |

## Authentication And Role Behavior

Verified directly:

- Public health requires no auth.
- Gateway session requires member auth.
- Admin login page renders.
- Unauthenticated admin dashboard route redirects to login.

Verified from source, not from credentialed runtime:

- `requireRole` returns Arabic `401` when no bearer token is present.
- `requireRole` denies JWTs that do not contain an explicit role.
- `super_admin` is treated as an override role in route-level RBAC.
- Member-owned routes sometimes add an extra ownership check after role validation, for example member payments and member notifications.
- Backend role names include `brouj_partner`, `marriage_committee_chair`, and `committee_witness`; these roles need credentialed runtime verification because the admin frontend route guard does not admit every backend domain role.

Not verified directly:

- super_admin vs financial_manager menu differences.
- member-only access to own payment/session rows.
- committee/chairman roles for marriage support.
- Brouj partner filtering.
- iOS authenticated member login against production.
- iOS Moyasar card checkout completion.

## Uploads And Approvals

Source and production route inspection show upload/approval paths for:

- receipts,
- documents,
- bank transfer receipts,
- profile photos,
- social security national ID files,
- loan/marriage attachments.

Production write/upload tests were intentionally not executed to avoid modifying production data.

## Production Database Reality

Read-only schema inspection confirms production has:

- Payment gateway columns on `payments`.
- Foreign keys from `payments` to payer/beneficiary/subscription/receipt document.
- Separate bank transfer request table with requester and beneficiary member references.
- Separate loan and marriage support workflows with status history/document/signature tables.
- Document metadata tables for uploaded files.
- Notification/device-token tables for push delivery.
- Audit/security/financial audit tables.

This confirms production is not only a simple member/payment app; it is a broad operational platform with multiple workflow-specific tables.

No row-level production data was inspected for this report.

## Business Answer

Can members pay online now?

Technically, the production backend is enabled and the iOS app is wired to call the gateway. The system is ready for an authenticated end-to-end payment test.

Operational wording:

- Correct: "Online payment is enabled and ready for a controlled member test."
- Not yet proven: "All members can successfully complete online payment end-to-end."

It is not yet fully proven as a business process until one real member payment is completed and verified in:

- Moyasar dashboard
- Moyasar webhook attempts
- Backend `payments` table
- Member statement
- Admin payment/report screens
