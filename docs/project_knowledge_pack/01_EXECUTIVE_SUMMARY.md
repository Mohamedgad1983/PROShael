# Executive Summary

## System

The Al-Shuail Family Management System is a bilingual Arabic/English family fund platform for صندوق عائلة شعيل العنزي. It manages family members, subscriptions, payments, bank-transfer receipts, financial reports, family-tree data, notifications, occasions, initiatives, diyas, crisis-related records, refundable loan requests, and marriage-support requests.

Evidence:

- Root overview: `README.md`
- Backend API entry point: `alshuail-backend/server.js`
- Admin web app entry point: `alshuail-admin-arabic/src/App.tsx`
- Mobile PWA entry point: `alshuail-mobile/src/App.jsx`
- Flutter app entry point: `alshuail-flutter/lib/main.dart`
- Native iOS API mapping: `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Core/Network/APIEndpoint.swift`

## Business Purpose

The system supports administration of a family fund: member records, branch membership, subscription balances, payment tracking, receipt approval, member self-service, family tree visibility, fundraising initiatives, blood-money collections, crisis/assistance workflows, and audit-backed financial operations.

The current source also includes newer workflow modules for:

- Refundable loan requests: `alshuail-backend/src/routes/loans.js`
- Marriage support requests: `alshuail-backend/src/routes/marriageSupport.js`
- Social-security onboarding fields: `alshuail-backend/migrations/20260427_add_social_security_fields.sql`

## Primary Users

- Super admins and admins managing the fund and member records.
- Financial managers handling subscriptions, payments, approvals, expenses, fund balance, reports, bank transfers, and reconciliation.
- Operational/admin users handling occasions, initiatives, diyas, documents, notifications, and family-tree data.
- Family members using mobile/PWA/native apps to view their profile, balance, payments, notifications, family tree, initiatives, news, and request workflows.
- Brouj partner users for the loan workflow, based on the `brouj_partner` role in `alshuail-backend/src/middleware/rbacMiddleware.js`.
- Marriage committee roles: `marriage_committee_chair` and `committee_witness`, also defined in `alshuail-backend/src/middleware/rbacMiddleware.js`.

## Current Maturity Level

Maturity appears high for the backend and admin dashboard, with significant source volume and test coverage:

- Backend source: about 56.7k lines under `alshuail-backend/src` plus `server.js`.
- Admin source/styles: about 173k lines under `alshuail-admin-arabic/src`.
- Mobile PWA source: about 10.9k lines under `alshuail-mobile/src`.
- Flutter source: about 16.8k lines under `alshuail-flutter/lib`.
- SwiftUI source: about 11.6k lines under `AlShuailFund`.
- Backend tests: 107 unit files, 44 integration files, 6 e2e workflow files, 5 security files, and 2 performance files under `alshuail-backend/__tests__`.

Maturity is uneven across clients:

- Backend: mature and broad.
- Admin dashboard: mature and broad, with TypeScript check passing.
- Mobile PWA: operational and lint passing.
- Flutter app: feature-rich source exists, but current starter test fails because it imports the wrong package name.
- Native iOS app: substantial SwiftUI implementation exists, but no active XCTest/UITest files were found.

## Production Status

The repository and documentation describe an operational production system.

Verified production-facing evidence:

- API domain in source/docs: `https://api.alshailfund.com`
- Admin domain in source/docs: `https://alshailfund.com`
- Mobile PWA domain in source/docs: `https://app.alshailfund.com`
- Backend production command in `alshuail-backend/package.json`: `node --env-file=.env.production server.js`
- Backend server logs identify production platform as VPS/API: `alshuail-backend/server.js`
- Cloudflare Pages deployment workflow: `.github/workflows/cloudflare-pages-deploy.yml`
- VPS/PM2 deployment instructions: `.github/workflows/backend-ci-cd.yml`

Production credentials and live server state were not verified from this local workspace. Mark live operational health as UNKNOWN without server access.

## High-Level Architecture

```mermaid
flowchart LR
  Admin["Admin Dashboard\nReact + TypeScript + CRACO\nalshuail-admin-arabic"] --> API["Backend API\nNode.js + Express\nalshuail-backend"]
  PWA["Member PWA\nReact + Vite\nalshuail-mobile"] --> API
  Flutter["Flutter App\nProvider/Riverpod"] --> API
  IOS["Native iOS\nSwiftUI MVVM"] --> API
  API --> PG["PostgreSQL\nVPS/self-hosted"]
  API --> Uploads["Local Upload Storage\nUPLOAD_DIR / /uploads"]
  API --> FCM["Firebase Cloud Messaging"]
  API --> WhatsApp["Ultramsg / Twilio WhatsApp"]
  Admin --> CF["Cloudflare Pages"]
  PWA --> VPS["VPS/Nginx static hosting"]
  API --> PM2["VPS/PM2 process"]
```

## Executive Assessment

- Estimated project completion: 82%.
- Technical risk level: Medium-High.
- Production readiness: Production-capable and apparently already deployed, but with notable operational, dependency, and consistency risks.
- Recommended next step: run a focused stabilization audit covering production environment parity, security advisories, payment-gateway status, mobile/native test coverage, and stale deployment artifacts before planning new features.
