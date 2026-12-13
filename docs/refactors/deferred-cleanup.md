# Deferred cleanup / refactors (Phase 3)

These items were identified in the hardening audit but are **not safe to apply
blindly**: each is live-mounted, routed, or needs a runtime check that a static
build can't give. Do them as reviewed PRs with the verification noted.

Checked against branch `fix/phase3-improvements` (December 2026). Production
backend deploys are release directories, not `git pull`; see the deploy section
of the root `CLAUDE.md`.

## 1. Duplicate backend controllers (live — merge, don't delete)
These pairs are BOTH mounted on different route trees, so they are duplicated,
not dead. Deleting one breaks its routes.

| Pair | Mounted at |
|------|-----------|
| `memberController.js` vs `membersController.js` | `member.js`/`receipts.js` vs `members.js` |
| `notificationController.js` vs `notificationsController.js` | `member.js` vs `notifications.js` |
| `memberMonitoringController.js` vs `membersMonitoringController.js` | `memberMonitoring.js` vs `members.js` |

**How to do it safely:** pick the canonical controller per pair, point both
routes at it, delete the other, and run the integration suite
(`npm run test:integration`, which needs the test database) plus a manual smoke
of each affected endpoint. (`memberController.js` already uses
`src/services/database.js`; it no longer depends on the Supabase compat shim.)

## 2. Admin tree-shaking is disabled (fix root cause, then re-enable)
`alshuail-admin-arabic/craco.config.js` disables `usedExports` and Terser
`dead_code` in production as a workaround for the access-control feature being
shaken away, together with the `src/force-include-access-control.ts` shim
(imported from `src/index.tsx`) and a `sideEffects` allowlist in
`package.json`. This bloats the deployed bundle.

**How to do it safely:**
1. Give the access-control package proper named exports and a correct
   `"sideEffects"` declaration so webpack keeps it.
2. Remove the `force-include-access-control` shim and its import.
3. Re-enable `usedExports` / drop the Terser `dead_code:false` overrides.
4. `npm run build` AND **runtime-verify** that Settings → Access Control still
   loads (a passing build is not enough: tree-shaking failures show up at
   runtime as a missing feature).

## 3. Leftover mobile-web files in the admin (orphan cleanup)
The admin's member/mobile UI has already been retired: `src/pages/mobile/*` is
gone and `/mobile/*` and `/member/*` now redirect to `/login` (members use the
native apps). What remains is unreferenced:
- `alshuail-admin-arabic/src/services/mobileApi.js`
- `alshuail-admin-arabic/src/components/mobile/` (`BottomNav.jsx`, `BottomNav.css`)
- `alshuail-admin-arabic/scripts/copy-mobile.js` (not wired into any
  `package.json` script)

**How to do it safely:** re-grep for imports of each file, delete them, then
`npm run type-check`, `npm run build` and the admin test suite. Whether the
standalone `alshuail-mobile/` PWA is still deployed is a separate decision.

## 4. Dead admin components (mostly done)
The 19 unreferenced admin files removed by origin/main commit 170ccf6 were
deleted in phase 3 after a build-gated check (0 references, type-check, admin
tests and a production build all passed). Still left: `utils/notificationTester.js`
and styles whose only importers were deleted (for example
`components/Dashboard/CompleteDashboard.css`). Remove them the same way:
verify 0 references (including dynamic `import()` and `React.lazy`), then
type-check, build and run the admin tests.

## 5. Consolidate the two PG pools / remove pgQueryBuilder
`src/config/pgQueryBuilder.js` opens a second `pg.Pool` (the app's real one is
`src/services/database.js`), so each backend instance holds about twice the
connections. It is NOT dead:
- `server.js` imports `testConnection` from `src/config/database.js`, which
  wraps `pgQueryBuilder.js`, so its pool loads at startup;
- `src/routes/tayseer.js` and `src/routes/tayseerStaff.js` import `pool` from
  `src/config/database.js`, so live Tayseer queries run on the second pool;
- many unit tests mock `src/config/database.js`.

Its buggy embedded-`select()` FK handling was the source of the historical
`members.members_family_branch_id_fkey does not exist` errors, but that path is
now dormant (family-tree uses raw SQL).

**How to do it safely:** add a `testConnection` (`SELECT 1` via the pool) to
`src/services/database.js`, point `server.js` and both Tayseer routes at
`src/services/database.js`, update the affected test mocks, confirm nothing else
imports `config/database.js`, then delete `config/database.js` and
`pgQueryBuilder.js`. Deploy as a new release, wait for the health check, and
verify the startup DB check and the Tayseer endpoints still work. This also
closes the audit's "two pools / connection exhaustion" finding.
