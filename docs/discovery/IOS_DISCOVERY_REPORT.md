# iOS Discovery Report

Date: 2026-06-13

Latest authenticated simulator pass: 2026-06-13

## Scope

Read-only iOS app discovery using source inspection, Xcode build, iOS Simulator launch, and an approved member login test on 2026-06-13. No payment, password change, profile save, logout, account deletion, notification preference change, or financial write action was executed.

Owner scope clarification on 2026-06-12: the active member payment channel is iOS only. The Mobile PWA is not part of the current payment rollout.

## Evidence

- Project: `AlShuailFund/AlShuailFund/AlShuailFund.xcodeproj`
- App source root: `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund`
- API map: `Core/Network/APIEndpoint.swift`
- Payment flow: `Features/PaymentFlowView.swift`
- Gateway models: `Models/Models.swift`
- Simulator screenshots:
  - `docs/discovery/screenshots/ios/ios-login-or-splash.png`
  - `docs/discovery/screenshots/ios/ios-login.png`
  - `docs/discovery/screenshots/ios-full/18-family-tree.png`
  - `docs/discovery/screenshots/ios-full/21-initiatives.png`
  - `docs/discovery/screenshots/ios-full/22-news.png`
  - `docs/discovery/screenshots/ios-full/23-events.png`
  - `docs/discovery/screenshots/ios-full/24-subscriptions-after-login.png`
  - `docs/discovery/screenshots/ios-full/25-notifications-after-login.png`
  - `docs/discovery/screenshots/ios-full/26-account-after-login.png`
  - `docs/discovery/screenshots/ios-full/27-edit-profile.png`
  - `docs/discovery/screenshots/ios-full/35-member-card.png`
  - `docs/discovery/screenshots/ios-full/36-statement-from-account-failed.png`
  - `docs/discovery/screenshots/ios-full/37-diyas-from-account-failed.png`
  - `docs/discovery/screenshots/ios-full/38-contact-info.png`
  - `docs/discovery/screenshots/ios-full/39-notification-settings.png`
- Current build evidence: signed iPhone 17 Simulator build completed with `** BUILD SUCCEEDED **` on 2026-06-13.

The `ios-full` screenshots contain real member/account data from the approved test account. Redact them before public sharing.

The app built successfully for iOS Simulator before this report and launched on an iPhone 17 simulator. The first-run screenshot shows the Arabic/English app identity and iOS notification permission prompt before login.

## Authenticated Simulator Runtime Pass - 2026-06-13

Test environment:

- Device: iPhone 17 simulator, iOS 26.4
- Bundle: `com.alshuailfund.app`
- Backend: `https://api.alshailfund.com`
- Account: approved member test account supplied by the owner
- Payment: intentionally not tested

### Result Summary

The production login API accepted the member credentials and the iOS app reached the authenticated dashboard. After relaunching the app from the Simulator, the stored session was restored and the app returned directly to the dashboard instead of the login screen.

The earlier post-login `401` failure is resolved for the manually tested iPhone 17 Simulator path. Payment was intentionally not opened or tested in this pass.

### Pages Tested In Simulator

| Area | Simulator result | Notes |
|---|---|---|
| Login | Passed | API login succeeded and token was persisted |
| Relaunch session restore | Passed | App relaunched directly to the authenticated dashboard |
| Dashboard | Passed | Member header, subscription balance, profile-completion card, and quick actions render |
| Family tree | Passed | Member tree screen opens with current member and add-parent/add-child controls |
| Initiatives | Passed with empty state | Shows `لا توجد مبادرات حالياً`; no auth error |
| News | Passed | List shows a news item and detail page opens |
| Events | Passed with empty state | Shows `لا توجد فعاليات قادمة`; no auth error |
| Subscriptions tab | Passed | Shows active monthly subscription and paid amount |
| Notifications tab | Passed with empty state | Shows `لا توجد إشعارات`; no hidden 403 observed |
| Account tab | Passed | Opens and shows member identity/action rows |
| Edit profile | Opens fields for photo, email, profession, address, birth date | No field was changed and save was not clicked |
| Change password | Opens current/new/confirm password fields | No password was typed and save was not clicked |
| Member card | Opens and renders digital card with save/share buttons | Save/share were not clicked |
| Statement | Passed with data caveat | Summary shows required/paid/remaining values; payment list shows `لا توجد مدفوعات` |
| Diyas | Passed with empty state | Shows `لا توجد قضايا`; no auth error |
| Contact info | Opens and shows contact cards | Call/QR buttons were not clicked |
| Notification settings | Opens and shows notification toggles and clear button | No toggle or clear action was clicked |
| Requests hub | Passed | Loan and marriage support request areas open |
| Loan requests | Passed | Existing request list and read-only detail page open |
| Marriage support | Passed with empty state | Shows no previous requests; new request was not opened |
| About app | Passed | App info and feature list render |

### Actions Explicitly Not Performed

- Payment / Moyasar checkout was not opened.
- Subscription payment button was not pressed.
- Profile fields were not edited or saved.
- Password was not changed.
- Notification toggles and clear-notifications button were not pressed.
- Add ancestor / add child actions were not submitted.
- Loan or marriage support new-request forms were not submitted.
- Save/share member card actions were not pressed.
- Call, QR, external-link, logout, and delete-account actions were not pressed.

### Runtime Network Evidence

Simulator logs after the successful pass show no `status 401`, `403`, `404`, `500`, crash, fatal exception, `Cannot GET`, or Arabic session-save error entries in the tested window.

Independent read-only API probes using a fresh token from the same login showed:

| Endpoint | Fresh-token result | Runtime meaning |
|---|---|---|
| `POST /api/auth/verify` | `200` | iOS session verification now matches the deployed backend contract |
| `/api/member/profile` | `200` | iOS uses this to restore full current member profile |
| `/api/subscriptions/member/subscription` | `200` | Backend subscription data is available with a valid token |
| `/api/subscriptions/member/subscription/payments` | `200` | Backend payment-history data is available with a valid token |
| `/api/initiatives` | `200` | Backend initiatives list is available |
| `/api/news` | `200` | Backend news list is available |
| `/api/occasions` | `200` | Backend events list is available |
| `/api/diyas` | `200` | Backend diya list is available |
| `/api/member/notifications` | `200` | Member notifications endpoint is available |
| `/api/member-statement` | `404` | Legacy root path remains absent and is no longer used by iOS |
| `/api/notifications` | `403` | Admin/financial route remains forbidden and is no longer used by iOS member notification listing |

### Root Cause And Current Status

The original failure was a combined iOS contract/storage issue:

- The iOS app treated any stored token as authenticated without validating it.
- Session verification used the wrong method/contract for the deployed backend.
- Statement and notifications pointed at legacy/admin routes that are not correct for member iOS usage.
- Token persistence errors were not surfaced clearly enough during login.

Current status after the iOS session/auth sprint:

- Login now requires successful token persistence before marking the app authenticated.
- App launch verifies the stored token and restores the member profile.
- Statement uses the subscription payment-history endpoint instead of legacy `/api/member-statement`.
- Notifications use the member notifications endpoint instead of admin `/api/notifications`.
- Manual Simulator traversal no longer reproduces the immediate post-login `401` behavior.

## App Structure

The app starts in `AlShuailFundApp.swift`, shows a splash, then switches between:

- `MainTabView` for authenticated users
- `LoginView` for unauthenticated users

The main tabs are:

- Dashboard
- Subscriptions
- Notifications
- Profile

## Launch And Auth State Details

Source evidence:

- `AlShuailFundApp.swift` displays `SplashView` for 5 seconds, then switches to `MainTabView` or `LoginView`.
- Push notification permission is requested after the splash fades through `PushNotificationManager.shared.requestPermission()`.
- `AppState.checkAuth()` now verifies a stored access token with `POST /api/auth/verify`.
- `AppState.checkAuth()` then restores the current member profile from `/api/member/profile` before marking the app authenticated.
- `TokenManager` stores `alshuail_access_token` and `alshuail_refresh_token` in namespaced Keychain records and returns save status to callers.

Operational implications:

- Returning members with a valid stored token now re-enter `MainTabView` after backend verification.
- If verification fails, stored tokens are cleared and the app returns to login.
- Force-close/relaunch was tested on 2026-06-13 and returned directly to the dashboard with member data.

## Main Tab And Navigation Source Map

Source: `Navigation/MainTabView.swift` and `Features/AllViews.swift`.

| Tab / entry point | Primary view | Child routes/actions |
|---|---|---|
| `الرئيسية` | `DashboardView` | Balance card, profile completion, `SubscriptionsView`, `ActivitiesView`, `MyFamilyTreeView`, `EventsView`, `NewsView`, `StatementView`, `RequestsHubView`, `DiyaView` |
| `اشتراكي` | `SubscriptionsView` | Subscription rows, toolbar pay button to `PaymentFlowView` |
| `الإشعارات` | `NotificationsView` | Notification rows; tap marks notification read |
| `حسابي` | `ProfileView` | Member card, edit profile, change password, statement, diya, contact info, notification settings, logout, about app, delete account |
| Dashboard `طلبات` tile | `RequestsHubView` | `LoanRequestsHomeView`, `MarriageRequestsHomeView` |
| Dashboard `شجرتي` tile | `MyFamilyTreeView` | Add ancestor sheet; children/ancestor cards |
| Family branch path | `FamilyTreeView` / `BranchDetailView` | Branch list, branch member list, add child sheet |

The iPad path uses the same four main tabs but renders `TabView` with `.sidebarAdaptable`.

## Screen Inventory From Source

| Area | Screen | Navigation path | Purpose | API calls / endpoints | Data shown | Missing/error state notes |
|---|---|---|---|---|---|---|
| Auth | Splash | App launch | Memorial/loading screen before auth switch | none | memorial image, spinner | fixed-duration splash can hide slow auth state |
| Auth | Login | unauthenticated app state | Phone + password login | `/api/auth/password/login` | country code, phone, password, errors | notification prompt currently appears over login on first run |
| Auth | Forced change password | login response requires change | Set new password | `/api/auth/password/create-password` | password fields/errors | needs live first-login test |
| Main tab | Dashboard | Tab `الرئيسية` | Member overview and quick actions | `/api/members/social-security/status`, `/api/reports/financial`, `/api/subscriptions/member/subscription`, `/api/members/:id` | greeting, balance card, profile completion, quick actions | social security prompt can interrupt dashboard |
| Main tab | Subscriptions | Tab `اشتراكي` | Subscription list and payment entry | `/api/subscriptions/member/subscription`, `/api/subscriptions/plans` | yearly/current subscriptions, plan data | needs empty/overdue states verified |
| Main tab | Notifications | Tab `الإشعارات` | Notification list and read state | `/api/member/notifications`, `/api/member/notifications/:id/read` | notification rows or empty state | empty member state verified; unread row behavior still needs data-bearing notification |
| Main tab | Profile | Tab `حسابي` | Member identity and profile actions | mostly local app state plus profile/edit screens | phone, role, balance, actions | role labels limited to known roles |
| Dashboard quick action | Initiatives | Dashboard `المبادرات` | List initiatives | `/api/initiatives` | active initiatives/cards | contribution path is separate |
| Dashboard quick action | Initiative detail/contribution | initiative card/detail | View initiative and donate/receipt | `/api/initiatives/:id`, `/api/initiatives/:id/contribute`, `/api/payments/mobile/upload-receipt` | initiative totals/details | online gateway is not used here from current evidence |
| Dashboard quick action | My family tree | Dashboard `شجرتي` | Show ancestors/children | `/api/family-tree/my-branch` | ancestors, children | add ancestor needs role/backend permission test |
| Dashboard quick action | Events | Dashboard `الفعاليات` | Event list/detail/RSVP | `/api/occasions`, `/api/occasions/:id`, `/api/occasions/:id/rsvp` | events, detail rows | RSVP states need live test |
| Dashboard quick action | News | Dashboard `الأخبار` | News list/detail | `/api/news` | news cards/detail | notification read links separate |
| Dashboard quick action | Statement | Dashboard/Profile `كشف الحساب` | Payments and subscription history | `/api/subscriptions/member/subscription/payments`, `/api/subscriptions/member/subscription` | yearly payments, payment rows | report totals need live comparison |
| Dashboard quick action | Requests hub | Dashboard `طلبات` | Loan and marriage request entry | `/api/loans/me`, `/api/marriage-support/me` | request cards/status | eligibility branches need runtime data |
| Requests | Loan home/detail/form | Requests hub | Loan request submit/cancel/detail | `/api/loans/eligibility-check`, `/api/loans`, `/api/loans/me/:id` | eligibility, upload fields, request status | multipart documents need production test |
| Requests | Marriage support | Requests hub | Marriage request submit/sign/cancel | `/api/marriage-support/eligibility-check`, `/api/marriage-support`, `/api/marriage-support/me/:id/sign` | request status and form data | chairman/committee workflow admin side unverified |
| Payments | PaymentFlowView | subscription payment flow | Pay for self/other by Moyasar or receipt path | `/api/payments/gateway/session`, `/api/payments/gateway/session/:id/verify`, `/api/payments/mobile/subscription`, `/api/payments/mobile/upload-receipt/:id` | amount, plan, member search, checkout sheet | live card completion not tested |
| Profile | Edit profile | Profile action | Update profile/photo | `/api/members/mobile/profile`, `/api/members/mobile/photo`, `/api/members/:id` | editable profile fields | upload failure states need test |
| Profile | Member card | Profile action | Digital membership card/share | local/member model | card data | share rendering needs device test |
| Profile | Notification settings | Profile action | FCM notification preference | `/api/notifications/push/register` plus profile notification settings | switches/options | simulator push delivery not proven |
| Profile | Delete account | Profile footer | Account deletion request | `/api/auth/account` | destructive confirmation | not executed by design |

## API Integration

`APIEndpoint.swift` points iOS to:

`https://api.alshailfund.com`

Important mapped endpoints include:

- Login: `/api/auth/password/login`
- Verify current user: `POST /api/auth/verify`, followed by `/api/member/profile`
- Change password: `/api/auth/password/create-password`
- Member subscription: `/api/subscriptions/member/subscription`
- Legacy mobile subscription payment: `/api/payments/mobile/subscription`
- Receipt upload: `/api/payments/mobile/upload-receipt`
- Online payment session: `/api/payments/gateway/session`
- Online payment verification: `/api/payments/gateway/session/{id}/verify`
- Initiatives: `/api/initiatives`
- Occasions: `/api/occasions`
- Family tree: `/api/family-tree`
- Diyas: `/api/diyas`
- Notifications: `/api/member/notifications`
- Reports/statements: `/api/reports/financial`, `/api/subscriptions/member/subscription/payments`

## iOS Network Contract

All inspected iOS requests go through `NetworkManager.shared`.

| Concern | Source behavior | Operational implication |
|---|---|---|
| Base URL | `APIEndpoint.baseURL = "https://api.alshailfund.com"` | Simulator/debug builds use production API unless source is changed before build |
| Auth header | Adds `Authorization: Bearer {token}` when `TokenManager` has an access token | A stale/missing token causes protected APIs to return 401 |
| JSON requests | `Content-Type: application/json`, 30 second timeout | Normal API calls are JSON only |
| Multipart receipt/photo | `multipart/form-data`, 60 second timeout | Used for receipt and profile photo upload |
| Multipart multi-file | `multipart/form-data`, 120 second timeout | Used for loan and marriage support documents |
| Wrapped responses | `requestWrapped` expects `{ success, data }` and throws if `data` is missing | Backend responses without `data` will fail decoding even if HTTP status is 2xx |
| Array responses | `requestArray` first tries a raw array, then `{ data: [...] }` | Some endpoint response-shape inconsistency is tolerated |
| Error messages | 4xx errors read `error` or `message` from JSON | Arabic backend messages should surface to the user |

## iOS Endpoint Catalogue From `APIEndpoint.swift`

| Endpoint enum | Path | Used by / purpose |
|---|---|---|
| `login` | `/api/auth/password/login` | Member login |
| `logout` | `/api/auth/logout` | Profile/logout flow |
| `deleteAccount` | `/api/auth/account` | Account deletion request |
| `refreshToken` | `/api/auth/refresh` | Token refresh |
| `getCurrentUser` | `POST /api/auth/verify` | Verify stored session |
| `currentMemberProfile` | `/api/member/profile` | Restore current member profile |
| `changePassword` | `/api/auth/password/create-password` | Forced password change |
| `members` | `/api/members` | Member list fallback/search |
| `memberSearch(query)` | `/api/members/search?q=...` | Payment pay-for-other search |
| `memberDetail(id)` | `/api/members/{id}` | Profile/member detail |
| `updateMember` | `/api/members/mobile/profile` | Member profile update |
| `uploadProfilePhoto` | `/api/members/mobile/photo` | Profile image upload |
| `subscriptionPlans` | `/api/subscriptions/plans` | Payment plan selection |
| `mySubscriptions` | `/api/subscriptions/member/subscription` | Subscription tab/dashboard |
| `submitPayment` | `/api/payments/mobile/subscription` | Manual receipt payment path |
| `myPayments` | `/api/subscriptions/member/subscription/payments` | Statement/payment history |
| `uploadReceipt` | `/api/payments/mobile/upload-receipt` | Generic receipt upload |
| `uploadReceiptForPayment(paymentId)` | `/api/payments/mobile/upload-receipt/{id}` | Receipt upload tied to known payment row |
| `createGatewaySession` | `/api/payments/gateway/session` | Moyasar online payment session |
| `gatewayPaymentStatus(paymentId)` | `/api/payments/gateway/session/{id}/verify` | Verify Moyasar payment result |
| `activities` | `/api/initiatives` | Initiative list |
| `activityDetail(id)` | `/api/initiatives/{id}` | Initiative detail |
| `contribute(activityId)` | `/api/initiatives/{id}/contribute` | Initiative manual contribution |
| `events` / `occasions` | `/api/occasions` | Events/occasions list |
| `eventDetail(id)` | `/api/occasions/{id}` | Event detail |
| `rsvp(eventId)` | `/api/occasions/{id}/rsvp` | Event RSVP |
| `familyBranches` | `/api/tree/branches` | Branch list |
| `familyTree` | `/api/family-tree` | Tree root/list |
| `branchTree(id)` | `/api/family-tree/member/{id}` | Branch/member tree |
| `addChild` | `/api/family-tree/add-child` | Add child request/action |
| `addAncestor` | `/api/family-tree/add-ancestor` | Add ancestor request/action |
| `myAncestors` / `myChildren` | `/api/family-tree/my-branch` | Member's branch relationships |
| `familyRelationships` | `/api/family-tree/relationships` | Relationship list |
| `diyaCases` | `/api/diyas` | Diya list |
| `diyaCaseDetail(id)` | `/api/diyas/{id}` | Diya detail |
| `notifications` | `/api/member/notifications` | Member notification list |
| `markNotificationRead(id)` | `/api/member/notifications/{id}/read` | Read state update |
| `registerFCMToken` | `/api/notifications/push/register` | Push token registration |
| `news` | `/api/news` | News list |
| `financialReport` | `/api/reports/financial` | Dashboard financial summary |
| `myStatement` / `memberStatement` | `/api/subscriptions/member/subscription/payments` | Member statement/payment history |
| `dashboard` | `/api/dashboard` | Dashboard summary |
| `socialSecurityStatus` | `/api/members/social-security/status` | Dashboard prompt status |
| `socialSecuritySubmit` | `/api/members/social-security` | Social security submission |
| `loanEligibility` | `/api/loans/eligibility-check` | Loan pre-check |
| `myLoans` | `/api/loans/me` | Member loan list |
| `myLoanDetail(id)` | `/api/loans/me/{id}` | Loan detail |
| `createLoan` | `/api/loans` | Loan multipart submit |
| `cancelLoan(id)` | `/api/loans/me/{id}` | Loan cancel |
| `marriageEligibility` | `/api/marriage-support/eligibility-check` | Marriage support pre-check |
| `myMarriageRequests` | `/api/marriage-support/me` | Member marriage support list |
| `myMarriageRequestDetail(id)` | `/api/marriage-support/me/{id}` | Marriage support detail |
| `createMarriageRequest` | `/api/marriage-support` | Marriage support submit |
| `cancelMarriageRequest(id)` | `/api/marriage-support/me/{id}` | Marriage support cancel |
| `signMarriageRequest(id)` | `/api/marriage-support/me/{id}/sign` | Beneficiary signature |

## Moyasar Flow

`PaymentFlowView.swift` imports `MoyasarSdk`.

The online payment flow is:

1. Member chooses pay-for-self or pay-for-another-member.
2. For another member, iOS searches `/api/members/search?q=...`; if that fails, it falls back to `GET /api/members` and filters locally.
3. Member selects a visible subscription plan with amount `> 0`, or chooses `مبلغ آخر`.
4. Member enters amount and optional notes.
5. Member reaches the receipt step. The receipt image is optional even for the online path.
6. Confirmation shows `الدفع الإلكتروني: Moyasar`.
7. `الدفع الآن بالبطاقة` calls `POST /api/payments/gateway/session`.
8. Backend returns `publishable_key`, `amount_minor`, currency, and local payment id.
9. App opens `CreditCardView` from Moyasar SDK.
10. On completion, app posts to `/api/payments/gateway/session/{payment_id}/verify`.
11. Backend verifies against Moyasar and updates the local `payments` row.
12. If the member chooses `إرسال للمراجعة`, the legacy/manual path creates a payment through `/api/payments/mobile/subscription` and optionally uploads the receipt to `/api/payments/mobile/upload-receipt/{id}`.

Gateway response models exist:

- `GatewayCheckoutSession`
- `GatewayPaymentStatus`

The gateway response contract expected by iOS is:

| Model | Required/important fields |
|---|---|
| `GatewayCheckoutSession` | `payment_id`, `publishable_key`, `amount_minor`, optional `currency`, `description`, `gateway_session_id`, `provider`, `checkout_url`, `status` |
| `GatewayPaymentStatus` | `payment_id`, `status`, optional `provider`, `gateway_payment_id`, `failure_reason` |

`PaymentFlowView.startGatewayPayment()` sends:

- `amount`
- `notes`
- `planId`
- `memberId`

`PaymentFlowView.verifyGatewayPayment()` sends:

- `gateway_payment_id`

Moyasar `PaymentRequest` is constructed only if `publishable_key` is non-empty and `amount_minor > 0`. The request uses SAR by default and passes `givenID = gateway_session_id` when provided.

Moyasar SDK result handling:

| SDK result | iOS behavior |
|---|---|
| `completed(payment)` | Dismisses sheet and calls backend verify with `payment.id` |
| `failed(error)` | Dismisses sheet and shows Arabic failure message |
| `canceled` | Dismisses sheet and shows cancellation message |
| `saveOnlyToken` | Treated as failure because no payment was made |
| unknown result | Treated as failure with a generic Arabic message |

## Request Workflows From iOS Source

### Loan Request Wizard

Source: `Features/LoanRequestViews.swift`.

Steps:

1. Eligibility check: `GET /api/loans/eligibility-check`.
2. Personal fields: applicant name, national ID, date of birth.
3. Financial fields: employment type, monthly salary, monthly obligations, requested item amount.
4. Attachment and terms: ID copy, salary certificate, financial statement, legal acknowledgement toggle.
5. Submit multipart `POST /api/loans` with file fields:
   - `id_copy`
   - `salary_certificate`
   - `financial_statement`

The detail screen loads `GET /api/loans/me/{id}` and cancellation calls `DELETE /api/loans/me/{id}`.

### Marriage Support Request

Source: `Features/MarriageSupportViews.swift`.

Fields:

- member national ID
- spouse Arabic name
- spouse national ID optional
- marriage date
- optional marriage contract image

Submission behavior:

- With image: multipart `POST /api/marriage-support`, file field `marriage_contract`.
- Without image: JSON `POST /api/marriage-support`.
- Detail screen loads `GET /api/marriage-support/me/{id}`.
- Signing uses `POST /api/marriage-support/me/{id}/sign`.
- Cancellation uses `DELETE /api/marriage-support/me/{id}`.

## Detailed iOS Controls Matrix

This matrix is source-derived from the SwiftUI views and should be validated with an approved member login.

| Screen / view | Fields and controls | Buttons / actions | API endpoints | Data changed or shown | Error / missing states |
|---|---|---|---|---|---|
| LoginView | Country selector; phone text field `XXXXXXXX`; password secure field | Login button disabled until phone/password are present | `POST /api/auth/password/login` | token, current user, password-change flag | `DEMO_MODE=false` in source; first-run notification prompt can cover login |
| Forced password change | New password; confirm password | Submit change password | `POST /api/auth/password/create-password` | member password auth state | client validates length >= 6 and match; live first-login branch untested |
| DashboardView | Balance card; profile completion card; quick action grid; social security prompt | Quick actions to subscriptions, initiatives, tree, events, news, statement, requests, diya | `/api/members/social-security/status`, `/api/reports/financial`, `/api/subscriptions/member/subscription`, `/api/members/:id` | financial report summary, subscription balance, member profile completeness | prompt timing and social-security branches need authenticated test |
| SubscriptionsView | Subscription list; empty state retry | Pay button to `PaymentFlowView`; retry load | `/api/subscriptions/member/subscription`, `/api/subscriptions/plans` | subscriptions/current balance/payment plan data | source includes fallback conversion from member subscription response |
| PaymentFlowView - target/plan | Pay for self/another member; member search by name/phone/membership; plan selection | Search/select member; next/back | `/api/members/search`, fallback `GET /api/members`, `GET /api/subscriptions/plans` | selected member/plan | member search fallback may download broad member list if search endpoint fails |
| PaymentFlowView - amount/receipt | Amount text field; optional notes; optional receipt image picker | Next/back; remove receipt; skip receipt | no API until submit/checkout | local amount, notes, receipt image | amount validation is client-side before moving forward |
| PaymentFlowView - confirm/online | Confirmation rows; electronic payment row `Moyasar` | Start online payment; fallback manual receipt submit path exists in source | `POST /api/payments/gateway/session`, `POST /api/payments/mobile/subscription`, `POST /api/payments/mobile/upload-receipt/:id` | pending payment row, receipt file, gateway session | online path creates local row before checkout; abandoned rows must be monitored |
| MoyasarCheckoutSheet | Moyasar `CreditCardView` using publishable key, amount minor, SAR currency, description, givenID | Close; complete/fail/cancel callbacks | Moyasar SDK then `POST /api/payments/gateway/session/:paymentId/verify` | gateway payment status and local payment row | handles failed, canceled, saveOnlyToken, unknown result with Arabic messages |
| Activities / initiative detail | Initiative list/detail cards | Open detail; donate via `DonationFlowView` | `GET /api/initiatives`, `GET /api/initiatives/:id`, `POST /api/initiatives/:id/contribute`, receipt upload | initiative contribution/payment | current evidence uses receipt/manual contribution, not Moyasar gateway |
| Events / event detail | Event list/detail; attendees | RSVP attending/cancelled | `GET /api/occasions`, `GET /api/occasions/:id`, `POST /api/occasions/:id/rsvp` | event registration status | cancel confirmation exists; attendance branch needs live data |
| FamilyTreeView / BranchDetail | Branch list; branch member list; add child sheet | Open branch; add child | `GET /api/tree/branches`, `GET /api/family-tree/member/:id`, `POST /api/family-tree/add-child` | family tree child relationship | branch list mapping corrected; branch detail still needs backend-safe branch member mapping |
| MyFamilyTreeView / AddAncestorView | Ancestor/children cards; add ancestor sheet | Add ancestor/close | `GET /api/family-tree/my-branch`, `POST /api/family-tree/add-ancestor` | ancestor/child relationship request | duplicate/cycle handling not runtime-tested |
| NotificationsView | Notification list | Open/mark read | `GET /api/member/notifications`, `PUT /api/member/notifications/:id/read` | notification read state | now shows load/authorization errors instead of silently showing empty state |
| PushNotificationManager / settings | iOS permission status; FCM token registration; settings switches | Request permission; clear/local settings actions | `POST /api/notifications/push/register` | device token | simulator prompt appeared before login; delivery not proven |
| StatementView | Payments list, yearly rows, subscription summary | Load statement/payment history | `GET /api/subscriptions/member/subscription/payments`, `GET /api/subscriptions/member/subscription` | payments and subscription balances | totals need comparison with admin report after real payment |
| EditProfileView | Editable profile fields; date of birth DatePicker; photo picker | Save profile; upload profile photo; close | `GET /api/members/:id`, `PUT /api/members/mobile/profile`, `POST /api/members/mobile/photo` | member profile/photo | upload failure and same-photo reselect handling present but untested |
| MemberCardView | Digital card rendering | Share card; close error fallback | local rendering from user/member model | generated image/share sheet | source comments mention blank share-sheet bug fixed by assigning image before showing sheet; device share needs test |
| LoanRequestsHomeView / wizard | Eligibility; requested amount; birth date; salary; obligations; document image pickers; legal acknowledgement | New request; next/back; submit; retry; cancel request in detail | `GET /api/loans/eligibility-check`, `GET /api/loans/me`, `POST /api/loans`, `GET /api/loans/me/:id`, `DELETE /api/loans/me/:id` | loan_requests, loan documents/status history | multipart attachments and eligibility edge cases need production-like test |
| MarriageRequestsHomeView / form/detail | National ID; spouse name; spouse ID; marriage date; contract image; signatures/status/history | Submit; sign; cancel; open detail | `GET /api/marriage-support/eligibility-check`, `GET /api/marriage-support/me`, `POST /api/marriage-support`, `GET /api/marriage-support/me/:id`, `POST /api/marriage-support/me/:id/sign`, `DELETE /api/marriage-support/me/:id` | marriage support requests/signatures/history | member sign/cancel branches depend on backend status |

## Current Readiness

The iOS app is the active member payment client and is technically wired for Moyasar online payment, but payment testing remains intentionally out of scope for the current session/auth sprint.

The post-login API contract issues found earlier have been corrected in the iOS source for auth verify, member profile restoration, statement history, member notifications, and family branch list. The remaining blocker is full Simulator UI traversal: the app builds and launches, and the production API accepts the fresh login token, but desktop UI automation could not click/type inside Simulator.

The source contains:

- Moyasar SDK import
- Gateway session creation
- Moyasar checkout sheet
- Payment completion callback
- Backend verification call
- Arabic success/error messages

Additional source evidence:

- `APIEndpoint.baseURL` points directly to `https://api.alshailfund.com`.
- `DEMO_MODE` is present in `AuthViewModel.swift` and currently set to `false`; if changed, it can bypass real authentication with a demo user.
- `PushNotificationManager` requests iOS alert/badge/sound permission and registers an FCM token through `/api/notifications/push/register`.
- Loan and marriage support workflows are active member-facing iOS flows, not only admin concepts.

## Not Yet Proven

This discovery performed an authenticated member login and manual native UI traversal, but did not perform a live payment. Therefore, the current business statement is:

The iOS Moyasar path exists in source and production backend gateway routes are live. The session/auth blocker is cleared for the tested Simulator path. A controlled payment test can now be scheduled, with the statement payment-list caveat documented and no admin/report proof yet.

## iOS Risks

- Resolved: successful login was previously followed by repeated HTTP `401` responses from the Simulator app runtime.
- Resolved: stored-token launch previously trusted Keychain token existence without backend verification.
- Resolved: iOS session verification now uses the deployed backend contract and restores member profile.
- Resolved: iOS no longer uses legacy `/api/member-statement` or admin `/api/notifications` for the tested member screens.
- Current caveat: statement summary shows complete paid values while the payment-list section says no payments.
- First-run notification permission appears immediately over the login form.
- `DEMO_MODE` exists in source and must remain `false` for production/App Store builds.
- No evidence yet that a live card payment completes from the App Store target.
- No Apple Pay flow was discovered in the iOS code; current evidence is card checkout via Moyasar `CreditCardView`.
- If backend and iOS disagree on response field names, the checkout sheet will fail to construct `PaymentRequest`.
- iOS endpoint map points directly to production API. Debug/test builds can touch production unless credentials and environment are controlled.
- The gateway flow creates a local payment before Moyasar checkout; abandoned checkout should be monitored so pending gateway rows do not accumulate.

## iOS Session/Auth Fix Sprint Update - 2026-06-13

Scope: session/auth and member page endpoint alignment only. Payment gateway code was not changed and payment was not tested.

Files inspected before editing:

- `AlShuailFund/AlShuailFund/App/AppState.swift`
- `AlShuailFund/AlShuailFund/Core/Network/APIEndpoint.swift`
- `AlShuailFund/AlShuailFund/Core/Network/NetworkManager.swift`
- `AlShuailFund/AlShuailFund/Core/Network/TokenManager.swift`
- `AlShuailFund/AlShuailFund/Features/Auth/Services/AuthService.swift`
- `AlShuailFund/AlShuailFund/Features/Auth/ViewModels/AuthViewModel.swift`
- `AlShuailFund/AlShuailFund/Features/AllViews.swift`
- `AlShuailFund/AlShuailFund/Models/Models.swift`
- backend auth, member, notification, statement, subscription, and family-tree route files

Implemented iOS fixes:

- `TokenManager` now verifies Keychain save/update/delete status and avoids silently keeping stale tokens.
- `AppState.checkAuth()` verifies stored sessions with `POST /api/auth/verify`, refreshes `newToken` if returned, and restores full member profile from `GET /api/member/profile`.
- Login and forced-password-change flows now fail visibly if token persistence fails.
- iOS no longer calls the legacy root `/api/member-statement`; statement history uses `/api/subscriptions/member/subscription/payments`.
- Notifications now call member-safe `/api/member/notifications` and use `PUT /api/member/notifications/:id/read`.
- Notifications UI now displays an error state for authorization/session failures instead of hiding them as "no notifications".
- Family branch list now uses `/api/tree/branches` and decodes `members_count`, `member_count`, and `memberCount`.

Validation performed:

- `xcodebuild` for iPhone 17 Simulator: succeeded.
- Production API probe with fresh member token:
  - login: HTTP `200`, token returned.
  - `POST /api/auth/verify`: HTTP `200`.
  - `GET /api/member/profile`: HTTP `200`.
  - subscriptions, statement payments, initiatives, news, events, diyas, member notifications, family branches, and my-branch: HTTP `200`.
  - legacy `/api/member-statement`: HTTP `404`, now avoided by iOS.
  - legacy/admin `/api/notifications`: HTTP `403`, now avoided by iOS.
- Simulator install and launch succeeded; screenshot captured at `/tmp/alshuail-ios-session-sprint.png`.

Remaining blockers:

- Payment gateway was not tested by rule.
- Statement summary/payment-list consistency needs follow-up: the summary shows paid/remaining values, but the list says no payments.
- Branch detail/family member traversal beyond `MyFamilyTreeView` is not fully validated.
- `GET /api/user/profile/notifications` returned `500` in API discovery; current iOS notification settings are local permission controls, but backend preference persistence remains a separate blocker if wired later.
- Admin/report visibility after payment is still untested and belongs to the next phase after controlled payment.

iOS ready for controlled payment test: **YES**, from the session/auth and manual page traversal perspective. Payment remains intentionally untested in this sprint.
