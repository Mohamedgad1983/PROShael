# Deployment and Infrastructure

## Servers and Domains

Evidence from repository docs and config:

- API: `https://api.alshailfund.com`
- Admin: `https://alshailfund.com`
- Mobile PWA: `https://app.alshailfund.com`
- Production VPS IP referenced in repository guidance: `213.199.62.185`
- Backend production path referenced in docs/workflows: `/var/www/PROShael/alshuail-backend`
- Mobile PWA production path referenced in docs: `/var/www/mobile`
- Backend PM2 process name referenced in project guidance: `alshuail-backend`

Live access to production servers was not performed. Actual current server health is UNKNOWN.

## Cloud Providers and Hosting

| Component | Hosting evidence | Status |
| --- | --- | --- |
| Backend API | VPS/PM2 deployment note in `.github/workflows/backend-ci-cd.yml` and `server.js` startup logs | Active target |
| Admin dashboard | Cloudflare Pages workflow and `wrangler.toml` | Active target |
| Mobile PWA | README/project instructions mention VPS/Nginx static path | Active target by docs; CI not found |
| Database | PostgreSQL through VPS/self-hosted config | Active target |
| Flutter/iOS apps | Native app store/mobile build artifacts | Store deployment status UNKNOWN |

## Containers

Dockerfiles exist:

- Backend: `alshuail-backend/Dockerfile`
- Admin: `alshuail-admin-arabic/Dockerfile`

Observed Docker notes:

- Backend Dockerfile uses Node 20 Alpine and exposes port `3001`, while backend runtime config defaults to port `5001`.
- Admin Dockerfile uses Node 18 Alpine for build and Nginx for runtime.
- No active `docker-compose*.yml` file was found outside archives.
- CI builds backend Docker image as a check but does not push it.

## CI/CD

Workflows:

- `.github/workflows/backend-ci-cd.yml`
  - Triggers on backend changes.
  - Runs lint, audit, secret cleanup script, basic DB schema validation, API health checks, unit tests, Docker build check, and integration-readiness checks.
  - Deployment step is a readiness note for VPS `git pull`, `npm ci --omit=dev`, and `pm2 restart`.
- `.github/workflows/frontend-ci-cd.yml`
  - Triggers on admin changes.
  - Runs ESLint, RTL grep validation, TypeScript check, tests, staging/production builds, audit, and sensitive-file scan.
  - Deployment is delegated to Cloudflare workflow.
- `.github/workflows/cloudflare-pages-deploy.yml`
  - Builds `alshuail-admin-arabic` and deploys `build/` to Cloudflare Pages project `alshuail-admin`.
- `.github/workflows/tests.yml`
  - Runs backend tests, lint, and build readiness.

Gaps:

- No first-class workflow was found for `alshuail-mobile/`.
- No first-class workflow was found for `alshuail-flutter/`.
- No first-class workflow was found for the native iOS app.

## Environment Structure

Backend:

- Example: `alshuail-backend/.env.example`
- Production command: `node --env-file=.env.production server.js`
- Required production vars in `env.js`: `JWT_SECRET`, `CSRF_SECRET`.
- PostgreSQL connection uses `DATABASE_URL` or `DB_*`.
- Optional integrations: Redis, Firebase, Twilio, Ultramsg, payment gateway placeholders.

Admin:

- `alshuail-admin-arabic/.env.development`
- `alshuail-admin-arabic/.env.production`
- Production API URL is `https://api.alshailfund.com/api`.

Mobile PWA:

- `alshuail-mobile/.env.example`
- Runtime API default in source: `https://api.alshailfund.com/api`.
- Firebase public/VAPID settings are expected.

Flutter:

- API base URL hardcoded in `alshuail-flutter/lib/config/api_config.dart`.

iOS:

- API base URL hardcoded in `APIEndpoint.swift`.

## Production vs Staging

Verified:

- Admin frontend CI has build matrix for `staging` and `production`.
- Workflows reference `secrets.STAGING_API_URL` and `secrets.PROD_API_URL`.

UNKNOWN:

- Actual staging backend/database deployment.
- Actual staging mobile PWA deployment.
- Staging environment parity for Flutter/iOS.

## Infrastructure Diagrams

```mermaid
flowchart TD
  CF["Cloudflare Pages\nAdmin SPA"] --> BrowserAdmin["Admin Browser"]
  BrowserAdmin --> API["api.alshailfund.com\nVPS / PM2 / Express"]
  PWAHost["VPS / Nginx\nMobile PWA static files"] --> MobileBrowser["Member Browser/PWA"]
  MobileBrowser --> API
  Native["Flutter / iOS native apps"] --> API
  API --> PG["PostgreSQL VPS"]
  API --> Files["UPLOAD_DIR local filesystem"]
  API --> FCM["Firebase"]
  API --> WA["Ultramsg / Twilio"]
```

## Deployment Risks

- `alshuail-backend/render.yaml` remains in the backend and references Render/Supabase-era settings. This conflicts with current VPS/PostgreSQL documentation.
- Backend ports are inconsistent across files: default config `5001`, Dockerfile `3001`, admin development env `http://localhost:3001`, root docs mention `5001`.
- CI deployment for backend is only a readiness instruction, not an automated VPS deployment.
- Mobile PWA and native clients lack visible CI pipelines.
- Production environment variables and server state were not verified locally.
