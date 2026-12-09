#!/usr/bin/env bash
set -euo pipefail
ssh root@213.199.62.185 'bash -s' <<'REMOTE'
set -euo pipefail
ENV_FILE=/var/www/PROShael/alshuail-backend/.env
export PGPASSWORD=$(grep -E '^DB_PASSWORD=' "$ENV_FILE" | head -1 | cut -d= -f2-)
DB_USER=$(grep -E '^DB_USER=' "$ENV_FILE" | head -1 | cut -d= -f2-)
DB_NAME=$(grep -E '^DB_NAME=' "$ENV_FILE" | head -1 | cut -d= -f2-)
psql -h localhost -U "$DB_USER" -d "$DB_NAME" -P pager=off <<'SQL'
\d news_announcements
SQL
REMOTE
