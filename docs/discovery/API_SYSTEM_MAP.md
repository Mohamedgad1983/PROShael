# API System Map

Date: 2026-06-13

## Backend Entry

Backend entry point:

`alshuail-backend/server.js`

The backend is an Express API mounted under `/api`, listening on the configured port, production VPS port `5001`.

## Global Middleware

Observed from source:

- Helmet security headers
- CORS allowlist for `alshailfund.com`, `app.alshailfund.com`, Cloudflare Pages, and localhost
- Rate limiting on `/api`: 2000 requests per 15 minutes
- JSON body parsing, URL-encoded parsing
- Cookie parser
- CSRF middleware for non-GET protected routes
- Static uploads served from `UPLOAD_DIR` or backend `uploads`

## Server Mount Order And Middleware Reality

Source: `alshuail-backend/server.js`.

Operational order:

1. Static uploads are served from `/uploads` and `/api/uploads`.
2. Helmet, CORS, rate limit, cookie parsing, JSON parsing, URL-encoded parsing, and UTF-8/cache headers run before business routes.
3. `/api/auth` is mounted before CSRF routes and before CSRF validation.
4. `/api/csrf-token` and `/api/csrf-token/validate` are mounted via `csrfRoutes`.
5. CSRF validation then runs for `/api/*` except GET requests and explicit skip paths.
6. More specific member routes mount before general member routes:
   - `/api/members` suspension routes
   - `/api/members/social-security`
   - general `/api/members`
7. Loan routers are split at mount time into `/api/loans`, `/api/admin/loans`, and `/api/brouj/loans`.
8. Marriage support routers are split into `/api/marriage-support` and `/api/admin/marriage-support`.
9. Production-only test routes are skipped when `config.isProduction` is true.
10. `/api/health` is defined after route mounts but is allowed through CSRF skip and GET behavior.

Local source CSRF skip list currently includes:

- `/api/auth/login`
- `/api/auth/verify-otp`
- `/api/auth/password/login`
- `/api/auth/password/request-otp`
- `/api/auth/password/verify-otp`
- `/api/auth/password/reset-password`
- `/api/auth/password/face-id-login`
- `/api/health`
- `/api/csrf-token`
- `/api/csrf-token/validate`

Production has an additional gateway skip for `/api/payments/gateway/` based on prior VPS inspection. This is an important local-vs-production drift because iOS gateway POSTs can be affected in any environment where CSRF validation is active.

## Core Route Mounts

| Mount | Purpose |
|---|---|
| `/api/auth` | Admin/member auth, verify, refresh, logout |
| `/api/auth/password` | Password auth, OTP, password setup/reset |
| `/api/otp` | WhatsApp OTP |
| `/api/members` | Member CRUD and mobile profile |
| `/api/members/social-security` | Social security onboarding |
| `/api/loans` | Member loan requests |
| `/api/admin/loans` | Admin loan workflow |
| `/api/brouj/loans` | Brouj partner loan workflow |
| `/api/marriage-support` | Member marriage support |
| `/api/admin/marriage-support` | Admin marriage support workflow |
| `/api/member-monitoring` | Member wellness/monitoring |
| `/api/payments` | Payments, approvals, mobile payment actions, gateway in production |
| `/api/subscriptions` | Subscription plans/member data |
| `/api/dashboard` | Dashboard metrics |
| `/api/occasions` | Events/occasions |
| `/api/initiatives` | Initiatives |
| `/api/initiatives-enhanced` | Enhanced initiative endpoints |
| `/api/news` | News |
| `/api/diyas` | Diya cases |
| `/api/diya` | Diya dashboard |
| `/api/notifications` | Notification records |
| `/api/notifications/push` | Push registration/send |
| `/api/device-tokens` | Device token management |
| `/api/expenses` | Expenses |
| `/api/expense-categories` | Expense categories |
| `/api/reports` | Financial reports |
| `/api/settings` | Settings |
| `/api/crisis` | Crisis dashboard/actions |
| `/api/statements` | Statements |
| `/api/member-statement` | Member statement |
| `/api/documents` | Documents |
| `/api/family-tree` | Family tree |
| `/api/tree` | Enhanced tree APIs |
| `/api/member` | Member-specific endpoints |
| `/api/receipts` | Receipts |
| `/api/admin` | Admin helper APIs |
| `/api/approvals` | Approval workflow |
| `/api/analytics` | Payment analytics |
| `/api/multi-role` | Time-based roles |
| `/api/password-management` | Superadmin password management |
| `/api/user/profile` | User profile |
| `/api/audit` | Audit logs |
| `/api/balance-adjustments` | Balance adjustment audit |
| `/api/bank-transfers` | Bank transfers / pay-on-behalf |
| `/api/fund` | Fund balance |
| `/api/health` | Health check |

## Production Payment Gateway Endpoints

Read-only VPS inspection confirmed production has gateway code mounted under `/api/payments`:

| Method | Endpoint | Protection |
|---|---|---|
| POST | `/api/payments/gateway/session` | `member` role required |
| POST | `/api/payments/gateway/session/:paymentId/verify` | `member` role required |
| POST | `/api/payments/gateway/moyasar/webhook` | Moyasar shared secret in payload |

Unauthenticated probe:

- `POST https://api.alshailfund.com/api/payments/gateway/session`
- Result: `401`
- Arabic message: `الرجاء تسجيل الدخول للمتابعة`

This confirms the route is live and protected.

## Backend Auth And RBAC Reality

Source: `src/middleware/auth.js`, `src/middleware/rbacMiddleware.js`, `src/routes/auth.js`, and `src/routes/passwordAuth.routes.js`.

| Concern | Source behavior | Operational impact |
|---|---|---|
| `authenticate` middleware | Reads bearer token, verifies JWT, fetches member row when `decoded.role === 'member'` | Member APIs can use fresh DB fields plus token payload |
| Public fallback in `authenticate` | Allows `member-monitoring` and `dashboard/stats` read-only endpoints without a token by setting `role='viewer'` | Dashboard/monitoring read behavior may be more public than route names imply; must be verified against deployed routes |
| `requireRole` middleware | Independently verifies bearer token and checks `allowedRoles`; `super_admin` always passes | Some routes use `requireRole` directly without `authenticate` |
| Token without role | `requireRole` denies tokens without explicit role | Prevents privileged default access |
| Member isolation checks | Some routes add extra member ownership checks after role check | Ownership protection is route-specific, not globally guaranteed |
| Admin login | `/api/auth/login` can search `users` first, then `members`, and signs role/permissions into JWT | Admin/member boundary depends on returned role and frontend route guard |
| Password login | `/api/auth/password/login` is feature-flagged by `PASSWORD_AUTH_ENABLED` | iOS/member auth depends on this flag and controller |
| Face ID endpoints | Password auth route includes Face ID login/enable/disable endpoints | Native biometric flows exist at API level, but iOS source currently needs runtime verification |
| Role vocabulary | Backend knows `brouj_partner`, `marriage_committee_chair`, `committee_witness`; frontend `AdminRoute` does not admit all domain roles | Role mismatch remains an operational risk |

## Screen To API To Data Map

| Client screen/workflow | API | Backend route/controller | Service/helper | Database entities |
|---|---|---|---|---|
| Admin login | `POST /api/auth/login` | `auth.js` login handler | JWT/bcrypt/db query helpers | users/admin records |
| iOS login | `POST /api/auth/password/login` | `passwordAuth.routes.js` -> `passwordAuth.controller.js` | password policy, JWT, bcrypt | members/users auth fields |
| Admin dashboard | `GET /api/dashboard/stats` | `dashboard.js` -> `dashboardController` | optimized/dashboard queries | members, payments, subscriptions |
| Admin members | `GET/POST/PUT/DELETE /api/members*` | `members.js` -> `membersController` | member service/validation | members, family_branches |
| Member mobile profile | `GET/PUT /api/members/mobile/profile` | `members.js` -> member profile controller | storage/validation helpers | members |
| Admin subscriptions | `/api/subscriptions/admin/subscriptions*` | `subscriptionRoutes.js` -> `subscriptionController` | subscription/payment helpers | subscriptions, payments |
| iOS subscriptions | `GET /api/subscriptions/member/subscription` | `subscriptionRoutes.js` | subscription controller | subscriptions, payments_yearly |
| Admin payments | `/api/payments`, `/api/payments/:id/status` | `payments.js` -> `paymentsController` | payment validators, amount validator | payments |
| iOS online payment | `/api/payments/gateway/session`, `/verify` | production `paymentGatewayController.js` | `moyasarService.js`, Hijri manager | payments |
| iOS manual payment | `/api/payments/mobile/subscription`, `/upload-receipt` | `paymentsController` | document storage, payment processing | payments, documents_metadata |
| Bank transfer | `/api/bank-transfers*` | `bankTransfers.js` | bankTransferService | bank_transfer_requests, payments |
| Admin payment approvals | `/api/payments/pending`, `/api/payments/:id/status` | `paymentsController` | payment status processing | payments |
| Expenses | `/api/expenses*` | `expenses.js` | upload/storage/report helpers | expenses, expense_categories |
| Fund balance | `/api/fund/balance`, `/breakdown`, `/snapshot` | `fundBalance.routes.js` | fund balance controller | fund_balance_snapshots, payments, expenses |
| Initiatives admin | `/api/initiatives-enhanced/*` | `initiativesEnhanced.js` | notification/payment helpers | initiatives, donations/payments |
| Initiatives member | `/api/initiatives`, `/api/initiatives/:id/contribute` | `initiatives.js` | initiative controller | initiatives, payments/contributions |
| Diyas | `/api/diyas*`, `/api/diya/*` | `diyas.js`, `diyaDashboard.js` | diya controller/report queries | diyas, payments, expenses |
| News | `/api/news*` | `news.js` | upload/push helpers | news, notification rows |
| Notifications | `/api/notifications*`, `/api/notifications/push/*` | `notifications.js`, `push-notifications.routes.js` | firebaseService, notificationService | notifications, device_tokens |
| Family tree | `/api/family-tree*`, `/api/tree*` | `familyTree.js`, `family-tree.routes.js` | tree generator/query helpers | members, family relationships |
| Documents | `/api/documents*` | `documents.js` | document storage | documents_metadata, uploaded files |
| Member statements | `/api/member-statement*`, `/api/statements*` | statement controllers | optimized report queries | members, payments, subscriptions |
| Loans | `/api/loans*`, `/api/admin/loans*`, `/api/brouj/loans*` | `loans.js` | loan workflow logic | loan request tables |
| Marriage support | `/api/marriage-support*`, `/api/admin/marriage-support*` | `marriageSupport.js` | request/signature workflow | marriage support tables |
| Settings/profile | `/api/settings*`, `/api/user/profile*`, `/api/multi-role*` | settings/profile/multiRole routes | access control and preference helpers | settings, users, role assignments |

For admin UI controls and field-level details, see `ADMIN_DISCOVERY_REPORT.md` section `Detailed Controls Matrix`. That matrix distinguishes confirmed source endpoints from controls that appear local/log-only in the inspected frontend.

Admin client endpoint normalization:

- `alshuail-admin-arabic/src/utils/apiConfig.ts` normalizes `API_BASE_URL` to always include `/api`.
- The same file exposes `API_ORIGIN` for components that need the host without `/api`.
- Some modern services therefore call paths such as `/payments/pending`, while older components call absolute-looking paths such as `/api/bank-transfers`.
- Token storage is not fully unified: inspected admin services read `token`, `auth_token`, or both depending on file. This is a runtime auth risk and should be tested screen-by-screen after login.

For iOS screen controls and field-level details, see `IOS_DISCOVERY_REPORT.md` section `Detailed iOS Controls Matrix`. Important iOS-specific API realities:

- The native app uses `https://api.alshailfund.com` directly from `APIEndpoint.baseURL`.
- iOS auth uses `/api/auth/password/login` rather than the admin `/api/auth/login`.
- After the session/auth sprint, cold launch verifies a stored Keychain token through `POST /api/auth/verify` and then restores full member profile through `/api/member/profile`.
- iOS payment has two paths: Moyasar gateway (`/api/payments/gateway/session`) and legacy/manual receipt (`/api/payments/mobile/subscription` plus receipt upload).
- iOS loan and marriage support are live member-facing request workflows, backed by `/api/loans*` and `/api/marriage-support*`.
- iOS `requestWrapped` expects backend responses in `{ success, data }` shape for many flows. A 2xx response without `data` can still fail client decoding.
- iOS gateway checkout requires `payment_id`, `publishable_key`, and `amount_minor`; gateway verification requires a returned `status` such as `paid`.

## iOS Authenticated Runtime Probe - 2026-06-13

An approved member login was tested against production. The original Simulator runtime showed repeated post-login `401` responses, which led to the session/auth fix sprint. After the iOS changes, a fresh-token API probe and a manual iPhone 17 Simulator walkthrough produced the endpoint/runtime results below. Payment gateway endpoints were intentionally not tested.

| iOS endpoint path | Fresh-token API result | iOS runtime observation |
|---|---|---|
| `/api/auth/password/login` | `200` | Login accepted |
| `POST /api/auth/verify` | `200` | iOS now uses POST and accepts optional `newToken` |
| `/api/member/profile` | `200` | iOS now uses this to restore full current user |
| `/api/subscriptions/member/subscription` | `200` | Subscription screen opens and shows active monthly subscription |
| `/api/subscriptions/member/subscription/payments` | `200` | Statement screen opens; summary renders, but payment-list area is empty |
| `/api/initiatives` | `200` | Initiatives screen opens with empty state |
| `/api/news` | `200` | News list and detail screen open |
| `/api/occasions` | `200` | Events screen opens with empty state |
| `/api/diyas` | `200` | Diyas screen opens with empty state |
| `/api/member/notifications` | `200` | Notifications screen opens with empty state |
| `/api/tree/branches` | `200` | iOS family branch list mapping corrected |
| `/api/family-tree/my-branch` | `200` | My family tree screen opens with member tree controls |
| `/api/member-statement` | `404` | Legacy root path remains absent and is no longer used by iOS |
| `/api/notifications` | `403` | Admin/financial route remains forbidden for member tokens and is no longer used by iOS |

Interpretation:

- The production backend is capable of serving the main member resources with a valid fresh token.
- The earlier verify mismatch was method-based: backend exposes `POST /api/auth/verify`, not GET.
- Statement and notifications were endpoint-mapping issues in iOS and have been aligned to existing backend routes.
- Detailed family-tree traversal remains a separate mapping/backend behavior issue.
- Manual native UI traversal is now complete for the session/auth sprint scope: dashboard, subscriptions, initiatives, news, events, statement, diyas, notifications, profile, member card, family tree, contacts, notification settings, requests, loan detail, marriage support, edit profile, change password, and about app.
- No payment, profile save, password change, notification preference change, request creation, family-tree mutation, logout, external call/QR, or account deletion action was performed.

## Backend Controller-Service Ownership Matrix

This section maps the operational owner files observed in source. It is intended as the handoff map for future debugging and feature verification.

| Workflow | Mounted API surface | Route file | Controller file | Service/helper files observed | Primary tables/views observed |
|---|---|---|---|---|---|
| Admin authentication | `/api/auth/login`, `/api/auth/verify`, `/api/auth/refresh`, `/api/auth/logout` | `src/routes/auth.js` | inline route handlers and member login handler | JWT, bcrypt, auth middleware | members/users auth fields, refresh_tokens |
| Member password login and reset | `/api/auth/password/login`, `/check-password`, `/request-otp`, `/verify-otp`, `/reset-password`, `/create-password`, Face ID endpoints | `src/routes/passwordAuth.routes.js` | `src/controllers/passwordAuth.controller.js` | `whatsappOtpService.js`, password auth middleware, token helpers | members, password_reset_tokens, security_audit_log |
| Member CRUD and onboarding | `/api/members`, `/api/members/admin/import`, `/api/members/verify-token/:token`, `/api/members/complete-profile/:token`, `/api/members/mobile/profile` | `src/routes/members.js` | `src/controllers/membersController.js`, `memberRegistrationController.js`, `memberImportController.js` | validation, upload/storage helpers | members, member_registration_tokens, excel_import_batches |
| Member self-service profile | `/api/member/profile`, `/api/member/balance`, `/api/member/payments`, `/api/member/notifications` | `src/routes/member.js` | `src/controllers/memberController.js`, `notificationController.js` | direct database service | members, payments, notifications, notification_reads |
| Subscriptions | `/api/subscriptions/plans`, `/member/subscription`, `/member/subscription/payments`, `/admin/subscriptions*` | `src/routes/subscriptionRoutes.js` | `src/controllers/subscriptionController.js` | database transaction client, notification inserts | subscription_plans, subscriptions, v_subscription_overview, payments, notifications, members |
| Admin payments and approval queue | `/api/payments`, `/api/payments/pending`, `/api/payments/:id/status`, `/api/payments/:id/process`, `/api/payments/receipt/:paymentId` | `src/routes/payments.js` | `src/controllers/paymentsController.js` | `PaymentProcessingService`, `FinancialAnalyticsService`, `ReceiptService`, payment validators | payments, subscriptions, members |
| Mobile manual payment and receipt upload | `/api/payments/mobile/subscription`, `/mobile/diya`, `/mobile/initiative`, `/mobile/for-member`, `/mobile/upload-receipt*` | `src/routes/payments.js` | `src/controllers/paymentsController.js` | dynamic amount validator, multer upload, document metadata logic | payments, documents_metadata, subscriptions, members |
| Production Moyasar gateway | `/api/payments/gateway/session`, `/api/payments/gateway/session/:paymentId/verify`, `/api/payments/gateway/moyasar/webhook` | production `src/routes/payments.js` | production `src/controllers/paymentGatewayController.js` | production `src/services/moyasarService.js` | payments gateway columns |
| Bank transfer / pay-on-behalf | `/api/bank-transfers`, `/my-requests`, `/:id/approve`, `/:id/reject` | `src/routes/bankTransfers.js` | `src/controllers/bankTransfersController.js` | `bankTransferService.js`, multer receipt upload | bank_transfer_requests, payments |
| Fund balance | `/api/fund/balance`, `/breakdown`, `/snapshot`, `/snapshots` | `src/routes/fundBalance.routes.js` | `src/controllers/fundBalanceController.js` | database transaction client | vw_fund_balance, fund_balance_snapshots, payments, expenses |
| Expenses and categories | `/api/expenses`, `/api/expenses/:expenseId/approval`, `/api/expense-categories` | `src/routes/expenses.js`, `expenseCategories.js` | `expensesController.js`, `expenseCategoriesController.js` | upload/storage helpers, financial access middleware | expenses, expense_categories, financial_audit_trail |
| Diyas | `/api/diyas`, `/api/diyas/:id/status`, transfer-to-expense endpoints, `/api/diya/dashboard` | `src/routes/diyas.js`, `diyaDashboard.js` | `src/controllers/diyasController.js` and inline dashboard handlers | financial role middleware | activities, financial_contributions, payments, expenses, members |
| Initiatives | `/api/initiatives`, `/api/initiatives/:id/contribute`, `/api/initiatives-enhanced/*` | `initiatives.js`, `initiativesEnhanced.js` | `src/controllers/initiativesController.js` and inline enhanced handlers | notification/payment helpers | activities, activity_contributions, initiatives, initiative_donations, members |
| Notifications | `/api/notifications`, `/api/notifications/member/:memberId`, `/api/notifications/push/register`, `/send`, `/broadcast` | `notifications.js`, `push-notifications.routes.js`, `deviceTokenRoutes.js` | `notificationsController.js`, `push-notifications.controller.js`, `deviceTokenController.js` | Firebase push service, device token normalization | notifications, notification_logs, device_tokens, members |
| Family tree | `/api/family-tree/*`, `/api/tree/*` | `familyTree.js`, `family-tree.routes.js` | inline route handlers, `family-tree.controller.js` | tree query/generator helpers | members, family_relationships, family_tree, family_branches |
| Member statements and reports | `/api/member-statement/search`, `/member/:memberId`, `/all-balances`, `/api/statements/*` | `memberStatementRoutes.js`, `statementRoutes.js` | `memberStatementController.js`, `statementController.js` | report query helpers, database views/functions | members, payments, payments_yearly, subscription data |
| Loans | `/api/loans/*`, `/api/admin/loans/*`, `/api/brouj/loans/*` | `src/routes/loans.js` | `loansController.js`, `adminLoansController.js` | `loanService.js`, `statusHistoryService.js`, multer documents | loan_requests, loan_request_documents, loan_request_status_history, expenses |
| Marriage support | `/api/marriage-support/*`, `/api/admin/marriage-support/*` | `src/routes/marriageSupport.js` | `marriageSupportController.js`, `adminMarriageSupportController.js` | `marriageSupportService.js`, `marriageSupportPdf.js`, `statusHistoryService.js` | marriage_support_requests, marriage_support_signatures, marriage_support_status_history, initiatives, expenses |
| Documents | `/api/documents/*` | `src/routes/documents.js` | documents controller/routes | document storage | documents_metadata, document_types, document_categories, uploaded files |
| Settings, roles, audit | `/api/settings`, `/api/multi-role`, `/api/password-management`, `/api/audit`, `/api/approvals` | settings/multi-role/password/audit/approval routes | corresponding controllers | RBAC, audit, role expiration middleware | settings, system_settings, user_role_assignments, audit_logs, approvals |

Source-derived behavior notes:

- `payments.js` documents why `/pending` is registered before `/:id`; this prevents the pending queue from being swallowed by the dynamic route.
- Mobile manual payments default to `bank_transfer` before validation, so iOS/Flutter clients do not need to send `method`.
- Receipt upload intentionally accepts any multipart field name because current iOS sends `file` while older clients sent `receipt`.
- Loan routes are intentionally split into member, fund admin, and Brouj partner routers mounted at three different prefixes.
- Marriage support has a multi-actor workflow: member request/signature, committee review/signature/witness, chairman approval, and disbursement.
- Local source still lacks the production Moyasar gateway controller/service files, so source-control drift remains the largest API documentation caveat.

## Local vs Production Drift

The local worktree currently has payment gateway feature flags in `src/config/env.js`, but does not contain:

- `src/controllers/paymentGatewayController.js`
- `src/services/moyasarService.js`
- gateway route imports in local `src/routes/payments.js`

Production does contain these files and route imports. This is a high-priority source-control drift.

## CSRF Note

Local `server.js` CSRF skip list does not include `/api/payments/gateway/`.

Production inspection showed `/api/payments/gateway/` in the skip list. Keep this aligned, or iOS POSTs may fail in environments where CSRF applies to mobile API calls.

Read-only production probe on 2026-06-12 also showed `GET /api/csrf-token` returning HTTP `500` with `Security token generation failed`. Source expects this endpoint to call `generateToken(req, res)` from `csrf-csrf`, backed by `config.csrf.secret`. Verify `CSRF_SECRET` before depending on CSRF token issuance in browser clients.

## Route Ordering Findings

- `payments.js` correctly registers `/pending` before `/:id`.
- Production gateway routes are correctly registered before generic payment `/:id`.
- `approval.routes.js` registers `/:memberId` before `/stats`, which can shadow `/stats`.
- `documents.js` registers `/:documentId` routes before `/config/categories` and `/stats/overview`, which can shadow those static routes.
- `diyaDashboard.js` has `/summary` after `/:id/...` routes; this is less risky than a direct `/:id` but should still be regression-tested.

## Production Schema Discovery

Read-only production schema inspection found these public base tables:

`activities`, `app_settings`, `audit_logs`, `balance_adjustments`, `bank_transfer_requests`, `crisis_alerts`, `crisis_responses`, `device_tokens`, `diya_case_updates`, `diya_cases`, `document_categories`, `document_types`, `documents_metadata`, `event_registrations`, `events`, `excel_import_batches`, `expense_categories`, `expenses`, `families`, `family_branches`, `family_relationships`, `family_tree`, `financial_access_logs`, `financial_audit_trail`, `financial_contributions`, `fund_balance_snapshots`, `initiative_donations`, `initiatives`, `loan_request_documents`, `loan_request_status_history`, `loan_requests`, `loan_settings`, `main_categories`, `marriage_support_requests`, `marriage_support_settings`, `marriage_support_signatures`, `marriage_support_status_history`, `member_subscriptions`, `members`, `news_announcements`, `notification_logs`, `notifications`, `occasion_registrations`, `occasions`, `password_reset_tokens`, `payments`, `permissions`, `profiles`, `push_notification_tokens`, `refresh_tokens`, `roles`, `security_audit_log`, `settings`, `sms_otp`, `sub_categories`, `subscription_plans`, `subscriptions`, `system_settings`, `temp_members`, `user_notification_preferences`, `user_role_assignments`, `user_roles`, `users`, `verification_codes`.

Important production payment columns now include:

- `payments.gateway_provider`
- `payments.gateway_payment_id`
- `payments.gateway_status`
- `payments.gateway_amount_minor`
- `payments.gateway_currency`
- `payments.gateway_verified_at`
- `payments.gateway_response`

This confirms the Moyasar migration has been applied to production.

## Confirmed Foreign-Key Relationships

| Table | Foreign key | References |
|---|---|---|
| `payments` | `payer_id`, `beneficiary_id`, `approved_by` | `members.id` |
| `payments` | `subscription_id` | `subscriptions.id` |
| `payments` | `receipt_document_id` | `documents_metadata.id` |
| `subscriptions` | `member_id`, `subscriber_id` | `members.id` |
| `member_subscriptions` | `member_id` | `members.id` |
| `bank_transfer_requests` | `member_id`, `requester_id`, `beneficiary_id` | `members.id` |
| `bank_transfer_requests` | `approved_by`, `reviewed_by` | `users.id` |
| `documents_metadata` | `document_type_id`, `category_id` | `document_types.id`, `document_categories.id` |
| `device_tokens` | `member_id` | `members.id` |
| `diya_cases` | `victim_member_id` | `members.id` |
| `diya_case_updates` | `diya_case_id` | `diya_cases.id` |
| `initiative_donations` | `initiative_id`, `member_id`, `created_by` | `initiatives.id`, `members.id`, `users.id` |
| `initiatives` | `created_by` | `users.id` |
| `loan_requests` | `member_id` | `members.id` |
| `loan_request_documents` | `loan_request_id` | `loan_requests.id` |
| `marriage_support_requests` | `member_id`, `linked_initiative_id` | `members.id`, `initiatives.id` |
| `marriage_support_signatures` | `request_id` | `marriage_support_requests.id` |
| `family_relationships` | `member_id`, `related_member_id` | `members.id` |
| `family_tree` | `member_id`, `parent_id` | `members.id` |
| `family_branches` | `parent_branch_id` | `family_branches.id` |
| `fund_balance_snapshots` | `created_by` | `users.id` |
| `notifications` | `user_id` | `users.id` |
| `user_notification_preferences` | `member_id` | `members.id` |
