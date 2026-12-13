-- Private subscription payment confirmation notification.
-- The payer alone receives this receipt after authoritative gateway capture.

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
  'subscription_payment_confirmed',
  1,
  'ar',
  'تم تأكيد دفع الاشتراك ✅',
  'تم استلام مبلغ {{amount}} ر.س وتأكيد دفع اشتراكك بنجاح. جزاك الله خيرًا.',
  'subscription_payment_confirmed',
  true
)
ON CONFLICT (template_key, template_version, language) DO UPDATE
SET title_template = EXCLUDED.title_template,
    body_template = EXCLUDED.body_template,
    event_type = EXCLUDED.event_type,
    is_active = true,
    retired_at = NULL;

COMMIT;
