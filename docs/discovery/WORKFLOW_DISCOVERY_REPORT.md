# Workflow Discovery Report

Date: 2026-06-12

## Member Online Payment Workflow

Scope note: this online payment workflow is iOS-only. The Mobile PWA should not be treated as an active payment channel for the current rollout.

Current intended workflow:

1. Member logs into iOS app with phone/password.
2. iOS stores token through `TokenManager`.
3. Member opens subscription payment flow.
4. Member chooses self or another member.
5. iOS calls `POST /api/payments/gateway/session`.
6. Backend creates a pending local payment row with:
   - payer
   - beneficiary
   - amount
   - `payment_method = moyasar`
   - `gateway_provider = moyasar`
   - gateway status and amount fields
7. Backend returns a public checkout config to iOS.
8. iOS opens Moyasar `CreditCardView`.
9. Moyasar completes, fails, or cancels.
10. iOS calls `POST /api/payments/gateway/session/{payment_id}/verify`.
11. Backend fetches Moyasar payment by secret key, checks amount/currency, and updates local payment status.
12. Moyasar webhook can also update the local payment row.
13. Admin sees the result in payment/admin reporting surfaces.

iOS payment contract:

- Session request body: `amount`, `notes`, `planId`, `memberId`.
- Session response fields expected by iOS: `payment_id`, `publishable_key`, `amount_minor`, optional `currency`, `description`, `gateway_session_id`.
- Moyasar SDK result passed back to backend: `gateway_payment_id`.
- Verify endpoint response fields expected by iOS: `payment_id`, `status`, optional `provider`, `gateway_payment_id`, `failure_reason`.
- `PaymentRequest` is only created if `publishable_key` exists and `amount_minor > 0`.

Controlled verification checklist:

1. Use an approved real or sandbox-equivalent member account.
2. Confirm login succeeds in iOS and the token is stored.
3. Start a minimum-value subscription payment from `PaymentFlowView`.
4. Confirm `POST /api/payments/gateway/session` returns a checkout payload.
5. Complete card payment in Moyasar checkout.
6. Confirm iOS calls `/api/payments/gateway/session/{payment_id}/verify`.
7. Confirm Moyasar dashboard shows the payment as paid or failed with a clear reason.
8. Confirm Moyasar webhook attempt reaches `https://api.alshailfund.com/api/payments/gateway/moyasar/webhook`.
9. Confirm backend `payments` row status, method, gateway provider, and gateway payment id.
10. Confirm admin payment/report/member statement surfaces show the transaction.
11. Confirm no duplicate manual pending payment row was created for the same action.

## Existing Alternative Payment Workflows

The app still supports receipt/manual-style workflows:

- Mobile subscription payment: `/api/payments/mobile/subscription`
- Receipt upload: `/api/payments/mobile/upload-receipt`
- Bank transfer: `/api/bank-transfers`
- Pay-on-behalf: present in payment/bank transfer flows

This matters because online Moyasar should not remove the fallback/manual path until end-to-end reconciliation is proven.

## Admin Payment Workflow

Admin surfaces discovered:

- `PaymentsTracking`
- `PaymentApprovalQueue`
- `BankTransferRequests`
- `MemberStatementSearch`
- `FinancialReportsSimple`
- `PaymentAnalytics`

Expected operational workflow:

1. Finance/admin reviews payments.
2. Manual transfers may still require approval.
3. Moyasar-paid payments should become `paid` after verification/webhook.
4. Reports/statements should include the updated status and payment method.

## Notification Workflow

The iOS app requests notification permission on first run. Push infrastructure exists through:

- iOS `PushNotificationManager`
- Backend `/api/notifications/push`
- Backend `/api/device-tokens`

The simulator showed the notification permission prompt over the login page. This is functional, but may affect first-run UX.

## Auth Workflow

Observed auth surfaces:

- Admin email/password login via `/api/auth/login`
- iOS/member password login via `/api/auth/password/login`
- OTP routes remain available as fallback
- iOS exposes the password creation endpoint; first-login/forced-change behavior still needs authenticated runtime verification
- Browser runtime check confirmed unauthenticated `/admin/dashboard` redirects to `/login`
- iOS source contains `DEMO_MODE=false`; if toggled, it bypasses real auth with a demo token/user and must remain disabled for production.
- iOS persisted-token launch currently checks Keychain token existence but does not rehydrate `currentUser` from `/api/auth/verify` in inspected source; returning-session identity display needs runtime testing.

## Workflow Gaps

- No authenticated iOS payment was completed during this discovery.
- No admin authenticated verification was performed after enabling Moyasar.
- No reconciliation report was exported after a gateway payment.
- Production gateway code is ahead of the local repository state.
- Some admin controls appear local/log-only from source and require authenticated runtime verification before being treated as operational workflows.

## Workflow Matrix

| Workflow | Start point | Actors | Steps | APIs | Tables/entities | Decision points / risks |
|---|---|---|---|---|---|---|
| Member registration | Admin creates/imports member or public token | super_admin, member | create/import member -> issue token -> member completes profile -> approval if configured | `/api/members`, `/api/members/admin/import`, `/api/members/complete-profile/:token`, `/api/approvals/*` | members, approvals, audit_logs | token expiry, duplicate phone/member number, approval route order |
| Admin login | `/login` | admin roles | enter email/password -> JWT stored -> `/admin/dashboard` | `/api/auth/login`, `/api/auth/verify` | users/admin auth fields | localStorage key consistency |
| iOS member login | iOS `LoginView` | member | country/phone/password -> JWT -> dashboard or forced password change | `/api/auth/password/login`, `/api/auth/password/create-password` | members auth fields | first-login branch, OTP fallback |
| Online subscription payment | iOS `PaymentFlowView` | member, Moyasar, backend | create session -> checkout -> verify -> webhook update -> admin/report visibility | `/api/payments/gateway/session`, `/verify`, `/moyasar/webhook` | payments | amount/currency mismatch, abandoned checkout, webhook secret payload |
| Manual receipt payment | iOS payment flow fallback | member, financial manager | create payment -> upload receipt -> pending queue -> approve/reject | `/api/payments/mobile/subscription`, `/api/payments/mobile/upload-receipt/:id`, `/api/payments/pending`, `/api/payments/:id/status` | payments, documents_metadata | receipt file validation, pending queue SLA |
| Bank transfer/pay-on-behalf | Mobile/admin bank transfer screens | member, financial manager | submit receipt -> list queue -> approve/reject | `/api/bank-transfers`, `/api/bank-transfers/:id/approve`, `/reject` | bank_transfer_requests, payments | duplicate payment, rejection reason |
| Payment approval | Admin `payment-approvals` | super_admin, financial_manager | list pending -> inspect receipt/gateway fields -> set paid/cancelled | `/api/payments/pending`, `/api/payments/pending/stats`, `/api/payments/:id/status` | payments | gateway-paid rows should not need manual approval unless status pending |
| Notifications | Admin notification center, iOS registration | admin/finance, member | register token -> create/broadcast notification -> mark read | `/api/notifications`, `/api/notifications/push/register`, `/api/notifications/:id/read` | notifications, device_tokens | Firebase credentials, permission prompt, stale tokens |
| Loans | iOS requests hub, admin loan list | member, fund staff, Brouj partner | eligibility -> submit docs -> admin/Brouj review -> member detail/cancel | `/api/loans/*`, `/api/admin/loans/*`, `/api/brouj/loans/*` | loan request tables, documents | partner filtering, file upload, status transitions |
| Marriage support | iOS requests hub, admin marriage list | member, committee, chairman | eligibility -> submit/sign -> review -> cancel/approve | `/api/marriage-support/*`, `/api/admin/marriage-support/*` | marriage support tables | signature requirement, chairman workflow |
| Family tree | Admin tree, iOS tree | member, tree admin | view branches -> add child/ancestor -> approve/assign relationships | `/api/family-tree/*`, `/api/tree/*` | members, family relationships | unassigned members, cycle/duplicate relationships |
| Reports/statements | Admin reports, member statement | finance/admin/member | search member -> generate statement/report -> export | `/api/member-statement/*`, `/api/statements/*`, `/api/reports/*` | members, payments, subscriptions, expenses | Arabic export formatting, gateway payment inclusion |

## Workflow Data Ownership Notes

- `payments` is the central ledger-like table for subscriptions, gateway payments, manual receipt payments, initiative/diya contributions, and on-behalf payment metadata.
- `bank_transfer_requests` is the queue/control table for bank transfers and pay-on-behalf requests before financial approval.
- `documents_metadata` is the shared attachment table used by receipts and member documents.
- `loan_requests` and `marriage_support_requests` are separate domain workflows, each with supporting document/status/signature tables.
- `fund_balance_snapshots` supports reconciliation and should be checked after major payment/expense cycles.

## Detailed Status Ladders From Admin Services

### Loan Requests

Source: `alshuail-admin-arabic/src/services/loanService.ts`.

| Status | Arabic label | Main actor/action observed |
|---|---|---|
| `draft` | مسودة | Member-side preparation |
| `submitted` | تم الاستلام | Request is visible to fund staff |
| `under_fund_review` | قيد المراجعة | Fund staff calls `/admin/loans/:id/start-review` |
| `approved_by_fund` | تمت الموافقة الأولية | Fund staff calls `/admin/loans/:id/approve` |
| `forwarded_to_brouj` | محال إلى بروز الريادة | Fund staff calls `/admin/loans/:id/forward` |
| `brouj_processing` | قيد المعالجة | Brouj-side processing path |
| `najiz_uploaded` | تم رفع إقرار ناجز | Brouj uploads file to `/brouj/loans/:id/upload-najiz` |
| `fee_collected` | تم استكمال المعالجة | Brouj confirms fee via `/brouj/loans/:id/confirm-fee` |
| `ready_for_disbursement` | جاهز للصرف | Finance/fund staff can disburse |
| `completed` | تم الصرف | Fund records disbursement through `/admin/loans/:id/disburse` |
| `rejected` | مرفوض | Fund rejects with reason |
| `cancelled` | ملغي | Cancellation branch |

Operational risk: the service decides between `/admin/loans` and `/brouj/loans` using the role stored in browser localStorage. This must be tested with both a fund role and `brouj_partner` role.

### Marriage Support

Source: `alshuail-admin-arabic/src/services/marriageSupportService.ts`.

| Status | Arabic label | Main actor/action observed |
|---|---|---|
| `submitted` | تم الاستلام | Request is visible to committee/admin reviewers |
| `under_committee_review` | قيد مراجعة اللجنة | Committee starts review through `/admin/marriage-support/:id/start-review` |
| `data_entered` | تم إدخال البيانات | Committee enters support calculation inputs |
| `awaiting_signatures` | في انتظار التوقيعات | PDF/signature stage after data entry |
| `signatures_complete` | اكتملت التوقيعات | Witness/committee signature requirements complete |
| `approved_by_chairman` | اعتماد رئيس الصندوق | Chairman approves through `/chairman-approve` |
| `completed` | تم الصرف | Finance records disbursement through `/disburse` |
| `rejected` | مرفوض | Rejected with reason |
| `cancelled` | ملغي | Cancellation branch |

Key decision points include initiative linking, support calculation data entry, PDF generation, committee signature, witness signatures, chairman approval, and final disbursement. None of these write actions were executed in production during discovery.

## Backend Workflow Evidence

The following source files were inspected to tie workflows to implementation owners:

| Workflow | Backend ownership evidence | Operational observation |
|---|---|---|
| Online payment | Production-only `paymentGatewayController.js` and `moyasarService.js`; local route docs still show gateway drift | Live unauthenticated probe returns `401`, proving route is deployed and protected, but authenticated payment remains untested |
| Manual mobile payment | `src/routes/payments.js` -> `paymentsController.js`; mobile routes default missing `method` to `bank_transfer` | Receipt upload supports any multipart field name for iOS/backward compatibility |
| Payment approval | `payments.js` registers `/pending` before `/:id`; controller uses `PaymentProcessingService` | Route ordering is intentionally safe for pending queue |
| Subscriptions | `subscriptionRoutes.js` -> `subscriptionController.js` | Uses `subscription_plans`, `v_subscription_overview`, `subscriptions`, `payments`, and notification inserts |
| Bank transfers | `bankTransfers.js` -> `bankTransfersController.js` -> `bankTransferService.js` | Separate queue model exists for approval/rejection, distinct from direct payment rows |
| Loans | `loans.js` exports three routers mounted at `/api/loans`, `/api/admin/loans`, `/api/brouj/loans` | Roles split member, fund staff, and Brouj partner responsibilities |
| Marriage support | `marriageSupport.js` exports member/admin routers; controllers call marriage service, PDF service, status history service | Multi-stage signing and chairman approval are explicit backend workflow steps |
| Notifications | `notifications.js`, `push-notifications.routes.js`, `deviceTokenRoutes.js` | Uses `device_tokens` plus `notification_logs`; stale token cleanup should be part of operations |
| Family tree | `familyTree.js` inline handlers and `family-tree.routes.js` controller routes | Both legacy and newer tree API surfaces are mounted, so clients may depend on either |
| Reports/statements | `statementRoutes.js`, `memberStatementRoutes.js` | Uses `payments_yearly`, member balances, and database views/functions; gateway payment inclusion needs reconciliation testing |

This evidence does not replace runtime verification. It identifies the source owners for future debugging and the correct places to inspect when a production workflow diverges from UI behavior.
