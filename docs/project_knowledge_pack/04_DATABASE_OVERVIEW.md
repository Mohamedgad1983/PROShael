# Database Overview

## Engine

The active backend uses PostgreSQL through the `pg` package. `DATABASE_URL` is preferred, with `DB_*` variables retained as fallbacks.

Evidence:

- `alshuail-backend/src/config/env.js`
- `alshuail-backend/src/config/database.js`
- `alshuail-backend/src/config/pgQueryBuilder.js`
- `alshuail-backend/package.json`

The code still exports a `supabase`-compatible interface from `database.js`, but this is a compatibility wrapper over direct PostgreSQL, not an active Supabase client.

## Main Entities

Core tables/entities found in routes, migrations, and schema files:

- `members`: family member profile, role/status/auth fields, current balance, social-security fields, family-tree columns.
- `users`: admin/user table referenced by audit logs, settings, and bank transfers. Full base DDL was not found in the active migrations reviewed, so exact canonical schema is UNKNOWN.
- `family_branches`: referenced by docs/source as the 10 family branches. Full active DDL not found in the reviewed migrations; exact schema is UNKNOWN.
- `payments`: payment transactions and status workflow.
- `payments_yearly`: yearly payment summaries, from `alshuail-backend/migrations/create_payments_yearly_table.sql`.
- `subscriptions`: subscription status/plans; active endpoints exist.
- `initiatives`: fundraising campaigns; extended by marriage-support migration with `type` and `linked_marriage_request_id`.
- `diyas` and `diya_cases`: both names appear. `diyas` is in RBAC schema; `diya_cases` is used by fund-balance migration.
- `expenses`: expense records with status and generated expense numbers.
- `expense_categories`: route/controller exists; exact table DDL was not found in reviewed migrations.
- `fund_balance_snapshots`: bank reconciliation snapshots.
- `bank_transfer_requests`: bank transfer/pay-on-behalf workflow.
- `documents_metadata`: member/document metadata for local uploaded files.
- `device_tokens`: Firebase Cloud Messaging device tokens.
- `notifications`: active route/service entity; exact base DDL was not found in reviewed migrations.
- `notification_logs`: notification delivery records.
- `user_notification_preferences`: notification preference rows.
- `system_settings` and `user_preferences`: global/user settings.
- `user_roles`, `permissions`, `role_permissions`, `user_role_assignments`: RBAC and multi-role support.
- `audit_logs` and `security_audit_log`: administrative/security audit trails.
- `crisis_alerts`, `crisis_responses`: crisis module.
- `password_reset_tokens`: password reset flow.
- `loan_requests`, `loan_request_documents`, `loan_request_status_history`, `loan_settings`: refundable loan workflow.
- `marriage_support_requests`, `marriage_support_signatures`, `marriage_support_status_history`, `marriage_support_settings`: marriage-support workflow.

## Views and Materialized Views

Views:

- `vw_fund_balance`: real-time fund balance calculation in `database/migrations/001_fund_balance_schema.sql`.
- `member_statements`, `yearly_payment_summary`, `member_payment_history`: payment summary views in `alshuail-backend/migrations/create_payments_yearly_table.sql`.
- `v_user_roles_with_periods`: time-based role view in `alshuail-backend/migrations/20250201_multi_role_time_based_system.sql`.

Materialized views:

- `payments_summary`
- `initiative_analytics`
- `members_statistics`
- `diya_statistics`
- `subscription_metrics`

Evidence: `alshuail-backend/migrations/create_materialized_views.sql`.

## Key Relationships

Verified relationships from migrations:

- `device_tokens.member_id` -> `members.id`
- `user_notification_preferences.member_id` -> `members.id`
- `documents_metadata.member_id` -> `members.id`
- `bank_transfer_requests.requester_id` -> `members.id`
- `bank_transfer_requests.beneficiary_id` -> `members.id`
- `bank_transfer_requests.reviewed_by` -> `users.id`
- `payments_yearly.member_id` -> `members.id`
- `payments.receipt_document_id` -> `documents_metadata.id`
- `fund_balance_snapshots.created_by` -> `users.id` if `users` exists.
- `members.parent_member_id` -> `members.id`
- `members.spouse_id` -> `members.id`
- `crisis_alerts.created_by` -> `members.id`
- `crisis_responses.crisis_id` -> `crisis_alerts.id`
- `crisis_responses.member_id` -> `members.id`
- `loan_requests.member_id` -> `members.id`
- `loan_request_documents.loan_request_id` -> `loan_requests.id`
- `loan_request_status_history.loan_request_id` -> `loan_requests.id`
- `marriage_support_requests.member_id` -> `members.id`
- `marriage_support_requests.linked_initiative_id` -> `initiatives.id`
- `marriage_support_signatures.request_id` -> `marriage_support_requests.id`
- `marriage_support_status_history.request_id` -> `marriage_support_requests.id`
- `role_permissions.role_id` -> `user_roles.id`
- `role_permissions.permission_id` -> `permissions.id`
- `user_role_assignments.role_id` -> `user_roles.id`

## Critical Business Data

- Member identity/profile data: names, phone, WhatsApp number, membership number, branch, national ID/social-security document indicators.
- Authentication data: password hashes, OTP/reset tokens, login state fields, Face ID token fields.
- Financial data: member current balance, payments, annual summaries, subscriptions, bank transfers, expenses, fund snapshots, reconciliation variance.
- Legal/sensitive workflow data: diya cases, loan request documents, salary/financial statement attachments, marriage-support contracts/signatures/PDF hashes.
- Notification data: device tokens, notification logs, preferences.
- Audit data: admin action logs, security audit log, status histories for loans/marriage support.

## Potential Risks

- Base schema is fragmented across backend migrations, root migrations, RBAC schema, and historical docs. A single canonical schema file was not found.
- Naming drift exists: `diyas` vs `diya_cases`, `users` vs `members` role/auth fields, and Supabase-compatible wrappers over PostgreSQL.
- The fund-balance root migration contains a placeholder update value: `PLACEHOLDER_REPLACE_WITH_ACTUAL` in `database/migrations/001_fund_balance_schema.sql`.
- `20250123_add_member_balance_system.sql` calculates `current_balance` from `payments.status = 'completed'`, while later migration `20260417_standardize_payment_status_to_paid.sql` standardizes statuses to `paid`. This needs review for trigger/status consistency.
- Loan and marriage migrations include actor columns without FKs for some admin/member mixed actors by design. This preserves workflow flexibility but reduces database-enforced integrity.
- Some migrations refer to Supabase/Auth/RLS concepts (`auth.users`, storage policies, RLS) despite the current direct PostgreSQL architecture.
- Exact live production schema and migration application order were not verified. Mark live DB parity as UNKNOWN.
