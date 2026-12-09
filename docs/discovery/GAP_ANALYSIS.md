# Gap Analysis

Date: 2026-06-13

## Critical Gaps

### Resolved on 2026-06-13. iOS authenticated session no longer breaks immediately after login

Original authenticated Simulator pass on 2026-06-13:

- Member login API returned HTTP `200`.
- The iOS app then sent protected requests that returned repeated HTTP `401`.
- Dashboard displayed the Arabic session-expired error.
- Subscriptions, initiatives, news, events, statement, and diya pages failed inside the app.
- Fresh-token API probes from the same account could read subscriptions, initiatives, news, occasions, diyas, and subscription payments, so the backend data is not globally down.

Fixes completed:

- iOS now requires successful token persistence before marking login authenticated.
- Cold launch verifies the stored token through deployed backend session verification and restores member profile.
- Statement and notifications now use member-compatible deployed endpoints.
- Notifications surface request errors instead of converting every failure into an empty state.

Manual iPhone 17 Simulator validation after the fix:

- Login succeeded.
- App relaunch restored the session and opened the dashboard without returning to login.
- Dashboard, subscriptions, initiatives, news, events, statement, diyas, notifications, profile, member card, family tree, contacts, notification settings, requests, loan detail, marriage support, edit profile, change password, and about app opened without 401/crash.
- Payment was intentionally not tested.

### Resolved on 2026-06-13. iOS statement and notification endpoints are aligned

Original runtime probes with a fresh member token showed:

- `/api/member-statement` returns HTTP `404`, while iOS uses it for statement screens.
- `/api/notifications` returns HTTP `403`, while iOS currently shows an empty notification state instead of an authorization/error state.

Current status:

- iOS no longer uses legacy `/api/member-statement` for the tested statement screen.
- iOS no longer uses admin `/api/notifications` for member notification listing.
- Statement opens and shows a valid summary, but the payment list is empty while the summary says paid amount is complete. This remains a data/UX caveat, not an auth/route blocker.
- Notifications open and show `لا توجد إشعارات` with no hidden 403 observed in logs.

### 1. Production code is ahead of GitHub

Production reports:

`main...origin/main [ahead 3]`

Impact: a rebuild or fresh deploy from GitHub may remove live Moyasar backend files.

Required action: push or PR the production gateway commits into the canonical repository after reviewing the diff.

### 2. Local source does not contain production gateway files

Local workspace has gateway feature flags, but not the actual production files:

- `paymentGatewayController.js`
- `moyasarService.js`
- gateway route imports in `payments.js`

Impact: local testing can falsely report the gateway missing, while production is live.

### 3. No authenticated end-to-end payment proof yet

Verified:

- API health is healthy.
- Gateway route is live.
- Gateway route is auth-protected.
- iOS app contains Moyasar payment flow.
- Owner clarified the active member payment channel is iOS only; PWA payment behavior is out of scope for this phase.

Not verified:

- Member login to payment screen.
- Card payment completion.
- Backend payment status update to `paid`.
- Webhook delivery from Moyasar.
- Admin/report visibility.

## High Gaps

### 4. Admin post-payment reporting unverified

Admin surfaces exist, but no gateway transaction was followed through Payments, Statements, and Reports.

Unauthenticated admin routing was verified: `/admin/dashboard` redirects to `/login`. The remaining gap is authenticated workflow proof, not public exposure of the dashboard shell.

Required action:

1. Log in with an approved admin test account.
2. Open every active `StyledDashboard` sidebar section.
3. Capture screenshots and network evidence for Payments, Payment Approvals, Bank Transfers, Member Statements, Reports, Settings, Members, Family Tree, News, Notifications, Expenses, Loans, Marriage Support, Initiatives, and Diyas.
4. After a controlled iOS payment, verify that the transaction appears in admin Payments, Member Statement, and financial reports.

### 5. Webhook verification still needs a live attempt proof

Official Moyasar docs checked on 2026-06-12:

- [Webhook Reference](https://docs.moyasar.com/api/other/webhooks/webhook-reference/) documents `secret_token` as part of the webhook object.
- [Create Webhook](https://docs.moyasar.com/api/other/webhooks/create-webhook/) uses `shared_secret` when registering a webhook.
- [Webhook Attempts](https://docs.moyasar.com/api/other/webhooks/attempts/list-attempts/) exposes delivery results including `result`, `response_code`, and response body.

This makes the production controller's `req.body.secret_token` check consistent with the current documented webhook object. The remaining gap is not the contract shape; it is proving a real Moyasar attempt reaches the endpoint and receives a `2xx` response after a payment event.

### 6. CSRF behavior differs between local and production source

Production has a gateway CSRF skip. Local source currently does not. Mobile API calls may fail in any environment that lacks the skip.

### 7. Production CSRF token endpoint returns 500

Read-only production probe on 2026-06-12:

- `GET https://api.alshailfund.com/api/csrf-token`
- Result: HTTP `500`
- Body: `Security token generation failed`

Source context:

- `src/routes/csrf.js` documents this as the endpoint that should generate a CSRF token for frontend form submissions.
- `src/middleware/csrf.js` generates the token through `csrf-csrf`.
- `src/config/env.js` requires `CSRF_SECRET` in production, with an empty fallback if it is not provided.

Impact: any browser workflow that depends on fetching a CSRF token may fail or silently avoid CSRF coverage. This does not currently block the iOS Moyasar session probe because that route is auth-protected and production has a gateway CSRF skip, but it is a production security/reliability issue.

Required action: verify production `CSRF_SECRET`, confirm frontend usage of `/api/csrf-token`, and add an operational health check for token generation.

## Medium Gaps

### 8. iOS first-run notification prompt covers login

The simulator screenshot shows the notification permission prompt over the login form. This is not a payment blocker, but it can confuse first-time members.

### 9. Apple Pay not discovered in current iOS flow

Current iOS evidence is credit card checkout through Moyasar SDK. Apple Pay needs separate verification if required for launch.

### 10. No rollback runbook documented for payment gateway

Feature flags exist, but the operational rollback procedure should be documented:

- disable `IOS_PAYMENT_GATEWAY_ENABLED`
- restart PM2 with updated env
- verify gateway returns disabled status
- keep manual/bank-transfer flow available

### 11. Several admin write buttons appear non-persistent in inspected source

Source inspection found admin controls that look interactive but may not persist:

- Payments Tracking `جديد` button logs “Opening payment creation modal” instead of opening a confirmed create flow.
- Hijri Diyas add modal `إضافة` button prevents default, logs `diyaData`, and closes the modal in the inspected snippet.
- System Settings `handleSave` sets a local `saved` flag without a backend request in the inspected component.

These may be legacy or inactive paths, but they should be verified during authenticated admin walkthrough because they look like production controls.

### 12. Admin role/navigation model is inconsistent

Source inspection found three role/navigation layers that do not fully align:

- `AdminRoute` allows `admin`, `super_admin`, `moderator`, and `financial_manager` into `/admin/*`.
- `RoleContext` defines domain roles including `family_tree_admin` and `occasions_initiatives_diyas_admin`.
- The active `StyledDashboard` sidebar renders a broad unfiltered menu, while `RoleBasedNavigation` contains a more granular role-filtered menu that does not appear to be the routed admin shell.

Impact: a role may be valid in the business model but unable to enter `/admin/*`, or may enter the admin shell and see screens that backend APIs later reject.

Required action: during the implementation phase, unify route guards, sidebar visibility, and backend roles around one canonical RBAC contract.

### 13. iOS production/test separation is weak

The native app source points `APIEndpoint.baseURL` directly to `https://api.alshailfund.com`. This is operationally simple, but it means debug/simulator builds can touch production if a real token is used.

Also, `DEMO_MODE` exists in `AuthViewModel.swift` and is currently `false`; this should be guarded in release checks so it cannot accidentally ship enabled.

### 14. Resolved. iOS persisted-token launch rehydrates current user

Earlier source inspection found that `AppState.checkAuth()` marked the app authenticated when a Keychain access token existed, without populating `currentUser` on cold launch.

Current status: the iOS app now verifies the stored token, restores `/api/member/profile`, and was manually relaunched from the iPhone 17 Simulator back into the authenticated dashboard.

Remaining action: keep this as a regression test before App Store release.

### 15. Unknown admin sections have no explicit fallback

`StyledDashboard` derives `activeSection` from `/admin/{section}` and renders content only for known `activeSection === ...` checks. No explicit fallback screen was found for unknown section ids.

Impact: an authenticated user opening a typo or stale admin URL can see the dashboard shell/header with no clear "not found" explanation.

Required action: in a later implementation phase, add an in-shell not-found state or redirect unknown sections to `/admin/dashboard`.

### 16. Legacy mock subscription state still exists in the admin shell

`StyledDashboard` initializes mock subscription plans into `localStorage.subscriptionPlans` when `activeSection === 'subscriptions'` and no plans are saved locally.

Impact: this may be harmless legacy state, but it can confuse debugging if any subscription component still reads from this localStorage key instead of the live API.

Required action: during authenticated runtime discovery, check whether any subscription UI displays mock plan names/amounts or whether this state is unused.

## Suggested Closure Criteria

The payment phase should be considered closed only after:

1. iOS login stores and uses the fresh token correctly after login. Done on 2026-06-13.
2. iOS protected pages load successfully after login: dashboard, subscriptions, initiatives, news, events, family tree, statement, diyas, profile, notifications. Done on 2026-06-13, with statement payment-list caveat.
3. Production gateway backend code is committed and pushed.
4. A member test account completes a small live or approved test payment.
5. Moyasar dashboard shows the payment.
6. Backend payment row is `paid`.
7. Admin payment/report/statement screens show the transaction.
8. Webhook attempt is successful in Moyasar dashboard.
9. Rollback flags are documented and tested.

## Technical Debt And Security Findings

| Severity | Finding | Evidence | Impact | Recommended action |
|---|---|---|---|---|
| Resolved | iOS login succeeded but follow-up API calls returned 401 | Earlier 2026-06-13 Simulator logs: login `200`, protected requests `401`; later manual pass no longer reproduced it | Member app can now load protected post-login pages in the tested Simulator path | keep regression test before payment and before release |
| Resolved | iOS session verification contract was wrong | iOS now verifies and restores profile with deployed backend contract | Stored session restoration works after relaunch | keep backend contract documented and covered by tests |
| Resolved | iOS statement route was mismatched | Legacy `/api/member-statement` remains 404 but iOS no longer uses it for tested statement | Statement opens; payment list/summary mismatch remains a data/UX caveat | investigate why summary is complete while list says no payments |
| Resolved | iOS notifications hid authorization failure | Member notification route opens and no hidden 403 was observed in Simulator logs | Members now see the member notification empty state rather than admin-route failure | keep explicit error UI for future notification failures |
| Critical | Production gateway code is not in local/source baseline | VPS is ahead of origin; local lacks controller/service | Future deploy can remove online payments | reconcile production commits into GitHub |
| High | Admin token storage inconsistency | services use `auth_token`; login source stores `token` | screens may redirect despite successful login | standardize auth token contract after discovery phase |
| High | Static route shadowing risk | `approval.routes.js` and `documents.js` route ordering | `/stats`, `/config/categories`, `/stats/overview` may hit dynamic handlers | add route-order tests and reorder in implementation phase |
| High | Payment gateway webhook delivery not live-proven | official docs include `secret_token`, but no attempt was observed after payment | webhook may still fail due endpoint, secret mismatch, timeout, or response code | verify Moyasar webhook attempts after controlled payment |
| High | Production CSRF token endpoint fails | `GET /api/csrf-token` returns HTTP 500 | browser clients may fail secure form setup or skip CSRF coverage | verify `CSRF_SECRET` and add endpoint health check |
| Medium | Multiple payment flows overlap | gateway, receipt upload, bank transfer, pay-on-behalf | duplicated pending/paid states | define canonical payment lifecycle |
| Medium | Admin role/navigation mismatch | `AdminRoute`, `RoleContext`, and `StyledDashboard` role behavior do not align | users may see screens they cannot operate or be blocked from intended screens | define one RBAC contract and apply it to route guards, sidebar, and backend |
| Medium | First-run iOS notification prompt blocks login | simulator screenshot | user confusion on first launch | defer prompt until after login or settings screen |
| Medium | Production write tests avoided | no real member payment executed | readiness not business-proven | run controlled test with known member |
| Medium | Reports/gateway fields not runtime-confirmed | admin authenticated screens not traversed | finance may not see gateway detail | verify with transaction after test payment |
| Medium | Admin controls may be non-persistent | source shows log/local-state-only handlers for selected buttons | user sees action but data may not change | verify each control under authenticated session |
| Medium | iOS points directly to production API | `APIEndpoint.baseURL` is production URL | simulator/debug actions can affect production | add environment separation in later implementation phase |
| Medium | iOS demo auth flag exists | `DEMO_MODE=false` currently | accidental enablement would bypass real auth | add release guard/test in later implementation phase |
| Resolved | iOS user state was not rehydrated on launch | stored token previously set `isAuthenticated` without loading `currentUser`; 2026-06-13 relaunch restored dashboard/member state | returning member dashboard/profile identity is restored in the tested Simulator path | keep relaunch regression test before release |
| Low | Unknown admin section has no fallback | `StyledDashboard` only renders known `activeSection` values | stale/typo URL can show empty admin shell | add in-shell not-found redirect/state |
| Low | Admin shell writes mock subscription plans to localStorage | `StyledDashboard` subscriptions effect | possible confusion with live subscription data | verify/remove legacy local state later |
| Low | Some docs still rely on source inference | no admin credentials used | incomplete role/screen proof | add credentialed walkthrough with screenshots |

## iOS Session/Auth Fix Sprint Status - 2026-06-13

Scope completed in this sprint:

- Fixed iOS Keychain token persistence so a successful login does not silently continue with a missing or stale token.
- Fixed stored-session restoration to verify with `POST /api/auth/verify` and then restore member profile from `GET /api/member/profile`.
- Corrected iOS statement mapping away from legacy root `/api/member-statement` to the working subscription payment history route.
- Corrected member notifications away from admin `/api/notifications` to `/api/member/notifications`.
- Fixed notifications UI behavior so auth/permission failures are visible errors, not empty states.
- Corrected family branch list mapping to `/api/tree/branches`.

Validation evidence:

| Check | Result |
|---|---|
| iOS build for iPhone 17 Simulator | Pass |
| Member login API | HTTP `200`, token returned |
| Session verify | `POST /api/auth/verify` HTTP `200` |
| Member profile | HTTP `200` |
| Subscriptions | HTTP `200` |
| Statement payment history | HTTP `200` |
| Initiatives, news, events, diyas | HTTP `200` |
| Member notifications | HTTP `200` |
| Family branch list | HTTP `200` |

Manual Simulator walkthrough after fixes:

| Screen | Result |
|---|---|
| Login | Pass |
| Relaunch session restoration | Pass |
| Dashboard | Pass |
| Subscriptions | Pass |
| Initiatives | Pass, empty state |
| News and news detail | Pass |
| Events | Pass, empty state |
| Statement | Pass, summary shown; payment-list caveat |
| Diyas | Pass, empty state |
| Notifications | Pass, empty state |
| Profile | Pass |
| Member card | Pass |
| Edit profile | Pass, no save submitted |
| Change password | Pass, no password submitted |
| Family tree | Pass, no add action submitted |
| Contacts | Pass, no call/QR action |
| Notification settings | Pass, no toggles changed |
| Requests hub | Pass |
| Loan requests and detail | Pass, no new/cancel action |
| Marriage support | Pass, empty state; no new request |
| About app | Pass |
| Legacy root member statement | HTTP `404`, no longer used by iOS |
| Legacy/admin notifications | HTTP `403`, no longer used by iOS |

Remaining gaps after this sprint:

- No payment gateway test was performed by rule.
- Statement summary/payment-list consistency needs follow-up: summary shows paid/remaining values, but the payment list says no payments.
- Branch detail/family member traversal beyond the tested `MyFamilyTreeView` is not fully validated.
- Notification settings backend preference route returned `500` during discovery. The current iOS settings view uses local iOS permission state, but server-side preference persistence remains unclosed if required.
- Admin/report visibility after payment is still untested and belongs to the next phase after controlled payment.

Payment readiness decision: **YES for a controlled iOS payment test**. The session/auth layer is fixed, app relaunch restores the member session, and the requested non-payment iOS screens were traversed manually without 401/crash. The actual payment path remains intentionally untested.
