# Integrations

## Summary

| Integration | Evidence | Status |
| --- | --- | --- |
| Firebase Cloud Messaging | `alshuail-backend/src/services/firebaseService.js`, `alshuail-backend/src/utils/firebase-admin.js`, `alshuail-mobile/src/services/pushNotificationService.js` | Implemented; runtime depends on Firebase env vars |
| Ultramsg WhatsApp | `alshuail-backend/src/services/ultramsgService.js` | Implemented; runtime depends on `ULTRAMSG_INSTANCE_ID` and `ULTRAMSG_TOKEN` |
| Twilio WhatsApp | `alshuail-backend/src/services/twilioService.js` | Implemented as alternative/legacy WhatsApp path |
| PostgreSQL | `alshuail-backend/src/config/pgQueryBuilder.js` | Active primary data store |
| Local VPS file storage | `alshuail-backend/src/config/documentStorage.js` | Active local replacement for Supabase Storage |
| Redis | `alshuail-backend/src/services/cacheService.js`, `REDIS_URL` config | Optional; disabled if no `REDIS_URL` |
| Cloudflare Pages | `.github/workflows/cloudflare-pages-deploy.yml`, `wrangler.toml` | Admin deployment |
| KNET/payment gateway | Config flags/placeholders only | Not verified as implemented |
| ERP/POS systems | Keyword/source scan found no active ERP/POS integration | Not present/UNKNOWN |
| Brouj partner | Loan workflow role/routes exist | Workflow present; external API integration UNKNOWN |

## Firebase Cloud Messaging

Backend flow:

```mermaid
flowchart LR
  Client["PWA / Flutter / iOS"] --> Register["Register FCM token"]
  Register --> API["/api/device-tokens or /api/notifications/push/register"]
  API --> DB["device_tokens"]
  AdminEvent["Payment / loan / notification event"] --> NotificationService["notificationService / firebaseService"]
  NotificationService --> FCM["Firebase Admin SDK"]
  FCM --> Device["Member device"]
```

Important files:

- `alshuail-backend/src/services/firebaseService.js`
- `alshuail-backend/src/utils/firebase-admin.js`
- `alshuail-backend/src/routes/push-notifications.routes.js`
- `alshuail-backend/src/routes/deviceTokenRoutes.js`
- `alshuail-backend/migrations/20250125_create_device_tokens_table.sql`
- `alshuail-mobile/src/services/pushNotificationService.js`
- `alshuail-mobile/public/firebase-messaging-sw.js`

Runtime requirements:

- `FIREBASE_PROJECT_ID`
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`
- Mobile PWA public Firebase/VAPID values from `alshuail-mobile/.env.example`

If Firebase env vars are missing, backend code logs that push notifications are disabled.

## WhatsApp Messaging

### Ultramsg

Primary/simple WhatsApp service according to comments in `ultramsgService.js`.

Data flow:

```mermaid
flowchart LR
  Login["Member requests OTP"] --> API["/api/otp or password OTP route"]
  API --> OTP["secureOtp / whatsappOtpService"]
  OTP --> Ultramsg["Ultramsg API"]
  Ultramsg --> WhatsApp["Member WhatsApp"]
```

Important files:

- `alshuail-backend/src/services/ultramsgService.js`
- `alshuail-backend/src/services/whatsappOtpService.js`
- `alshuail-backend/src/routes/otp.routes.js`
- `alshuail-backend/src/utils/secureOtp.js`

### Twilio

Twilio WhatsApp service is implemented with message/media support.

Important file:

- `alshuail-backend/src/services/twilioService.js`

Runtime requirements:

- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_PHONE_NUMBER`

## Payment Gateways

Active payment gateway implementation was not verified.

Evidence:

- `alshuail-backend/src/config/env.js` has `PAYMENT_GATEWAY_ENABLED=false` and `IOS_PAYMENT_GATEWAY_ENABLED=false` by default.
- `alshuail-backend/__tests__/unit/config/paymentGatewayConfig.test.js` verifies disabled/inert defaults.
- `AlShuailFund/.../APIEndpoint.swift` includes placeholders for `/api/payments/gateway/session` and `/api/payments/gateway/session/:id/verify`.
- `alshuail-mobile/public/support/index.html` mentions KNET in support copy.
- `docs/specs/003-supabase-to-vps-migration/spec.md` mentions K-Net as payment gateway integration.
- No active backend gateway service for KNET/MyFatoorah/Tap was found in `alshuail-backend/src/services`.

Current implemented payment data flow appears to be:

```mermaid
flowchart LR
  Member["Member app"] --> PaymentRecord["Create mobile payment record"]
  PaymentRecord --> Upload["Upload bank transfer receipt"]
  Upload --> Pending["Pending payment approval queue"]
  Pending --> Admin["Financial admin approves/rejects"]
  Admin --> DB["payments / documents_metadata / balances"]
```

Important files:

- `alshuail-backend/src/routes/payments.js`
- `alshuail-backend/src/controllers/paymentsController.js`
- `alshuail-backend/src/services/paymentProcessingService.js`
- `alshuail-admin-arabic/src/components/PaymentApprovals/PaymentApprovalQueue.tsx`
- `alshuail-admin-arabic/src/services/paymentApproval.service.ts`

## Bank Transfers

Implemented as an internal workflow, not an external bank API integration.

Data flow:

```mermaid
flowchart LR
  Member["Member"] --> Request["Submit bank transfer request + receipt"]
  Request --> API["/api/bank-transfers"]
  API --> DB["bank_transfer_requests"]
  Admin["Admin/financial manager"] --> Review["Approve or reject"]
  Review --> DB
```

Important files:

- `alshuail-backend/src/routes/bankTransfers.js`
- `alshuail-backend/src/controllers/bankTransfersController.js`
- `alshuail-backend/src/services/bankTransferService.js`
- `alshuail-backend/migrations/create_bank_transfer_requests.sql`
- `alshuail-admin-arabic/src/components/Payments/BankTransferRequests.tsx`

## ERP Systems

No active ERP integration was found in the active source scan.

Status: UNKNOWN / not present in active code.

## POS Systems

No active POS or point-of-sale integration was found in the active source scan.

Status: UNKNOWN / not present in active code.

## Local File Storage

Documents are stored on the VPS/local filesystem, not Supabase Storage.

Data flow:

```mermaid
flowchart LR
  Client["Admin/member upload"] --> Multer["Multer memory upload"]
  Multer --> Storage["documentStorage.js writes file"]
  Storage --> Disk["UPLOAD_DIR/member-documents/..."]
  Storage --> Metadata["documents_metadata"]
  API["Express/Nginx"] --> PublicURL["/uploads or /api/uploads"]
```

Important files:

- `alshuail-backend/src/config/documentStorage.js`
- `alshuail-backend/server.js`
- `alshuail-backend/migrations/create-documents-metadata-table.sql`

## Cloudflare Pages

Admin deployment uses Cloudflare Pages.

Important files:

- `.github/workflows/cloudflare-pages-deploy.yml`
- `wrangler.toml`

## External APIs Mentioned but Not Verified as Active

- Supabase: deprecated by comments in `alshuail-backend/.env.example` and replaced by direct PostgreSQL/local storage. Some migration/docs artifacts still mention Supabase.
- Railway/Render: historical/alternate deployment references exist. Current workflows state VPS/PM2 and Cloudflare Pages.
- Email/SMTP: root `.env.example` includes placeholders, but no active email service implementation was verified.
