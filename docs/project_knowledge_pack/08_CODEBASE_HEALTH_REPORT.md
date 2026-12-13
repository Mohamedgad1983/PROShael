# Codebase Health Report

## Scope

This report is based on static source discovery plus non-mutating validation commands. No features, refactors, or dependency upgrades were implemented.

## Validation Commands Run

| Command | Result |
| --- | --- |
| `npm --prefix alshuail-backend run type-check` | Passed |
| `npm --prefix alshuail-admin-arabic run type-check` | Passed |
| `npm --prefix alshuail-mobile run lint` | Passed |
| `flutter --version` | Flutter 3.38.5 stable; tool reports newer Flutter available |
| `flutter pub outdated --json` | Completed; many packages outdated, including direct packages |
| `flutter test` | Failed; starter test imports wrong package name |
| `npm audit --json --audit-level=moderate` root | Passed, 0 vulnerabilities |
| Backend `npm audit --json --audit-level=moderate` | Failed, 2 vulnerabilities |
| Admin `npm audit --json --audit-level=moderate` | Failed, 1 critical vulnerability |
| Mobile `npm audit --json --audit-level=moderate` | Failed, 1 high vulnerability |
| JS `npm outdated --json` for root/backend/admin/mobile | Completed; multiple outdated dependencies |

Full backend Jest suite was not run during this documentation pass.

## Code Quality

Strengths:

- Clear multi-application boundaries documented in `docs/PROJECT_STRUCTURE.md`.
- Backend is modularized into routes, controllers, services, middleware, utils, migrations, and tests.
- Backend tests are extensive by file count and include unit, integration, e2e, security, and performance folders.
- Admin TypeScript check currently passes.
- Mobile PWA lint currently passes.
- Config centralization exists in `alshuail-backend/src/config/env.js`.
- Direct PostgreSQL access is isolated behind a compatibility query builder.

Concerns:

- Admin frontend is very large relative to other apps and has many dashboard variants/styles; this increases maintenance cost.
- Auth/RBAC patterns are duplicated across several middlewares and local route implementations.
- Some legacy names remain after architecture migration, especially Supabase-compatible API names over PostgreSQL/local storage.
- API URL and port conventions are inconsistent across docs, env files, Dockerfiles, and clients.
- Native clients have weaker automated validation than backend/admin.

## Technical Debt

High-signal candidates:

- Canonical schema consolidation: database schema knowledge is spread across migrations, root migrations, RBAC schema, and docs.
- Deployment cleanup: `alshuail-backend/render.yaml` conflicts with current VPS/PostgreSQL deployment direction.
- API config unification: admin/mobile/Flutter/iOS each define API base URLs differently.
- Auth/RBAC consolidation: `auth.js`, `rbacMiddleware.js`, `roleExpiration.js`, and route-local middleware should be reviewed as a system.
- Payment gateway clarity: config and client placeholders exist without verified backend service implementation.
- Flutter test/package mismatch: `pubspec.yaml` package name is `alshuail_app`, but `test/widget_test.dart` imports `package:alshuail_flutter/main.dart`.

## Risks

- Security advisories from npm audit:
  - Backend: high transitive `@grpc/grpc-js`, moderate direct `joi`.
  - Admin: critical transitive `shell-quote`.
  - Mobile: high transitive `@grpc/grpc-js`.
- Flutter `open_file` plugin metadata warnings appear during `flutter test`.
- Backend Dockerfile exposes port `3001`; backend default config/docs use `5001`.
- Admin development env points to `http://localhost:3001`; backend config defaults to `5001`.
- Root `.env.example` still includes Supabase/Railway-era values, while backend env example says Supabase is deprecated.
- Worktree is dirty with many pre-existing deletions/untracked files. This complicates safe change review and release tagging.

## Missing or Weak Tests

- Backend has broad tests, but full suite was not executed in this pass.
- Admin has targeted tests under component folders and one `src/tests/integration.test.js`.
- Mobile PWA has no test files found in `alshuail-mobile/src` during the scan.
- Flutter has only `test/widget_test.dart`, and it currently fails to compile.
- Native iOS active XCTest/UITest files were not found.
- CI workflows were not found for mobile PWA, Flutter, or native iOS.

## Outdated Dependencies

JavaScript examples from `npm outdated`:

- Root: Playwright and dotenv are behind latest/wanted versions.
- Backend: Express latest major is 5.x while installed/current resolved is 4.x; Helmet, Firebase Admin, Twilio, Redis, uuid, eslint, c8, node-fetch, pdfkit, pg, joi, axios, Jest-related packages have available updates.
- Admin: React/React DOM 19 patch updates available; TypeScript 4.9 is far behind latest; ESLint 8 is behind latest; React Router, Recharts, Tailwind, Playwright, Lucide, React PDF, and testing-library packages have updates.
- Mobile PWA: React 18 is behind React 19; Vite 6 is behind latest 8; Firebase, Tailwind, Axios, React Router, and types packages have updates.
- Flutter: `flutter pub outdated` reports many newer package versions; direct outdated examples include Firebase packages, GoRouter, Flutter local notifications, local_auth, share_plus, permission_handler, image_picker, google_fonts, flutter_svg, connectivity_plus, and build tooling.

No dependencies were upgraded.

## Refactoring Candidates

Do not treat these as implementation instructions; they are planning candidates only.

- Normalize API base URL handling across all clients.
- Reduce duplicate auth and RBAC code paths after an access-control review.
- Separate legacy compatibility wrappers from new PostgreSQL-native database code with clear ownership docs.
- Consolidate dashboard variants and large CSS files only after product/design review.
- Establish a canonical DB schema snapshot and migration application checklist.
- Remove or quarantine stale deployment artifacts after confirming production deployment path.

## Health Assessment

- Backend: Medium risk, mature, broad tests, active advisories.
- Admin: Medium-High risk, large surface area, type-check passes, critical transitive advisory.
- Mobile PWA: Medium risk, lint passes, limited test evidence, high transitive advisory.
- Flutter: High risk for release confidence until tests and package naming are fixed.
- Native iOS: Medium-High risk due to lack of discovered automated tests and hardcoded production API URL.
