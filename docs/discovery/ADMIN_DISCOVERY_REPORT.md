# Admin Discovery Report

Date: 2026-06-12

## Scope

Read-only discovery of the Arabic admin dashboard. No admin data was changed, no login credentials were used, and no production actions were submitted.

## Review Status

The admin panel has not yet been fully reviewed as a live authenticated UI.

What is confirmed:

- The public login page renders.
- `/admin/dashboard` redirects unauthenticated users to `/login`.
- Source code maps the active admin shell, sidebar sections, components, and API/service paths.

What is not confirmed:

- Real admin login.
- Opening each sidebar section inside an authenticated session.
- Role-specific menu visibility.
- Data loading, empty states, and error states for each admin screen.
- Whether Moyasar payments appear correctly in Payments, Approvals, Reports, and Member Statements.
- Whether every visible write button actually persists to the backend.

Required resolution:

1. Use an approved admin test account.
2. Walk every sidebar section in `StyledDashboard`.
3. Capture screenshots and network/API evidence.
4. After one controlled iOS Moyasar payment, verify it in admin Payments, Reports, and Member Statement screens.

## Evidence

- Source routing: `alshuail-admin-arabic/src/App.tsx`
- Admin shell: `alshuail-admin-arabic/src/components/StyledDashboard.tsx`
- Runtime browser check: `https://alshailfund.com/login`
- Runtime protected-route check: `https://alshailfund.com/admin/dashboard`
- Browser DOM evidence: page title is `الشعيل - إدارة الأسرة | نظام إدارة شامل`, with Arabic login fields for email/password and the `تسجيل الدخول` button.

The protected route check redirected unauthenticated browser access back to `https://alshailfund.com/login`, confirming that the deployed admin shell is not publicly exposed without a session.

The browser screenshot capture command timed out twice in the in-app browser, but DOM inspection succeeded and confirmed the login page and protected-route redirect behavior.

## Runtime Browser Findings

| Check | Final URL | Visible evidence | Result |
|---|---|---|---|
| Open `/login` | `https://alshailfund.com/login` | `صندوق شعيل العنزي`, `مرحباً بك`, email input `admin@alshuail.com`, password input, `تسجيل الدخول` button | Public login page renders |
| Open `/admin/dashboard` without session | `https://alshailfund.com/login` | Same login page DOM | Protected admin route redirects to login |

This proves only the public/protected routing behavior. It does not prove authenticated menu behavior, role-specific permissions, or data-loading behavior inside the admin dashboard.

## Admin Entry Points

The admin app routes `/login` to the Arabic admin login form and `/admin/*` to `StyledDashboard`.

The login form posts to:

- Localhost: `http://localhost:3001/api/auth/login`
- Production: `https://api.alshailfund.com/api/auth/login`

The login response is expected to store:

- `isLoggedIn`
- `token`
- `user`
- `userEmail`
- `loginTime`

## Route Guard And Menu Reality

Source inspection found two different admin navigation concepts:

1. Active shell navigation in `components/StyledDashboard.tsx`
2. Role-based navigation component in `components/Navigation/RoleBasedNavigation.tsx`

The active `/admin/*` route renders `StyledDashboard`, not `RoleBasedNavigation`. `StyledDashboard` builds a flat menu from two arrays:

| Group | Source ids |
|---|---|
| Management | `dashboard`, `monitoring`, `full-tree`, `members`, `family-tree`, `documents`, `member-documents`, `news`, `notifications`, `settings` |
| Financial | `statement`, `subscriptions`, `payments`, `payment-approvals`, `bank-transfers`, `expenses`, `loan-requests`, `marriage-support`, `initiatives`, `diyas`, `reports` |

The `AdminRoute` guard in `utils/RouteGuard.jsx` allows only these roles into `/admin/*`:

- `admin`
- `super_admin`
- `moderator`
- `financial_manager`

This creates a source-level role mismatch:

- `RoleContext.tsx` defines additional domain roles such as `family_tree_admin`, `occasions_initiatives_diyas_admin`, and `user_member`.
- `RoleBasedNavigation.tsx` has a role-filtered menu for those roles.
- The currently routed admin shell uses `StyledDashboard`, whose visible sidebar is not role-filtered by these domain roles.

Operational implication: backend APIs still enforce roles per route, but the visible admin sidebar may expose buttons/screens that later fail at API level for non-super-admin roles. This should be verified with real role-specific sessions.

## Admin Functional Map

The dashboard shell imports and wires these major functional areas:

- Dashboard overview: stats, charts, recent activity
- Members: `TwoSectionMembers`
- Subscriptions: `SubscriptionDashboard`
- Payments: `PaymentsTracking`
- Payment approval queue: `PaymentApprovalQueue`
- Bank transfers / pay-on-behalf: `BankTransferRequests`
- Expenses: `ExpenseManagement`
- Loan requests: `LoanRequestsList`
- Marriage support: `MarriageSupportList`
- Initiatives: `InitiativesManagement`
- Diyas: `HijriDiyasManagement`
- Notifications: `NotificationsCenter`
- Reports: `FinancialReportsSimple`
- Settings: `SettingsPage`
- Statements: `MemberStatementSearch`
- Monitoring: `EnhancedMonitoringDashboard`
- Documents: `DocumentManager`, `MemberDocuments`
- Family tree: `FamilyTreeManagement`, `FullFamilyTree`
- News: `NewsManagement`

## Active Sidebar Source Evidence

The active admin shell is `alshuail-admin-arabic/src/components/StyledDashboard.tsx`.
It defines two sidebar groups:

| Group | Source array | Screen ids |
|---|---|---|
| Management | `managementItems` | `dashboard`, `monitoring`, `full-tree`, `members`, `family-tree`, `documents`, `member-documents`, `news`, `notifications`, `settings` |
| Financial | `financialItems` | `statement`, `subscriptions`, `payments`, `payment-approvals`, `bank-transfers`, `expenses`, `loan-requests`, `marriage-support`, `initiatives`, `diyas`, `reports` |

Runtime navigation behavior from source:

- Clicking a sidebar item calls `handleSectionChange(sectionId)`.
- The browser URL becomes `/admin/{sectionId}`.
- Reload/direct open derives `activeSection` back from the `/admin/...` path.
- The rendered component is selected by explicit `activeSection === '...'` checks at the bottom of `StyledDashboard.tsx`.
- No source-level filtering is applied to `managementItems` or `financialItems` in `StyledDashboard`; role filtering must therefore be verified through route guards, backend authorization, or a runtime layer not visible in this shell.
- Unknown direct paths such as `/admin/not-a-real-section` would set `activeSection` to that string but have no explicit fallback component in the inspected render block; this likely produces the shell/header with no real section content.
- When `activeSection === 'subscriptions'`, `StyledDashboard` still initializes mock subscription plans into `localStorage.subscriptionPlans` if none exist. The routed subscription screen is `SubscriptionDashboard`, so this may be legacy state, but it should be checked for leakage into any subscription UI.

This makes `StyledDashboard.tsx` the current source of truth for the operational admin menu, not `RoleBasedNavigation.tsx`.

## Screen Inventory From Source

| Menu group | Screen id | Arabic label | Component | Primary purpose | Likely roles | Primary APIs / entities |
|---|---|---|---|---|---|---|
| Management | `dashboard` | لوحة التحكم | `OverviewStats`, `OverviewCharts`, `RecentActivities` | Operational overview of members, payments, revenue, recent activity | authenticated admin/finance | `/api/dashboard/stats`; members, payments |
| Management | `monitoring` | مراقبة الأعضاء | `EnhancedMonitoringDashboard` | Monitor member status and audit actions | super_admin, admin, financial_manager | `/api/member-monitoring`; members, audit/activity |
| Management | `full-tree` | كل الأعضاء | `FullFamilyTree` | View all members in full family tree context | admin/tree roles | `/api/tree`, `/api/family-tree`; members, relationships |
| Management | `members` | الأعضاء | `TwoSectionMembers` | Member CRUD/import/profile workflow | super_admin, admin, financial_manager | `/api/members`; members, documents |
| Management | `family-tree` | شجرة العائلة | `FamilyTreeManagement` | Manage tree assignment, relationships, approvals | super_admin, admin, family_tree_admin | `/api/tree`, `/api/family-tree`; members, relationships |
| Management | `documents` | المستندات | `DocumentManager` | Upload/list/update/delete documents | authenticated, admin for broad access | `/api/documents`; documents_metadata/files |
| Management | `member-documents` | مستندات الأعضاء | `MemberDocuments` | Review member uploaded documents | admin/finance | `/api/documents/member/*`; documents_metadata |
| Management | `news` | الأخبار | `NewsManagement` | Create/update/delete news and push notifications | admin/content roles | `/api/news/admin/all`, `/api/news`, `/api/news/:id/push-notification`; news, notifications |
| Management | `notifications` | الإشعارات | `NotificationsCenter` | Create/list/read/bulk-read notifications | super_admin, financial_manager | `/api/notifications`, `/api/notifications/push`; notifications, device_tokens |
| Management | `settings` | الإعدادات | `SettingsPage` | System, user, access, profile, language, appearance settings | super_admin and self for profile preferences | `/api/settings/*`, `/api/user/profile/*`, `/api/multi-role/*`; settings, users, role assignments |
| Financial | `statement` | البحث عن كشف | `MemberStatementSearch` | Search/generate member statements and balances | super_admin, financial_manager, admin, member self | `/api/member-statement`, `/api/statements`; payments, subscriptions, balances |
| Financial | `subscriptions` | الاشتراكات | `SubscriptionDashboard` | Manage subscription stats/list/payment/reminders | super_admin, financial_manager | `/api/subscriptions/admin/subscriptions*`; subscriptions, payments |
| Financial | `payments` | المدفوعات | `PaymentsTracking` | Search/list/process/export payments | super_admin, financial_manager | `/api/payments`, `/api/payments/:id/status`; payments |
| Financial | `payment-approvals` | موافقات الدفعات | `PaymentApprovalQueue` | Approve/reject pending mobile/manual payments | super_admin, financial_manager | `/api/payments/pending`, `/api/payments/:id/status`; payments |
| Financial | `bank-transfers` | طلبات التحويل | `BankTransferRequests` | Approve/reject bank transfer/pay-on-behalf requests | super_admin, admin, financial_manager | `/api/bank-transfers*`; bank_transfer_requests, payments |
| Financial | `expenses` | المصروفات | `ExpenseManagement` | Expense list/create/approval and fund balance context | super_admin, financial_manager | `/api/expenses`, `/api/fund/balance`; expenses, fund snapshots |
| Financial | `loan-requests` | طلبات السلف | `LoanRequestsList` | Review loan requests / Brouj workflow | fund staff, brouj_partner | `/api/admin/loans`, `/api/brouj/loans`; loan requests |
| Financial | `marriage-support` | دعم الزواج | `MarriageSupportList` | Marriage support request workflow | committee/chairman/admin viewers | `/api/admin/marriage-support`; marriage support requests |
| Financial | `initiatives` | المبادرات | `InitiativesManagement` | Admin initiative CRUD, donations, notifications | admin/content roles | `/api/initiatives-enhanced/*`; initiatives, donations |
| Financial | `diyas` | الديات | `HijriDiyasManagement` | Manage diya cases, status, transfers | super_admin, financial_manager | `/api/diyas`, `/api/diya/*`; diyas, payments/expenses |
| Financial | `reports` | التقارير | `FinancialReportsSimple` | Financial/forensic reports and exports | financial report roles | `/api/reports/forensic`, `/api/reports/financial-summary`; payments, expenses |

## Screen Actions Observed From Source

- Sidebar buttons call `handleSectionChange(sectionId)` and render one component per `activeSection`.
- `handleSectionChange(sectionId)` also updates the browser URL to `/admin/{sectionId}`.
- Initial `activeSection` is derived from the current `/admin/...` path, so direct links such as `/admin/payments` should render the matching section inside `StyledDashboard`.
- Payment approvals support pending list, pending stats, approve to `paid`, reject to `cancelled`.
- Bank transfer screen supports list, stats, approve, reject with reason, pagination, status filter, and search.
- Subscription dashboard supports stats, paginated list, record payment, and reminders.
- News and initiatives management support create, edit, delete, and push notification actions.
- Expense management supports list/create and approval/rejection flows.
- Settings includes system/user/preferences/multi-role surfaces by imported setting modules.

## Endpoint Evidence Extracted From Active Admin Services

The following services/components were inspected on 2026-06-12 to tighten the screen-to-API map:

| Source file | Screens using it | Endpoint evidence | Notes |
|---|---|---|---|
| `src/utils/apiConfig.ts` | Most modern admin services | `API_BASE_URL` normalizes `REACT_APP_API_URL` to include `/api`; `API_ORIGIN` removes `/api` | Explains why some components call `/payments/...` while others call `/api/payments/...` |
| `src/services/memberService.js` | Members, imports, member documents | `/api/members`, `/api/members/statistics`, `/api/members/import`, `/api/members/export`, `/api/members/send-reminders`, `/api/members/:id` | Uses `localStorage.token` |
| `src/services/paymentApproval.service.ts` | Payment approval queue | `/payments/pending`, `/payments/pending/stats`, `/payments/:id/status` under `API_BASE_URL` | Uses `localStorage.auth_token`; redirects to `/login` on 401 |
| `src/services/loanService.ts` | Loan request list/detail | `/admin/loans`, `/brouj/loans`, and action endpoints `/start-review`, `/approve`, `/reject`, `/forward`, `/disburse`, `/upload-najiz`, `/confirm-fee` | Chooses admin vs Brouj base path from stored user role |
| `src/services/marriageSupportService.ts` | Marriage support list/detail | `/admin/marriage-support`, `/start-review`, `/link-initiative`, `/enter-data`, `/generate-pdf`, `/sign-committee`, `/sign-witness`, `/chairman-approve`, `/disburse` | Multi-actor workflow; role-specific runtime verification still required |
| `src/pages/admin/SubscriptionDashboard.tsx` | Subscriptions | `/api/subscriptions/admin/subscriptions/stats`, `/api/subscriptions/admin/subscriptions`, `/api/subscriptions/admin/subscriptions/payment`, `/api/subscriptions/admin/subscriptions/reminder` | Manual admin collection path |
| `src/components/Payments/BankTransferRequests.tsx` | Bank transfers | `/api/bank-transfers`, `/api/bank-transfers/stats`, `/api/bank-transfers/:id/approve`, `/api/bank-transfers/:id/reject` | Approval queue for bank-transfer/pay-on-behalf flows |
| `src/components/Reports/ExpenseManagement.jsx` | Expenses | `/fund/balance`, `/expenses`, `/expenses/:expenseId/approval` under `API_BASE_URL` | Creates and approves expenses; production use requires care |

## Admin Route Inventory From `App.tsx`

| Route | Protection | Rendered surface | Notes |
|---|---|---|---|
| `/login` | public | `AdminDashboard` login | Public Arabic admin login page confirmed in browser |
| `/admin/dashboard` | `AdminRoute` | `StyledDashboard` | Clears multiple localStorage auth keys on logout |
| `/admin/*` | `AdminRoute` | `StyledDashboard` | All sidebar sections are rendered by `activeSection` inside the shell |
| `/admin/initiatives/:id/report` | `AdminRoute` | `InitiativeReport` | Separate detail/report route outside the shell |
| `/family-tree` | `AdminRoute` | `StyledDashboard` | Legacy/direct family-tree entry point |
| `/subscriptions` | redirect | `/admin/subscriptions` | Legacy route compatibility |
| `/register/:token` | public | `MemberRegistration` | Public member completion flow, not admin-only |
| `/apple-register` | public | `AppleRegistrationForm` | Public/standalone registration variant |
| `/premium-register` | public | `PremiumRegistration` | Public/standalone registration variant |
| `/mobile/*` | `MemberRoute` except login | Member PWA pages | Lives in same React app but is member-facing, not admin shell |

Authentication storage is inconsistent across the app: `RouteGuard` checks `localStorage.token`, `RoleContext` also checks `isLoggedIn` and `userEmail`, and logout clears both `token` and `auth_token`. This is a known operational risk for redirects and stale sessions.

## Detailed Controls Matrix

This matrix is source-derived from the active admin components. It should be validated with screenshots after an approved admin login.

| Screen | Fields / filters | Buttons / actions | Confirmed APIs | Entities affected | Notes / bugs to verify |
|---|---|---|---|---|---|
| Payments Tracking | Search by name/phone/payment number; status filter; category filter; method filter; from/to date | Create payment placeholder/log action; refresh/export-style icon; view payment; tab switch overview/transactions/analytics/reports | `GET /api/payments?...` | payments | Create button currently logs instead of opening a confirmed create modal in inspected source path; verify at runtime |
| Payment Approvals | Search by name/member number/reference; status filter | Approve payment; reject payment | `/api/payments/pending`, `/api/payments/pending/stats`, `/api/payments/:id/status` through `paymentApproval.service.ts` | payments | Critical screen for manual receipts; verify Moyasar-paid rows do not incorrectly remain pending |
| Bank Transfers | Search; status filter; pagination; rejection reason textarea | View receipt; approve; reject; confirm/cancel rejection; refresh; reset filters | `GET /api/bank-transfers`, `GET /api/bank-transfers/stats`, `PUT /api/bank-transfers/:id/approve`, `PUT /api/bank-transfers/:id/reject` | bank_transfer_requests, payments | Receipt viewer is modal-based; verify file URL authorization and Arabic rejection reason handling |
| Subscription Dashboard | Search by name/phone; status filter; payment modal fields: month count, calculated amount, method, receipt number, notes | Refresh list; record payment; send reminder; previous/next pagination; submit/cancel payment modal | `GET /api/subscriptions/admin/subscriptions/stats`, `GET /api/subscriptions/admin/subscriptions`, `POST /api/subscriptions/admin/subscriptions/payment`, `POST /api/subscriptions/admin/subscriptions/reminder` | subscriptions, payments, notifications | This is a manual admin collection path separate from Moyasar |
| Member Statement Search | Search by member number/name/mobile; compliance filters; items per page; page navigation | Select member; back to list; open balance adjustment; print; export; export PDF; filter all/compliant/non-compliant | `GET /api/members?search=...`, `GET /api/members?limit=500`, `GET /api/statements/generate/:membershipNumber` | members, payments, subscriptions, balance_adjustments | Balance adjustment opens a write-capable modal; do not use on production during discovery |
| Balance Adjustment Modal | Adjustment type; amount; optional year/month; required reason; notes | Submit adjustment; cancel; tabs adjust/history/summary | `GET /api/balance-adjustments/member/:id`, `GET /api/balance-adjustments/member/:id/summary`, `POST /api/balance-adjustments` | balance_adjustments, members/payments-derived balances | High-risk financial write surface; requires audited role validation |
| Expenses | Search; status filter; category filter; expense type filter; create form title Arabic/English, amount, category, date, beneficiary, descriptions, receipt image, notes | Create/show form; search; submit expense; cancel; approve; reject; view attachment/actions | `GET /api/fund/balance`, `GET /api/expenses`, `POST /api/expenses`, `PATCH /api/expenses/:id/approval` | expenses, expense_categories, fund_balance_snapshots/files | Verify receipt upload size/type limits and approval role restrictions |
| Financial Reports | Tabs dashboard/expenses/forensic/reports; report type select; attachment input | Export PDF; export Excel; attach/remove files | `GET /api/reports/forensic?format=pdf&report_type=comprehensive_forensic`, `GET /api/reports/forensic?format=excel&report_type=comprehensive_forensic` | reports over payments, expenses, subscriptions | Confirm gateway fields appear in exported reports after payment test |
| Diyas | Search cases; status/category filters; date filter; add modal title, category, priority, total amount, beneficiary, Hijri start/deadline, description, notes; contributors search/page size | Add/cancel case; view contributors; transfer to expense; bulk transfer; date filter clear/apply; download contributors PDF/Excel | `GET /api/diyas`, `GET /api/diya/:id/contributors`, `GET /api/diya/:id/contributors/all`, `POST /api/diyas/:id/transfer-to-expense`, `POST /api/diyas/bulk-transfer-to-expenses` | diya_cases/diyas, payments, expenses | Inspected add submit path logs/closes in frontend snippet; verify actual creation path before relying on it |
| Initiatives | Search title/description/organizer; status/category/priority filters | Create modal; view initiative; tabs overview/active/completed/analytics | Initiative admin source uses enhanced initiative service paths in app wiring; exact runtime requests need browser/network verification | initiatives, initiative_donations/payments, notifications | Runtime verification required because multiple initiative components exist |
| Loan Requests | Status buttons; branch select; Hijri/Gregorian year input; search by name/request/national ID | Search; clear filters; refresh; open detail | Loan service/admin loan endpoints (`/api/admin/loans`, `/api/brouj/loans`) | loan_requests, loan_request_documents, loan_request_status_history | Detail screen has role/status-dependent approve/reject/forward/disburse/upload actions |
| Marriage Support | Status buttons; branch select; year input; search by name/request/wife name | Search; clear filters; refresh; open detail | Marriage support admin service endpoints (`/api/admin/marriage-support`) | marriage_support_requests, signatures, status history | Chairman/committee roles must be verified with authenticated role-specific accounts |
| Notifications | Filter toggle; create modal trigger; notification list controls | Open filters; create notification | `/api/notifications`, `/api/notifications/push` family endpoints from imported notification services | notifications, notification_logs, device_tokens | iOS simulator shows notification prompt before login; admin send path still needs credentialed test |
| Access Control Settings | Search user by email/phone/name; new password; confirm password; force overwrite checkbox | Search; select user; create/reset password; cancel/reset form | `GET /api/password-management/search-users`, `POST /api/password-management/create`, `POST /api/password-management/reset` | users/members auth fields, audit logs | Sensitive write screen; only super_admin should access |
| Multi-Role Settings | User search; role select; Hijri start/end dates; notes | Assign role; edit assignment; revoke assignment; update/cancel modals | Multi-role service endpoints under `/api/multi-role/*` | user_role_assignments, roles, audit logs | Hijri expiry logic must be tested around date boundaries |
| System Settings | System name/version/API URL/max upload/session timeout/backup frequency; maintenance and feature toggles | Save settings | Source-local settings state; API persistence must be verified | system_settings/settings | Verify whether save persists to backend or only local UI state |

## Payment Admin Readiness

The admin side already has the operational surfaces needed after online payments are enabled:

- Payment tracking
- Pending payment approval queue
- Bank transfer queue
- Member statements
- Financial reports

However, the authenticated admin runtime was not traversed in this discovery because no admin session or test credential was used. The runtime browser check only proves unauthenticated route protection and login page rendering.

## Risks

- The admin route list is broad and mixes old and new payment flows. A post-Moyasar admin regression pass is still required.
- Runtime proof is limited to the public login page.
- Payment gateway settlement/reconciliation screens are not separately visible from source inspection; they appear to rely on existing payments/reports surfaces.
- The source uses multiple localStorage token keys across services (`auth_token`, `token`, and app-specific keys). This can cause authenticated admin screens to redirect or fail if the login path and service client disagree.
- Some admin service paths omit the `/api` prefix because `API_BASE_URL` appears to include it in selected utilities; this should be verified screen-by-screen during runtime testing.
- The visible `StyledDashboard` sidebar is not source-filtered by `family_tree_admin` or `occasions_initiatives_diyas_admin`; role-specific access appears to depend on backend authorization failures unless another runtime layer intervenes.
- `AdminRoute` does not currently admit `family_tree_admin` or `occasions_initiatives_diyas_admin`, even though `RoleContext` and `RoleBasedNavigation` define those role families. Verify intended role model before assigning operational responsibility to those roles.
- Unknown `/admin/{section}` paths have no explicit "not found" state inside `StyledDashboard`, which can leave authenticated users on a valid-looking but empty admin shell.
- Legacy/mock subscription state is still written to browser localStorage from `StyledDashboard`; verify it does not override or confuse live subscription data.

## Next Verification

1. Log in with a non-production or approved admin test account.
2. Open Payments, Payment Approvals, Member Statement, Reports, and Bank Transfers.
3. Confirm that a Moyasar payment appears with method/status/gateway fields after a real or sandbox payment.
4. Export a report and verify Arabic/RTL formatting.
