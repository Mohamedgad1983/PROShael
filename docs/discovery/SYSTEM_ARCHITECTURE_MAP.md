# System Architecture Map

Date: 2026-06-12

## Components

| Component | Stack | Runtime |
|---|---|---|
| Backend API | Node.js / Express / PostgreSQL | VPS, PM2, Nginx reverse proxy |
| Admin Dashboard | React / TypeScript / CRACO | Cloudflare Pages |
| Mobile PWA | React / Vite | Exists in codebase/platform history; not current member payment channel |
| iOS App | SwiftUI / MVVM / MoyasarSdk | iOS App Store target |
| Flutter App | Flutter / Dart | Native mobile |
| Database | PostgreSQL | VPS |
| Payments | Moyasar | Live dashboard + backend webhook |
| Push | Firebase Cloud Messaging | Backend + clients |

## High-Level Data Flow

Operational scope note: for member online payment, the active client is the iOS app only. The Mobile PWA is shown as an existing system component, not as the current payment rollout channel.

```mermaid
flowchart LR
  Admin["Admin Dashboard"] --> API["Express API"]
  PWA["Mobile PWA (not current payment channel)"] -.-> API
  IOS["iOS SwiftUI App"] --> API
  Flutter["Flutter App"] --> API
  API --> DB["PostgreSQL"]
  API --> FCM["Firebase"]
  IOS --> Moyasar["Moyasar SDK/API"]
  Moyasar --> Webhook["/api/payments/gateway/moyasar/webhook"]
  Webhook --> API
```

## Payment Gateway Architecture

```mermaid
sequenceDiagram
  participant Member as iOS Member
  participant API as Backend API
  participant DB as PostgreSQL
  participant Moyasar as Moyasar
  participant Admin as Admin Dashboard

  Member->>API: POST /api/payments/gateway/session
  API->>DB: Insert pending payment
  API-->>Member: publishable key + local payment id + amount_minor
  Member->>Moyasar: CreditCardView payment
  Moyasar-->>Member: payment result
  Member->>API: POST /api/payments/gateway/session/{id}/verify
  API->>Moyasar: Fetch payment with secret key
  API->>DB: Update status/method/gateway response
  Moyasar->>API: Webhook event
  API->>DB: Update/confirm payment
  Admin->>API: View payments/reports/statements
```

## Security Boundaries

- Publishable Moyasar key is returned to iOS.
- Secret Moyasar key remains server-side.
- Webhook secret is stored server-side and checked against incoming payload.
- Member payment session creation requires authenticated `member` role.
- Admin payment surfaces require finance/admin roles.
- Global backend security stack includes Helmet, CORS allowlist, API rate limiting, bearer-token auth, route-level RBAC, and CSRF validation for non-GET `/api/*` requests.
- Static upload access is exposed at both `/uploads` and `/api/uploads`; authorization around generated file URLs should be tested for sensitive document categories.

## Backend Request Pipeline

```mermaid
flowchart LR
  Request["HTTP Request"] --> Nginx["Nginx / VPS proxy"]
  Nginx --> Express["Express server.js"]
  Express --> Static["Static uploads /uploads and /api/uploads"]
  Express --> Security["Helmet + CORS + rate limit + parsers"]
  Security --> AuthRoutes["/api/auth before CSRF validation"]
  Security --> CSRF["CSRF token routes + CSRF validation"]
  CSRF --> Routes["Domain route mounts"]
  Routes --> Auth["authenticate / requireRole / authorize"]
  Auth --> Controllers["Controllers"]
  Controllers --> Services["Services / helpers"]
  Services --> DB["PostgreSQL"]
```

Important pipeline observations:

- `/api/auth` is mounted before CSRF validation.
- GET requests bypass CSRF validation.
- Local source does not skip `/api/payments/gateway/` for CSRF; production does.
- Several routes use `requireRole` directly, which verifies JWT internally instead of requiring a separate `authenticate` middleware first.
- Upload endpoints use route-specific multer rules with 5 MB or 10 MB limits depending on workflow.

## Deployment Reality

The production gateway code currently exists on the VPS and is ahead of GitHub `origin/main`. This architecture is operational but fragile until source control is reconciled.

## Backend Architecture Ownership

| Domain | Entry routes | Implementation owners | Data ownership |
|---|---|---|---|
| Auth | `/api/auth`, `/api/auth/password`, `/api/otp` | `auth.js`, `passwordAuth.controller.js`, OTP/password services | members/users auth fields, password reset tokens, security audit |
| Payments | `/api/payments`, production `/api/payments/gateway/*` | `paymentsController.js`, production `paymentGatewayController.js`, `PaymentProcessingService`, `moyasarService.js` | payments, subscriptions, documents metadata |
| Finance | `/api/subscriptions`, `/api/bank-transfers`, `/api/expenses`, `/api/fund`, `/api/reports` | subscription, bank transfer, expense, fund balance controllers/services | subscriptions, bank transfer requests, expenses, fund snapshots |
| Member operations | `/api/members`, `/api/member`, `/api/member-statement`, `/api/statements` | member/member-statement/statement controllers | members, payments, payments_yearly, balances |
| Community | `/api/initiatives`, `/api/initiatives-enhanced`, `/api/diyas`, `/api/diya`, `/api/occasions`, `/api/news` | initiative/diya/occasion/news controllers and inline enhanced routes | activities, contributions, initiatives, diya records, news/events |
| Requests | `/api/loans`, `/api/admin/loans`, `/api/brouj/loans`, `/api/marriage-support`, `/api/admin/marriage-support` | loan and marriage support routers/controllers/services | loan requests/documents/history, marriage requests/signatures/history |
| Notifications | `/api/notifications`, `/api/notifications/push`, `/api/device-tokens` | notification, push, and device-token controllers | notifications, notification logs, device tokens |
| Governance | `/api/settings`, `/api/multi-role`, `/api/password-management`, `/api/audit`, `/api/approvals` | settings, role, password management, audit, approval routes/controllers | settings, roles, audit logs, approval records |

## Main Architectural Risks

- iOS is the only active member payment client for this phase; any PWA payment behavior should be treated as out of current scope unless the owner reactivates it.
- Production contains gateway code not present locally.
- Admin and reports need explicit verification for gateway-created payments.
- First-run iOS notification prompt appears before a clean login experience.

## Admin Architecture

```mermaid
flowchart TD
  Login["/login Admin Login"] --> Auth["AuthProvider / localStorage token"]
  Auth --> Shell["StyledDashboard"]
  Shell --> Management["Management Menu"]
  Shell --> Finance["Financial Menu"]
  Management --> Members["Members / Monitoring / Tree / Docs / News / Notifications / Settings"]
  Finance --> Payments["Subscriptions / Payments / Approvals / Transfers / Expenses / Reports"]
  Payments --> API["apiService / axios / fetch"]
  Members --> API
  API --> Backend["Express API"]
```

## iOS Architecture

```mermaid
flowchart TD
  App["AlShuailFundApp"] --> Splash["Splash"]
  Splash --> State["AppState"]
  State -->|authenticated| Tabs["MainTabView"]
  State -->|unauthenticated| Login["LoginView"]
  Tabs --> Dashboard["DashboardView"]
  Tabs --> Subs["SubscriptionsView"]
  Tabs --> Notifications["NotificationsView"]
  Tabs --> Profile["ProfileView"]
  Dashboard --> Requests["RequestsHub / Loans / Marriage"]
  Subs --> Payment["PaymentFlowView"]
  Payment --> Moyasar["MoyasarSdk CreditCardView"]
  Payment --> Network["NetworkManager"]
  Network --> API["api.alshailfund.com"]
```

## Database Relationship Map

```mermaid
erDiagram
  family_branches ||--o{ family_branches : parent
  members ||--o{ payments : payer
  members ||--o{ payments : beneficiary
  members ||--o{ subscriptions : owns
  subscriptions ||--o{ payments : paid_by
  payments ||--o{ documents_metadata : receipt
  members ||--o{ bank_transfer_requests : submits
  initiatives ||--o{ payments : contributions
  diyas ||--o{ payments : contributions
  members ||--o{ notifications : receives
  members ||--o{ device_tokens : registers
  members ||--o{ audit_logs : actor
  expenses }o--|| expense_categories : categorizes
```

Confirmed production foreign keys do not currently show a direct `members.family_branch_id -> family_branches.id` constraint, even though the column exists. Family branch membership is therefore partly convention/application-level unless enforced elsewhere.

## Production Schema Clusters

| Cluster | Tables |
|---|---|
| Identity/auth | `members`, `users`, `roles`, `user_roles`, `user_role_assignments`, `permissions`, `refresh_tokens`, `password_reset_tokens`, `verification_codes`, `sms_otp` |
| Payments/subscriptions | `payments`, `subscriptions`, `member_subscriptions`, `subscription_plans`, `bank_transfer_requests`, `fund_balance_snapshots`, `balance_adjustments` |
| Documents/uploads | `documents_metadata`, `document_types`, `document_categories` |
| Family tree | `family_branches`, `family_relationships`, `family_tree`, `families` |
| Content/community | `news_announcements`, `notifications`, `notification_logs`, `device_tokens`, `push_notification_tokens`, `events`, `occasions`, `occasion_registrations`, `event_registrations` |
| Financial programs | `initiatives`, `initiative_donations`, `diya_cases`, `diya_case_updates`, `expenses`, `expense_categories` |
| Requests/support | `loan_requests`, `loan_request_documents`, `loan_request_status_history`, `loan_settings`, `marriage_support_requests`, `marriage_support_signatures`, `marriage_support_status_history`, `marriage_support_settings` |
| Audit/security | `audit_logs`, `security_audit_log`, `financial_access_logs`, `financial_audit_trail` |
