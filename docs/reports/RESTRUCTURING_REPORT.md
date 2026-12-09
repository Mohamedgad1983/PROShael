# PROShael Project Restructuring Report

**Date**: April 4, 2026
**Scope**: Full monorepo directory restructuring
**Risk Level**: Low (no application code modified)
**Reversibility**: Full (all files preserved in archive/)

---

## 1. What Was Wrong With the Old Structure

**Root-level chaos (30+ items):** The monorepo root had 12 markdown files, 2 zip archives, a WhatsApp screenshot, a Python script, a test receipt, date-named folders, and application folders all at the same level. There was no visual separation between what matters (the apps) and what doesn't (temp files, old docs).

**IOSALSHAIL was a 4000+ file project mirror:** A complete copy of the entire PROShael project (backend, admin, mobile, flutter) sitting inside itself. It contained Android build artifacts and a slightly newer Flutter version but was effectively dead weight consuming massive disk space.

**Documentation scattered across 6+ locations:** Root markdown files, `claudedocs/`, `docs/`, `specs/`, `12-02-26/`, plus docs inside each subproject. No developer could find anything without searching the entire repo.

**Temp/debug files mixed with production:** `test_receipt.txt`, `test-results-*.json`, `build.zip`, `databaseFrom SupbaseTovps.zip`, `WhatsApp Image...jpeg` all living alongside production code.

**Duplicate folders:** `claudedocs/` existed at root AND inside backend. `docs/` existed at root AND inside backend. `screenshots/` existed at root AND inside backend.

**Loose utility scripts:** `generate_scope_of_work.py` at root, `verify-all.sh` buried in a date-named folder, 10 server/utility scripts loose in the admin project root, `fix-initiatives.js` loose in mobile root.

**Empty backup folder:** `AlShuailFund_xcodeproj_BACKUP` contained just a 7-line XML workspace file occupying a top-level directory slot.

---

## 2. What Was Changed

### Root Level — Files/Folders Moved to `archive/`

| Item | Reason |
|------|--------|
| `IOSALSHAIL/` | Full project mirror/backup (4000+ files) |
| `AlShuailFund_xcodeproj_BACKUP/` | Nearly empty Xcode workspace backup |
| `12-02-26/` | Date-named verification folder |
| `12-02-26.zip` | Archive of the above |
| `databaseFrom SupbaseTovps.zip` | One-time migration archive |
| `test_receipt.txt` | Test artifact |
| `WhatsApp Image 2026-02-20...jpeg` | Miscellaneous screenshot |

### Root Level — Files Moved to `docs/`

| File | New Location |
|------|-------------|
| `VERIFICATION_REPORT.md` | `docs/reports/` |
| `STORAGE_FIX_COMPLETE.md` | `docs/reports/` |
| `DEPLOY_STORAGE_FIX.md` | `docs/reports/` |
| `FIX_STORAGE_ACTION_PLAN.md` | `docs/reports/` |
| `SIDEBAR_FIX_SPEC.md` | `docs/reports/` |
| `App_Store_Reviewer_Notes.md` | `docs/ios/` |
| `Apple_Rejection_Fix_Plan.docx` | `docs/ios/` |
| `CLAUDE_CODE_KITS_Expenses_System.md` | `docs/analysis/` |
| `alshuail-admin-prd-v2.md` | `docs/analysis/` |
| `specs/*` (6 spec folders) | `docs/specs/` |
| `claudedocs/*` (3 analysis files) | `docs/analysis/` |
| `docs/ARCHITECTURE.md` | `docs/architecture/` |
| `docs/API.md` | `docs/architecture/` |

### Root Level — Files Moved to `scripts/`

| File | New Location |
|------|-------------|
| `generate_scope_of_work.py` | `scripts/` |

### Subproject Cleanup — `alshuail-admin-arabic`

| Item | Action |
|------|--------|
| 10 loose server/utility scripts | Moved to `tools/` subfolder |
| `build.zip` | Moved to `archive/` |
| `test-results/` | Moved to `archive/` |
| `testsprite_tests/` | Moved to `archive/` |
| `test-ui.html` | Moved to `archive/` |

### Subproject Cleanup — `alshuail-backend`

| Item | Action |
|------|--------|
| `test-results-temp.json` | Moved to `archive/temp-files/` |
| `test-results-analysis.json` | Moved to `archive/temp-files/` |

### Subproject Cleanup — `alshuail-mobile`

| Item | Action |
|------|--------|
| `fix-initiatives.js` | Moved to `scripts/` |

### Subproject Cleanup — `alshuail-flutter`

| Item | Action |
|------|--------|
| `04_FLUTTER_AUTH_FILES.zip` | Moved to `archive/` |

### References Updated

| File | Change |
|------|--------|
| `alshuail-admin-arabic/package.json` | `build:emergency` path → `tools/build-emergency.js` |
| `alshuail-admin-arabic/package.json` | `build:optimized` path → `tools/webpack.optimize.js` |
| `CLAUDE.md` | Architecture tree updated to reflect new structure |
| `README.md` | Directory tree updated to reflect new structure |

---

## 3. What Was Intentionally Left Unchanged

| Item | Reason |
|------|--------|
| All `src/` directories | Application code — zero risk tolerance |
| All `node_modules/` | Dependency trees — never touch |
| All `.env` files | Security-sensitive |
| All `.git/` directories | Version history |
| `AlShuailFund/` (iOS app) | Active Xcode project — framework conventions |
| Backend `scripts/`, `migrations/`, `database-scripts/` | Active operational scripts |
| Backend `archive/old-supabase-scripts/` | Already properly archived |
| Backend `claudedocs/`, `docs/` | Subproject-local docs — kept in place |
| Admin `src/`, configs (craco, tailwind, vite, tsconfig) | Framework files |
| Mobile deploy scripts (`deploy.sh`, etc.) | Active deployment tooling |
| Flutter `04_FLUTTER_AUTH_FILES/` folder | Reference code (kept; only zip archived) |
| Root `README.md`, `CLAUDE.md`, `CHANGELOG.md` | Essential root files |
| Root `package.json`, `wrangler.toml` | Config/deployment files |
| `.github/`, `.claude/`, `.specify/`, `.serena/` | Tooling configs |
| `database/`, `screenshots/` | Active project folders |

---

## 4. Validation Results

| Check | Result |
|-------|--------|
| Backend `server.js` syntax | PASS |
| Backend config imports (`database.js`, `env.js`) | PASS |
| Admin `package.json` valid JSON | PASS |
| Admin script paths updated | PASS |
| Mobile `package.json` valid JSON | PASS |
| Wrangler build path valid | PASS |
| All docs properly relocated (52 files) | PASS |
| All archive items preserved (7 items) | PASS |
| No orphaned references in CLAUDE.md | PASS |
| No orphaned references in README.md | PASS |
| No orphaned references in GitHub Actions | PASS |

---

## 5. Final Structure

```
PROShael/
├── README.md
├── CLAUDE.md
├── CHANGELOG.md
├── .gitignore
├── .env.example
├── .mcp.json
├── package.json
├── package-lock.json
├── wrangler.toml
│
├── .github/                          # CI/CD workflows
├── .claude/                          # Claude Code config
├── .specify/                         # Task management templates
│
├── alshuail-backend/                 # Express.js API (Port 5001)
│   ├── src/                          #   Application code
│   ├── __tests__/                    #   Jest test suites
│   ├── scripts/                      #   Operational scripts
│   ├── migrations/                   #   SQL migrations (34 files)
│   ├── database-scripts/             #   DB optimization scripts
│   ├── config/                       #   Config files
│   ├── archive/                      #   Old Supabase scripts + temp files
│   ├── docs/                         #   Backend-specific docs
│   └── claudedocs/                   #   Backend analysis docs
│
├── alshuail-admin-arabic/            # React 18 Admin Dashboard (Port 3002)
│   ├── src/                          #   Application code (12 modules)
│   ├── scripts/                      #   Build/deploy scripts
│   ├── tools/                        #   Server utilities & build helpers
│   ├── public/                       #   Static/PWA assets
│   ├── archive/                      #   Old test results & build artifacts
│   └── [config files]               #   craco, tailwind, vite, tsconfig, etc.
│
├── alshuail-mobile/                  # React + Vite Mobile PWA (Port 5173)
│   ├── src/                          #   Application code
│   ├── scripts/                      #   Fix/utility scripts
│   ├── public/                       #   PWA assets
│   └── [deploy scripts]             #   deploy.sh, deploy-production.sh, etc.
│
├── alshuail-flutter/                 # Flutter Native App (Android/iOS)
│   ├── lib/                          #   Dart source code
│   ├── test/                         #   Unit & widget tests
│   ├── android/, ios/                #   Platform configs
│   ├── assets/                       #   App images
│   ├── archive/                      #   Auth files zip
│   └── 04_FLUTTER_AUTH_FILES/        #   Auth reference code
│
├── AlShuailFund/                     # Native iOS SwiftUI App
│   ├── AlShuailFund/                 #   Xcode project + Swift source
│   └── AppStore_Screenshots/         #   App Store submission assets
│
├── docs/                             # CONSOLIDATED DOCUMENTATION HUB
│   ├── architecture/                 #   ARCHITECTURE.md, API.md
│   ├── specs/                        #   6 feature specifications
│   ├── reports/                      #   5 verification/fix reports
│   ├── ios/                          #   App Store notes, rejection fix
│   ├── analysis/                     #   PRD, expenses analysis, plans
│   └── migrations/                   #   (reserved for migration docs)
│
├── database/                         # Root-level DB schemas
├── scripts/                          # Root-level utility scripts
├── screenshots/                      # Responsive design screenshots
│
└── archive/                          # QUARANTINED legacy/backup files
    ├── IOSALSHAIL/                   #   Full project mirror (4000+ files)
    ├── AlShuailFund_xcodeproj_BACKUP/#   Empty Xcode backup
    ├── 12-02-26/                     #   Date-named verification folder
    ├── 12-02-26.zip
    ├── databaseFrom_SupbaseTovps.zip
    ├── test_receipt.txt
    └── whatsapp-screenshot.jpeg
```

---

## 6. What Should Be Cleaned Up in a Second Pass

1. **Delete `archive/IOSALSHAIL/`** — After confirming the Android `.aab` build artifact and Flutter version bump (v1.0.1, targetSdk 35) have been captured or are no longer needed. This alone frees ~4000+ files.

2. **Delete empty `claudedocs/` and `specs/` at root** — They're empty but couldn't be removed due to filesystem permissions. Remove them when working from the actual machine.

3. **Consolidate admin `.md` files** — 8 markdown files at `alshuail-admin-arabic/` root (HIJRI guides, PWA docs, etc.) could be moved into a local `docs/` subfolder within that project.

4. **Consolidate mobile `.md` files** — 5 changelog/integration markdown files at `alshuail-mobile/` root could be similarly organized.

5. **Backend `logs/` directory** — Contains active log files. Consider adding to `.gitignore` if not already there.

6. **Review `alshuail-flutter/04_FLUTTER_AUTH_FILES/`** — Decide if this reference code folder is still needed or can be fully archived.

7. **Root `node_modules/`** — Only used for root-level Playwright tests and Supabase scripts. Consider if these deps should live at root or be moved into a dedicated `tests/` workspace.
