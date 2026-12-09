# Executive Review

Date: 2026-06-12

Latest iOS authenticated update: 2026-06-13

## Direct Answer

Members are not yet safely ready to pay online from the iOS app. The current operational member payment channel is iOS only; the Mobile PWA is not part of the active payment rollout.

The backend payment gateway path is configured, but the authenticated iOS runtime pass found a blocker:

- Member login API succeeds.
- The iOS app then sends protected requests that return HTTP `401`.
- Several member pages fail to load after login.
- Payment was intentionally not tested.

The iOS path has the required Moyasar code and backend gateway wiring:

- Production API is healthy.
- Moyasar feature flags are enabled.
- Moyasar keys are configured.
- Webhook exists in Moyasar dashboard.
- Gateway session endpoint is live and protected.
- iOS app is wired to Moyasar SDK and the backend gateway endpoints.

However, the phase should not proceed to a payment attempt until the iOS session/token issue is fixed and the app can load protected member pages after login.

## Current Confidence

| Area | Status |
|---|---|
| Backend health | Confirmed |
| Moyasar env flags | Confirmed |
| Moyasar keys present | Confirmed, masked |
| Webhook configured | Confirmed from dashboard/user setup |
| Gateway route live | Confirmed |
| Gateway requires login | Confirmed |
| CSRF token endpoint | Failing: production returns HTTP 500 |
| Moyasar webhook contract | Confirmed from official docs; live attempt not yet proven |
| iOS build | Confirmed |
| iOS Moyasar flow | Confirmed from source |
| iOS authenticated login | Login API succeeds; app follow-up requests return 401 |
| iOS member pages after login | Blocked/partial: several screens fail due session/token issue |
| Authenticated member payment | Not tested by request; should wait until iOS session is fixed |
| Admin/report visibility | Not yet tested |
| Authenticated admin panel walkthrough | Not yet completed; source map only |
| Admin unauthenticated route protection | Confirmed |
| GitHub/source parity | Not safe yet |

## Current Payment Gate Status

As of the latest production checkpoint, online payment is backend-enabled but not iOS-business-ready:

- enabled flags are present,
- Moyasar keys are present,
- webhook is configured,
- backend health is HTTP `200`,
- unauthenticated gateway session creation returns HTTP `401`, which proves the route is deployed and protected.

The immediate blocker before any controlled transaction is iOS session handling. The app must use the fresh login token and load protected pages before payment can be tested safely.

## Business Summary

The platform is operational across backend, admin web, and native iOS for the current active scope. A Mobile PWA exists in the repository/platform history, but it is not the member payment channel being used now and should not be treated as a launch blocker for this payment phase.

The most important current milestone is Moyasar online payment for iOS members. Production is technically configured for this: the gateway is enabled, keys are present, webhook exists, and the iOS app builds with the Moyasar SDK and calls the gateway session/verify endpoints.

The business risk is not whether the iOS payment code path exists; it does. The risk is operational proof, admin-panel verification, and source-control safety. Production has payment gateway code ahead of GitHub, so future deployment safety is not yet acceptable.

## Scores

| Metric | Score | Rationale |
|---|---:|---|
| Current completion | 72% | Core modules exist, but authenticated iOS runtime now exposes a P0 session blocker |
| Production readiness | 64% | Backend health/gateway config are confirmed, but iOS member pages fail after login |
| Technical health | 60% | Source drift, CSRF failure, auth/session issues, route mismatches, and RBAC/menu mismatch reduce confidence |
| Payment readiness | 58% | Moyasar is enabled and iOS is wired, but member payment should wait until iOS auth/session works reliably |

## Main Decision

Do not announce “payment is fully live for all members” and do not start a payment test until iOS session handling is fixed.

The safer statement is:

“Online payment backend is enabled, but the iOS app needs a session/token fix before member payment testing.”

## Recommended Next Step

Fix and re-test iOS authentication:

1. Fix Keychain token save/load behavior and stale-token clearing.
2. Add or correct the backend session verification endpoint used by iOS.
3. Re-run Simulator login and confirm dashboard, subscriptions, initiatives, news, events, statement, diyas, notifications, profile, and family tree load correctly.
4. Only after that, run one controlled payment test and verify Moyasar, backend, admin, and member statement.

## Highest Risks

- Production gateway code is ahead of GitHub and can be lost during redeploy.
- iOS login succeeds but post-login requests return HTTP `401`.
- iOS `/api/auth/verify` session path returns HTTP `404`.
- iOS statement path `/api/member-statement` returns HTTP `404`.
- iOS notifications endpoint returns HTTP `403` but the UI shows empty state.
- No authenticated live payment has been observed end-to-end.
- Admin reporting for gateway payments is not yet proven.
- Webhook delivery/result needs confirmation from an actual Moyasar attempt.
- Production `GET /api/csrf-token` currently returns HTTP 500.
- Token/localStorage key mismatch may affect admin runtime reliability.
- Admin RBAC/menu behavior is inconsistent between `AdminRoute`, `RoleContext`, `RoleBasedNavigation`, and `StyledDashboard`.
- Some visible admin controls may be local/log-only and need authenticated runtime confirmation.
- iOS debug/simulator builds point to production API; controlled credentials are required during testing.

## Highest Opportunities

- Online payment can reduce manual receipt approvals.
- Existing admin approval/reporting surfaces can absorb gateway payments without a new admin product surface.
- iOS already has a clean native payment flow and can become the primary member payment channel.
- Feature flags allow fast rollback if gateway behavior is incorrect.

## Recommended 30-Day Plan

1. Fix iOS session/token handling and the missing verify/profile endpoint contract.
2. Re-run the authenticated iOS Simulator walkthrough and confirm all protected pages load.
3. Preserve and review the production gateway commits; merge them into GitHub.
4. Run one controlled live or approved test payment.
5. Verify Moyasar dashboard, webhook attempts, backend row status, admin payment screen, and member statement.
6. Create a short payment rollback runbook.
7. Fix CSRF token generation, route-order risks, token-key inconsistencies, and RBAC/menu mismatch in a separate implementation phase.
8. Capture authenticated screenshots for admin and iOS reports.

## Recommended 90-Day Plan

1. Standardize payment lifecycle across Moyasar, bank transfer, receipt upload, and pay-on-behalf.
2. Add automated regression tests for payment gateway routes, webhook handling, and reports.
3. Add admin filters/columns for gateway provider/status/reference.
4. Add reconciliation report between Moyasar settlements and internal payments.
5. Improve first-run iOS UX by moving notification permission after login.
6. Build a production observability dashboard for payment/webhook failures.

## Immediate Technical Priority

Fix iOS authentication/session handling first. Production gateway code still must be preserved in GitHub before future deployments, but member payment testing should wait until the app can reliably use the fresh login token.

## Phase Close Recommendation

Keep the phase open until:

- iOS login and protected page loading work without repeated `401` responses,
- iOS statement and notification endpoints are aligned,
- production gateway code is safely in GitHub,
- one real authenticated payment is verified,
- admin/report surfaces are confirmed,
- webhook delivery is confirmed.

## Objective Completion Audit

| Requirement | Current evidence | Status |
|---|---|---|
| Create `docs/discovery/` | Directory and required reports exist | Complete |
| Admin report | Source-based menu/screen/API inventory plus public login DOM and protected-route redirect checks | Partial: authenticated admin traversal and screenshots still missing |
| iOS report | Xcode build succeeded, simulator launched, authenticated member login tested, screenshot evidence captured | Partial: post-login pages expose a P0 session issue; payment intentionally not tested |
| API map | Route mounts, screen-to-API map, production gateway inspection, production table/FK inventory | Strong for static/schema map; row-level runtime behavior remains intentionally untested |
| Workflow report | Payment, auth, registration, approvals, bank transfer, notifications, loans, marriage, tree, reports | Strong source-based workflow map; runtime branches still need credentialed testing |
| Production reality audit | API health, gateway route, env mask, production-vs-local drift | Strong for read-only checks; write/payment/upload behavior intentionally untested |
| Architecture map | Context, payment sequence, admin/iOS, database relationship diagrams | Complete for high-level continuation context |
| Gap analysis | Critical/high/medium gaps with actions | Complete for current evidence |
| Executive assessment | summary, percentages, risks, 30/90-day plans | Complete for current evidence |

The objective is not fully complete because the original scope explicitly asks to log in to admin and navigate all available admin and iOS screens. Current admin evidence is source-based plus unauthenticated route protection only; it does not equal an authenticated admin panel review. Full proof requires approved admin credentials/test account access and, for payment closure, a controlled transaction.

## Continuation Checklist

The next operator should continue from these evidence-backed gaps:

1. Obtain an approved admin test account and document every authenticated admin section with screenshots.
2. Fix iOS session/token handling, then re-run iOS login, dashboard, subscriptions, notifications, profile, reports, family tree, initiatives, news, events, and diyas.
3. Execute one controlled low-value Moyasar payment only after explicit business approval and after iOS protected pages pass.
4. Verify the payment in Moyasar dashboard, backend `payments`, admin payments, member statement, and reports.
5. Reconcile the VPS `main...origin/main [ahead 3]` state into GitHub before any fresh deployment.
