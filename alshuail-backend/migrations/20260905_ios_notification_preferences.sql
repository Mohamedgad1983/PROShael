-- Native iOS notification preference additions.
--
-- The existing canonical preferences table already owns channel switches and
-- most event categories. These two categories did not have an exact semantic
-- home, so add them without changing any existing member choice. Defaults are
-- deliberately ON to preserve the application's historical behaviour; they
-- never enable Firebase, APNs, SMS, or an outbox worker by themselves.

BEGIN;

ALTER TABLE public.user_notification_preferences
  ADD COLUMN IF NOT EXISTS financing_updates BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS diya_updates BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.user_notification_preferences.financing_updates IS
  'Member preference for family-financing status and repayment notifications.';
COMMENT ON COLUMN public.user_notification_preferences.diya_updates IS
  'Member preference for diya case updates; independent from crisis alerts.';

COMMIT;
