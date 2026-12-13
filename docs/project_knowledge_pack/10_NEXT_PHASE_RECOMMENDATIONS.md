# Next Phase Recommendations

These are planning recommendations only. No implementation was performed.

## Top Priorities

1. Stabilize security posture.
   - Review npm audit advisories in backend/admin/mobile.
   - Confirm whether advisories affect production bundles/runtime.
   - Audit local and deployment secret handling without exposing values.

2. Establish environment and deployment truth.
   - Decide the authoritative backend port, deployment target, and env structure.
   - Mark `render.yaml` as legacy or remove it in a future cleanup after approval.
   - Document production/staging parity and current VPS/PM2/Nginx paths.

3. Create a canonical database map.
   - Generate a schema snapshot from the live database.
   - Reconcile `diyas` vs `diya_cases`, payment status names, users/members role storage, and fund-balance migrations.
   - Confirm which migrations have actually run in production.

4. Clarify payment strategy.
   - Mark current production payments as manual/bank-transfer/receipt approval unless a gateway is verified.
   - If gateway work is planned, define provider, schema, webhook verification, reconciliation, and rollback plan before implementation.

5. Improve mobile/native release confidence.
   - Add CI checks for mobile PWA.
   - Fix Flutter test/package mismatch in a dedicated task.
   - Add iOS build/test verification or at least documented manual QA.

## Suggested Roadmap

### Phase 1: Discovery Closure and Risk Burn-Down

- Verify production environment variables and service health.
- Export live DB schema and compare with migrations.
- Resolve documentation contradictions around VPS/Render/Supabase/Railway.
- Confirm app-store/native release state.
- Inventory secrets and rotate any exposed or stale credentials if needed.

### Phase 2: Quality Gates

- Add or enable CI for `alshuail-mobile`.
- Add Flutter test/build CI once package/test mismatch is fixed.
- Add iOS build/test or documented Xcode archive validation.
- Run full backend Jest suite and record coverage.
- Add dependency/security monitoring policy.

### Phase 3: Architecture Review

- Review auth/RBAC duplication and define one canonical access-control model.
- Review API base URL and environment handling across all clients.
- Review database migration organization and create a migration playbook.
- Review document storage permissions and URL exposure model.

### Phase 4: Product Planning

- Confirm which modules are active in production:
  - loans
  - marriage support
  - crisis
  - member monitoring
  - payment approvals
  - bank transfers
  - push notifications
- Define next feature roadmap only after production parity and risk review.

## Quick Wins

- Add a short `docs/ENVIRONMENTS.md` that states current local/staging/production URLs and ports.
- Add a `docs/DATABASE_SCHEMA_SOURCE.md` explaining where schema truth comes from.
- Add a CI workflow for `alshuail-mobile` lint/build.
- Replace or document stale root `.env.example` Supabase/Railway references.
- Document payment gateway status explicitly as disabled/not implemented unless verified.
- Add a release checklist that includes `npm audit`, type-checks, mobile lint, backend tests, and native build checks.

## High-Risk Areas

- Financial correctness: payments, balances, snapshots, expenses, diyas, bank transfers.
- Authorization: multi-role expiration and route-level role checks.
- Payment approval and future payment gateway flows.
- Uploaded documents: legal/sensitive records and public URL exposure.
- Native apps: hardcoded production API URLs and limited automated tests.
- Database migration drift between docs, migrations, and production.

## Recommended Next Step

Run a formal stabilization sprint before feature planning:

1. Freeze feature work.
2. Verify live production schema and environment.
3. Resolve security advisories or document accepted risk.
4. Fix/enable minimal CI for all shipped clients.
5. Produce an architecture decision record for payment gateway status and deployment target.

## Final Assessment

- Estimated project completion: 82%.
- Technical risk level: Medium-High.
- Production readiness assessment: operational/production-capable, but not clean enough for low-risk expansion without a stabilization pass.
- Recommended next step: production parity and security stabilization audit.
