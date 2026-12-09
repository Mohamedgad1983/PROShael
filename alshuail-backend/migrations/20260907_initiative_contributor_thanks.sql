-- Public initiative contributor thank-you announcement template.
-- Delivery remains subject to each member's general-announcement and push
-- preferences. The payment lifecycle supplies server-owned names and titles.

BEGIN;

INSERT INTO public.notification_message_templates (
  template_key,
  template_version,
  language,
  title_template,
  body_template,
  event_type,
  is_active
) VALUES (
  'initiative_contributor_thanked',
  1,
  'ar',
  'شكر وتقدير 🌟',
  'جزى الله خيرًا الأخ {{contributor_name}} على مساهمته في مبادرة «{{initiative_title}}»، ونسأل الله أن يجعلها في ميزان حسناته.',
  'initiative_contributor_thanked',
  true
)
ON CONFLICT (template_key, template_version, language) DO UPDATE
SET title_template = EXCLUDED.title_template,
    body_template = EXCLUDED.body_template,
    event_type = EXCLUDED.event_type,
    is_active = true,
    retired_at = NULL;

COMMIT;
