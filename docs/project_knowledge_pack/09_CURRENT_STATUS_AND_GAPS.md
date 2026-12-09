# Current Status and Gaps

## Completed or Strongly Implemented

- Backend Express API with many mounted route modules.
- Direct PostgreSQL connection via `pg` and a compatibility query builder.
- JWT-based auth, password auth, OTP support, and role-based route gates.
- Admin dashboard with major sections for members, subscriptions, payments, payment approvals, bank transfers, loans, marriage support, initiatives, diyas, reports, settings, documents, and member documents.
- Mobile PWA with protected member routes, payments, profile, statements, family tree, news, initiatives, events, and notifications.
- Firebase push notification backend/client support.
- Ultramsg and Twilio WhatsApp service implementations.
- Document upload/storage migration to local filesystem.
- Bank transfer request workflow.
- Fund balance and reconciliation snapshot endpoints/schema.
- Loan request workflow with member/admin/Brouj route trees and migrations.
- Marriage support workflow with signatures, linked initiatives, and migrations.
- Backend test structure is extensive.
- Admin TypeScript check passes.
- Mobile PWA lint passes.

## Partially Completed

- Payment gateway:
  - Feature flags/config placeholders exist.
  - iOS endpoint placeholders exist.
  - No active backend provider implementation was found.
- Native Flutter:
  - Feature source exists.
  - Current Flutter test fails because the test imports the wrong package name and expects `MyApp`.
- Native iOS:
  - Substantial SwiftUI source and App Store assets exist.
  - No XCTest/UITest files were found in active source.
- Staging:
  - Admin CI has staging build concepts.
  - Actual staging backend/mobile/native environments are UNKNOWN.
- Redis:
  - Optional cache service/config exists.
  - Runtime usage depends on `REDIS_URL`; production availability UNKNOWN.
- Crisis/member monitoring:
  - Backend routes and admin components exist.
  - Primary admin menu reachability was not verified from `StyledDashboard.tsx`.

## Appears Unfinished or Inconsistent

- Backend deployment artifacts:
  - `alshuail-backend/render.yaml` still references Render/Supabase variables.
  - Current docs/workflows point to VPS/PM2/PostgreSQL.
- Port conventions:
  - Backend config defaults to `5001`.
  - Backend Dockerfile exposes `3001`.
  - Admin dev env points to `http://localhost:3001`.
- API base URL conventions differ:
  - Admin production env: `https://api.alshailfund.com/api`.
  - Mobile PWA source default: `https://api.alshailfund.com/api`.
  - Flutter source: `https://api.alshailfund.com/api`.
  - iOS source: `https://api.alshailfund.com` plus `/api/...` paths.
- Root `.env.example` still includes Supabase/Railway-era configuration, while backend `.env.example` marks Supabase deprecated.
- `database/migrations/001_fund_balance_schema.sql` contains placeholder data migration value `PLACEHOLDER_REPLACE_WITH_ACTUAL`.
- Payment status naming may need review across older balance triggers and newer `paid` standardization migration.

## Appears Broken

- `flutter test` fails:
  - `test/widget_test.dart` imports `package:alshuail_flutter/main.dart`.
  - `pubspec.yaml` declares package `alshuail_app`.
  - Test expects `MyApp`, which was not found by the test compiler.
- Flutter test output includes repeated `open_file:macos` default plugin warnings.
- Active npm audit failures:
  - Backend: high/moderate advisories.
  - Admin: critical advisory.
  - Mobile: high advisory.

## Blocks or Friction for Future Development

- Dirty worktree with many pre-existing deletions/untracked files makes it hard to isolate changes and release safely.
- No single authoritative database schema snapshot.
- Incomplete CI coverage for mobile PWA, Flutter, and iOS.
- Payment gateway ambiguity could cause roadmap/planning errors if assumed live.
- Multiple auth/RBAC implementations make permission changes risky.
- Hardcoded production API URLs in native clients complicate staging and QA.
- Mixed historical docs may mislead future AI systems unless this pack is used as the current source of truth.

## Unknowns

- Current production server health.
- Current live database schema and migration history.
- Whether Firebase credentials are configured in production.
- Whether Redis is configured in production.
- Whether any external payment provider is configured outside this repository.
- App Store / Play Store current release status.
- Actual production backup/restore process.
