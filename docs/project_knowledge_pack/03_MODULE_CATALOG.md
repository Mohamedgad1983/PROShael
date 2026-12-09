# Module Catalog

Status values:

- Active: route/component/source is present and wired into the main app or server.
- Partial: source exists but reachability, tests, or production readiness are incomplete or uncertain.
- Legacy/Compatibility: retained for older clients, migrations, or naming compatibility.
- UNKNOWN: not enough evidence in the workspace.

## Backend Modules

| Module | Purpose | Status | Dependencies | Important files |
| --- | --- | --- | --- | --- |
| Server/API composition | Express app, middleware, route mounts, health endpoint | Active | Express, CORS, Helmet, rate limiter, CSRF, JWT | `alshuail-backend/server.js`, `alshuail-backend/src/app.js` |
| Environment config | Centralized env parsing, feature flags, service config | Active | dotenv, winston, crypto | `alshuail-backend/src/config/env.js`, `alshuail-backend/.env.example` |
| Database access | PostgreSQL direct pool with Supabase-compatible query builder | Active | `pg` | `alshuail-backend/src/config/database.js`, `alshuail-backend/src/config/pgQueryBuilder.js`, `alshuail-backend/src/services/database.js` |
| Authentication | JWT, admin/member auth, OTP/password flows | Active | jsonwebtoken, bcrypt, Ultramsg/Twilio for OTP | `alshuail-backend/src/routes/auth.js`, `alshuail-backend/src/routes/otp.routes.js`, `alshuail-backend/src/routes/passwordAuth.routes.js`, `alshuail-backend/src/controllers/passwordAuth.controller.js` |
| Authorization/RBAC | Role checks, permission checks, time-based role support | Active | JWT, DB functions | `alshuail-backend/src/middleware/rbacMiddleware.js`, `alshuail-backend/src/middleware/roleExpiration.js`, `alshuail-backend/src/routes/multiRoleManagement.js`, `alshuail-backend/src/database/rbac-schema.sql` |
| CSRF/security middleware | Double-submit CSRF token, security headers, rate limiting | Active | csrf-csrf, cookie-parser, helmet | `alshuail-backend/src/middleware/csrf.js`, `alshuail-backend/src/middleware/securityHeaders.js`, `alshuail-backend/src/middleware/rateLimiter.js` |
| Members | Member CRUD, import, registration, suspension, profile/mobile endpoints | Active | PostgreSQL, validation helpers | `alshuail-backend/src/routes/members.js`, `alshuail-backend/src/routes/member.js`, `alshuail-backend/src/controllers/membersController.js`, `alshuail-backend/src/controllers/memberSuspensionController.js` |
| Social security onboarding | Captures member social-security status and national ID upload | Active | Multer/local documents | `alshuail-backend/src/routes/socialSecurity.js`, `alshuail-backend/migrations/20260427_add_social_security_fields.sql` |
| Family tree | Branch/tree data, relationships, enhanced tree generation | Active | tree utilities, PostgreSQL | `alshuail-backend/src/routes/familyTree.js`, `alshuail-backend/src/routes/family-tree.routes.js`, `alshuail-backend/src/controllers/family-tree.controller.js`, `alshuail-backend/src/utils/tree-generator.js` |
| Subscriptions | Subscription plans, member subscription status, admin payment recording | Active | payment/member data | `alshuail-backend/src/routes/subscriptionRoutes.js`, `alshuail-backend/src/controllers/subscriptionController.js` |
| Payments | Admin payments, mobile payment intent records, receipt upload, pending approval queue | Active | Multer, payment validator, receipt service | `alshuail-backend/src/routes/payments.js`, `alshuail-backend/src/controllers/paymentsController.js`, `alshuail-backend/src/services/paymentProcessingService.js` |
| Payment approvals | Pending mobile payment review/approval fields | Active | payments table, admin UI | `alshuail-admin-arabic/src/services/paymentApproval.service.ts`, `alshuail-admin-arabic/src/components/PaymentApprovals/PaymentApprovalQueue.tsx` |
| Bank transfers | Pay-on-behalf/bank transfer request workflow with receipt upload | Active | Multer, members/users tables | `alshuail-backend/src/routes/bankTransfers.js`, `alshuail-backend/src/controllers/bankTransfersController.js`, `alshuail-backend/migrations/create_bank_transfer_requests.sql` |
| Fund balance | Balance view, breakdown, bank reconciliation snapshots | Active | PostgreSQL view/snapshots | `alshuail-backend/src/routes/fundBalance.routes.js`, `alshuail-backend/src/controllers/fundBalanceController.js`, `database/migrations/001_fund_balance_schema.sql` |
| Balance adjustments | Manual member balance correction with audit trail | Active | audit/payment/member data | `alshuail-backend/src/routes/balanceAdjustments.js`, `alshuail-backend/src/controllers/balanceAdjustmentController.js` |
| Expenses | Expense CRUD/status/category tracking | Active | expense categories, reports | `alshuail-backend/src/routes/expenses.js`, `alshuail-backend/src/routes/expenseCategories.js`, `alshuail-backend/src/controllers/expensesController.js` |
| Financial reports/statements | Financial reports and member statements | Active | PDF/Excel/report services | `alshuail-backend/src/routes/financialReports.js`, `alshuail-backend/src/routes/statementRoutes.js`, `alshuail-backend/src/routes/memberStatementRoutes.js` |
| Documents | Member document metadata, local storage, document URLs | Active | Multer, local filesystem, PostgreSQL | `alshuail-backend/src/routes/documents.js`, `alshuail-backend/src/config/documentStorage.js`, `alshuail-backend/migrations/create-documents-metadata-table.sql` |
| Receipts | Receipt PDF generation and access | Active | PDFKit, local uploads | `alshuail-backend/src/routes/receipts.js`, `alshuail-backend/src/services/receiptService.js` |
| Notifications | In-app notifications, logs, push routes, device token registration | Active | Firebase, device_tokens | `alshuail-backend/src/routes/notifications.js`, `alshuail-backend/src/routes/push-notifications.routes.js`, `alshuail-backend/src/routes/deviceTokenRoutes.js`, `alshuail-backend/src/services/notificationService.js` |
| WhatsApp messaging | OTP and WhatsApp notifications | Active if credentials configured | Ultramsg, Twilio | `alshuail-backend/src/services/ultramsgService.js`, `alshuail-backend/src/services/twilioService.js`, `alshuail-backend/src/services/whatsappOtpService.js` |
| Initiatives | Fundraising/project campaigns and contributions | Active | payments, members | `alshuail-backend/src/routes/initiatives.js`, `alshuail-backend/src/routes/initiativesEnhanced.js`, `alshuail-backend/src/controllers/initiativesController.js` |
| Diyas | Blood-money case management and dashboard | Active | payments/expenses/fund balance | `alshuail-backend/src/routes/diyas.js`, `alshuail-backend/src/routes/diyaDashboard.js`, `alshuail-backend/src/controllers/diyasController.js` |
| Occasions/news | Events, occasions, news/announcements | Active | notifications/uploads | `alshuail-backend/src/routes/occasions.js`, `alshuail-backend/src/routes/news.js`, `alshuail-backend/src/controllers/occasionsController.js` |
| Crisis | Crisis alerts/responses | Active route/source; UI reachability uncertain | members, notifications | `alshuail-backend/src/routes/crisis.js`, `alshuail-backend/src/controllers/crisisController.js`, `alshuail-backend/migrations/20250112_add_crisis_tables.sql` |
| Member monitoring | Wellness/member monitoring dashboard APIs | Active route/source; primary menu reachability uncertain | members/payments/notifications | `alshuail-backend/src/routes/memberMonitoring.js`, `alshuail-backend/src/controllers/memberMonitoringController.js`, `alshuail-backend/src/services/memberMonitoringQueryService.js` |
| Loans | Refundable loan request workflow for members, fund admins, Brouj partner | Active | members, documents, status history, notifications | `alshuail-backend/src/routes/loans.js`, `alshuail-backend/src/controllers/loansController.js`, `alshuail-backend/src/controllers/adminLoansController.js`, `alshuail-backend/src/services/loanService.js`, `alshuail-backend/migrations/20260427_loan_request_system.sql` |
| Marriage support | Marriage-support request, initiative linking, signatures, chairman approval | Active | initiatives, PDFs, status history | `alshuail-backend/src/routes/marriageSupport.js`, `alshuail-backend/src/controllers/marriageSupportController.js`, `alshuail-backend/src/controllers/adminMarriageSupportController.js`, `alshuail-backend/src/services/marriageSupportService.js`, `alshuail-backend/migrations/20260501_marriage_support_system.sql` |
| Settings | System, appearance, language, notification settings | Active | system_settings/users JSONB columns | `alshuail-backend/src/routes/settings.js`, `alshuail-backend/migrations/20250201_create_system_settings_table.sql`, `alshuail-backend/migrations/20251113_add_appearance_settings.sql` |
| Audit | Admin/action audit logging | Active | users/members | `alshuail-backend/src/routes/audit.routes.js`, `alshuail-backend/src/controllers/audit.controller.js`, `alshuail-backend/src/utils/audit-logger.js` |
| Payment gateway | Gateway config placeholders and validators | Partial | feature flags, validators | `alshuail-backend/src/config/env.js`, `alshuail-backend/__tests__/unit/config/paymentGatewayConfig.test.js`, `alshuail-backend/src/middleware/payment-validator.js` |

## Admin Frontend Modules

| Module | Purpose | Status | Dependencies | Important files |
| --- | --- | --- | --- | --- |
| App shell/router | Admin/mobile route registration, auth providers | Active | React Router, contexts | `alshuail-admin-arabic/src/App.tsx` |
| Styled dashboard | Main admin navigation and section rendering | Active | Heroicons, chart components, feature components | `alshuail-admin-arabic/src/components/StyledDashboard.tsx` |
| Auth | Admin/mobile login and route guards | Active | localStorage JWT, API auth | `alshuail-admin-arabic/src/components/Auth/`, `alshuail-admin-arabic/src/utils/RouteGuard.jsx`, `alshuail-admin-arabic/src/contexts/AuthContext.js` |
| Members | Member CRUD/import/export/registration UI | Active | member service, forms | `alshuail-admin-arabic/src/components/Members/` |
| Payments/subscriptions | Payment tracking, approvals, subscription dashboard | Active | payment/subscription services | `alshuail-admin-arabic/src/components/Payments/`, `alshuail-admin-arabic/src/components/PaymentApprovals/`, `alshuail-admin-arabic/src/components/Subscriptions/` |
| Fund/bank transfer UI | Bank transfer request review and reconciliation widgets | Active | backend fund/bank APIs | `alshuail-admin-arabic/src/components/Payments/BankTransferRequests.tsx`, `alshuail-admin-arabic/src/components/BankReconciliationModal.tsx`, `alshuail-admin-arabic/src/components/FundBalanceCard.tsx` |
| Loans/marriage support UI | Admin workflow screens for new request systems | Active | backend loan/marriage routes | `alshuail-admin-arabic/src/pages/admin/LoanRequestsList.tsx`, `alshuail-admin-arabic/src/pages/admin/MarriageSupportList.tsx` |
| Family tree | Family tree admin visualization | Active | D3/react-d3-tree | `alshuail-admin-arabic/src/components/FamilyTree/`, `alshuail-admin-arabic/src/pages/admin/FullFamilyTree.tsx` |
| Initiatives/diyas/occasions/news | Fundraising, diyas, events, announcements | Active | content APIs | `alshuail-admin-arabic/src/components/Initiatives/`, `alshuail-admin-arabic/src/components/Diyas/`, `alshuail-admin-arabic/src/components/Occasions/`, `alshuail-admin-arabic/src/pages/admin/NewsManagement.tsx` |
| Reports/statements | Reporting, statements, exports | Active | jsPDF/xlsx/chart libs | `alshuail-admin-arabic/src/components/Reports/`, `alshuail-admin-arabic/src/components/Statements/`, `alshuail-admin-arabic/src/components/MemberStatement/` |
| Documents | Document management/member documents | Active | document APIs | `alshuail-admin-arabic/src/components/Documents/` |
| Settings/access control | Settings, appearance/language/notifications/user access | Active | settings APIs, RBAC | `alshuail-admin-arabic/src/components/Settings/`, `alshuail-admin-arabic/src/features/access-control/` |
| Crisis/member monitoring | Specialized dashboards/components exist | Partial | backend routes | `alshuail-admin-arabic/src/components/Crisis/`, `alshuail-admin-arabic/src/components/MemberMonitoring/` |

## Mobile PWA Modules

| Module | Purpose | Status | Dependencies | Important files |
| --- | --- | --- | --- | --- |
| App/auth shell | Protected routing, auth state, forced password change | Active | React Router | `alshuail-mobile/src/App.jsx` |
| API client/cache | Axios API client and TTL cache context | Active | Axios, localStorage | `alshuail-mobile/src/utils/api.js`, `alshuail-mobile/src/contexts/DataCacheContext.jsx` |
| Login/password | OTP/password login and change-password flow | Active | auth service | `alshuail-mobile/src/pages/Login.jsx`, `alshuail-mobile/src/pages/ChangePassword.jsx`, `alshuail-mobile/src/services/authService.js` |
| Member dashboard/profile/card | Member self-service views | Active | member service | `alshuail-mobile/src/pages/Dashboard.jsx`, `alshuail-mobile/src/pages/Profile.jsx`, `alshuail-mobile/src/pages/MemberCard.jsx` |
| Payments | Payment center, subscription/diya/initiative/bank-transfer pages, history | Active | payment service | `alshuail-mobile/src/pages/PaymentCenter.jsx`, `alshuail-mobile/src/pages/BankTransferPayment.jsx`, `alshuail-mobile/src/services/paymentService.js` |
| Content/family | Family tree, news, initiatives, events | Active | content services | `alshuail-mobile/src/pages/FamilyTree.jsx`, `alshuail-mobile/src/pages/News.jsx`, `alshuail-mobile/src/pages/Initiatives.jsx`, `alshuail-mobile/src/pages/Events.jsx` |
| Notifications | Notification list/settings/push prompt | Active | Firebase client | `alshuail-mobile/src/pages/Notifications.jsx`, `alshuail-mobile/src/services/pushNotificationService.js`, `alshuail-mobile/src/components/NotificationPrompt.jsx` |

## Native Client Modules

| Module | Purpose | Status | Dependencies | Important files |
| --- | --- | --- | --- | --- |
| Flutter app | Native mobile app with auth, dashboard, payments, family, profile, settings | Partial | Flutter, Dio, Provider, Riverpod, Firebase | `alshuail-flutter/lib/`, `alshuail-flutter/pubspec.yaml` |
| Flutter router/API | Route map and API base URL | Active source; tests failing | GoRouter, API config | `alshuail-flutter/lib/config/app_router.dart`, `alshuail-flutter/lib/config/api_config.dart` |
| SwiftUI iOS app | Native iOS app with auth, dashboard, payment, requests, profile | Partial | SwiftUI, custom network layer | `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/` |
| iOS App Store assets/docs | Screenshots and reviewer notes | Active documentation/assets | App Store Connect process | `AlShuailFund/AppStore_Screenshots/`, `docs/ios/` |
