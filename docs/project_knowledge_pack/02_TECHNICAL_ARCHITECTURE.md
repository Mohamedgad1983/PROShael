# Technical Architecture

## Frontend Stack

### Admin Dashboard

- Path: `alshuail-admin-arabic/`
- Framework: React 19 with TypeScript.
- Build tool: CRACO / Create React App (`alshuail-admin-arabic/package.json`).
- Styling: Tailwind CSS, custom CSS, Arabic RTL styles.
- Routing: `react-router-dom` v7, configured in `alshuail-admin-arabic/src/App.tsx`.
- UI/charts/export dependencies include Heroicons, Lucide, Framer Motion, Chart.js, Recharts, jsPDF, xlsx-populate.
- Primary deploy target: Cloudflare Pages, from `.github/workflows/cloudflare-pages-deploy.yml`.

### Mobile PWA

- Path: `alshuail-mobile/`
- Framework: React 18 with Vite.
- PWA plugin: `vite-plugin-pwa`.
- API client: Axios in `alshuail-mobile/src/utils/api.js`.
- Firebase client package present for FCM.
- Routes configured in `alshuail-mobile/src/App.jsx`.

### Flutter App

- Path: `alshuail-flutter/`
- Framework: Flutter, Dart SDK constraint `>=3.0.0 <4.0.0`.
- State: Provider and Riverpod.
- Navigation: GoRouter in `alshuail-flutter/lib/config/app_router.dart`.
- API base URL: `https://api.alshailfund.com/api` in `alshuail-flutter/lib/config/api_config.dart`.

### Native iOS App

- Path: `AlShuailFund/`
- Framework: SwiftUI with MVVM-style folders.
- API base URL: `https://api.alshailfund.com` in `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Core/Network/APIEndpoint.swift`.
- App Store metadata/docs exist in `docs/ios/` and `AlShuailFund/AppStore_Screenshots/`.

## Backend Stack

- Path: `alshuail-backend/`
- Runtime: Node.js, ES modules.
- Framework: Express 4.
- Entry point: `alshuail-backend/server.js`.
- Config: `alshuail-backend/src/config/env.js`.
- Database access: direct PostgreSQL via `pg`, wrapped in a Supabase-compatible query builder at `alshuail-backend/src/config/pgQueryBuilder.js`.
- Security middleware: Helmet, CORS, express-rate-limit, CSRF double-submit cookie, JWT, RBAC.
- File uploads: Multer memory storage, local filesystem storage through `alshuail-backend/src/config/documentStorage.js`.
- PDF/reporting: PDFKit, pdfkit-table, canvas, ExcelJS.
- Logging: Winston in `alshuail-backend/src/utils/logger.js`.

## Database

- Engine: PostgreSQL.
- Production target in docs/config: VPS/self-hosted PostgreSQL, commonly referenced as PostgreSQL 15.
- Primary connection: `DATABASE_URL` preferred in `alshuail-backend/src/config/env.js`.
- Fallback individual DB variables: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`.
- Root migration: `database/migrations/001_fund_balance_schema.sql`.
- Backend migrations: `alshuail-backend/migrations/`.

## APIs

The backend mounts many route modules under `/api` in `alshuail-backend/server.js`.

Major route groups include:

- Auth: `/api/auth`, `/api/auth/password`, `/api/otp`
- Members/profile: `/api/members`, `/api/member`, `/api/user/profile`
- Payments/subscriptions: `/api/payments`, `/api/subscriptions`, `/api/bank-transfers`, `/api/balance-adjustments`
- Finance/reports/fund: `/api/reports`, `/api/statements`, `/api/member-statement`, `/api/fund`, `/api/analytics`
- Family/content: `/api/family-tree`, `/api/tree`, `/api/news`, `/api/occasions`, `/api/initiatives`, `/api/initiatives-enhanced`
- Workflows: `/api/diyas`, `/api/diya`, `/api/crisis`, `/api/loans`, `/api/admin/loans`, `/api/brouj/loans`, `/api/marriage-support`, `/api/admin/marriage-support`
- Admin/security: `/api/admin`, `/api/approvals`, `/api/audit`, `/api/multi-role`, `/api/password-management`, `/api/rbac`
- Notifications: `/api/notifications`, `/api/notifications/push`, `/api/device-tokens`
- Documents/receipts: `/api/documents`, `/api/receipts`

## Authentication

Evidence files:

- `alshuail-backend/src/middleware/auth.js`
- `alshuail-backend/src/middleware/rbacMiddleware.js`
- `alshuail-backend/src/routes/passwordAuth.routes.js`
- `alshuail-backend/src/routes/otp.routes.js`
- `alshuail-backend/src/config/env.js`

Supported flows:

- Admin login through `/api/auth/login`.
- Member password login through `/api/auth/password/login`.
- WhatsApp OTP through `/api/otp/*` and password reset OTP routes.
- JWT bearer tokens on protected API requests.
- Admin token TTL default: `7d`.
- Member token TTL default: `30d`.
- CSRF validation applied to state-changing `/api` routes, with explicit skip list in `server.js`.

## Authorization

Roles are defined in `alshuail-backend/src/middleware/rbacMiddleware.js`.

Verified roles include:

- `super_admin`
- `admin`
- `financial_manager`
- `family_tree_manager`
- `viewer`
- `brouj_partner`
- `marriage_committee_chair`
- `committee_witness`
- `member` appears in JWT/member flows.

There is also a time-based role-expiration system in:

- `alshuail-backend/src/middleware/roleExpiration.js`
- `alshuail-backend/migrations/20250201_multi_role_time_based_system.sql`

## Hosting

Verified from files:

- Admin: Cloudflare Pages via `.github/workflows/cloudflare-pages-deploy.yml` and `wrangler.toml`.
- Backend: documented as VPS/PM2 in `.github/workflows/backend-ci-cd.yml` and `server.js` startup logging.
- Mobile PWA: documented as VPS/Nginx static hosting in `README.md` and project instructions.
- Database: VPS/self-hosted PostgreSQL via direct `pg`.
- Legacy/alternate artifact: `alshuail-backend/render.yaml` still references Render and Supabase-era variables.

## External Services

- Firebase Cloud Messaging: `alshuail-backend/src/services/firebaseService.js`, `alshuail-backend/src/utils/firebase-admin.js`, `alshuail-mobile/src/services/pushNotificationService.js`.
- Ultramsg WhatsApp API: `alshuail-backend/src/services/ultramsgService.js`.
- Twilio WhatsApp: `alshuail-backend/src/services/twilioService.js`.
- Redis optional cache: `alshuail-backend/src/services/cacheService.js`, `REDIS_URL` in config.
- Cloudflare Pages: `.github/workflows/cloudflare-pages-deploy.yml`.
- Brouj partner workflow: role and routes exist for loan processing; exact external system/API integration is not implemented as a separate API client. Mark external data exchange with Brouj as UNKNOWN/manual from available source.

Payment gateway implementation status:

- Backend config has disabled-by-default payment gateway flags in `alshuail-backend/src/config/env.js`.
- Unit test confirms inert defaults in `alshuail-backend/__tests__/unit/config/paymentGatewayConfig.test.js`.
- iOS has gateway endpoint placeholders in `APIEndpoint.swift`.
- No concrete KNET/MyFatoorah/Tap service implementation was found in active backend services.

## Deployment Flow

```mermaid
flowchart TD
  Push["Push / PR"] --> BackendCI["backend-ci-cd.yml\nlint + audit + tests + Docker build check"]
  Push --> FrontendCI["frontend-ci-cd.yml\nadmin lint + type-check + tests + build"]
  Push --> Tests["tests.yml\nbackend tests/lint/build check"]
  Push --> Cloudflare["cloudflare-pages-deploy.yml\nadmin build + Cloudflare Pages publish"]
  BackendCI --> VPSNote["VPS deployment readiness note\ngit pull + npm ci + pm2 restart"]
  Cloudflare --> AdminProd["alshuail-admin Cloudflare Pages"]
  VPSNote --> APIProd["api.alshailfund.com via VPS/PM2"]
```

## Architecture Risks

- Mixed API base URLs and local ports across clients (`3001`, `5001`, `/api` suffix differences).
- Stale `render.yaml` conflicts with the current VPS/PostgreSQL direction.
- Payment gateway is represented in placeholders/config but not verified as implemented.
- Auth logic is duplicated across `auth.js`, `rbacMiddleware.js`, and route-local middleware such as `fundBalance.routes.js`.
- Some old Supabase-compatible names remain after migration to direct PostgreSQL/local storage.
