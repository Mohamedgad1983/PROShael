-- Transactional member inbox + multi-channel delivery outbox foundation.
--
-- Safe rollout rules:
--   * the in-app notification is authoritative and is never removed because an
--     external channel is disabled or fails;
--   * push/SMS delivery is asynchronous, leased, retryable and idempotent;
--   * SMS preferences default OFF and no provider is enabled by this migration;
--   * delivery attempts are append-only evidence and never store credentials,
--     OTP values, national IDs, IBANs, or full legal-document text.

BEGIN;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS user_id UUID,
  ADD COLUMN IF NOT EXISTS title_ar TEXT,
  ADD COLUMN IF NOT EXISTS message_ar TEXT,
  ADD COLUMN IF NOT EXISTS notification_type TEXT,
  ADD COLUMN IF NOT EXISTS read BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS related_id UUID,
  ADD COLUMN IF NOT EXISTS related_type TEXT,
  ADD COLUMN IF NOT EXISTS action_url TEXT,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'sent';

CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_idempotency_key
  ON public.notifications(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.notifications'::regclass
       AND conname = 'notifications_idempotency_key_nonempty'
  ) THEN
    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_idempotency_key_nonempty
      CHECK (idempotency_key IS NULL OR BTRIM(idempotency_key) <> '');
  END IF;
END $$;

-- Some test/restored installations predate the standalone preferences
-- migration. Create its canonical shape only when absent, then apply the D04
-- columns additively below. Existing installations are untouched.
CREATE TABLE IF NOT EXISTS public.user_notification_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  enable_push BOOLEAN NOT NULL DEFAULT true,
  enable_whatsapp BOOLEAN NOT NULL DEFAULT true,
  enable_email BOOLEAN NOT NULL DEFAULT false,
  event_invitations BOOLEAN NOT NULL DEFAULT true,
  payment_reminders BOOLEAN NOT NULL DEFAULT true,
  payment_receipts BOOLEAN NOT NULL DEFAULT true,
  crisis_alerts BOOLEAN NOT NULL DEFAULT true,
  general_announcements BOOLEAN NOT NULL DEFAULT true,
  rsvp_confirmations BOOLEAN NOT NULL DEFAULT true,
  quiet_hours_start TIME,
  quiet_hours_end TIME,
  quiet_hours_enabled BOOLEAN NOT NULL DEFAULT false,
  preferred_language VARCHAR(5) NOT NULL DEFAULT 'ar',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_notification_preferences_member_unique UNIQUE (member_id),
  CONSTRAINT user_notification_preferences_language_check
    CHECK (preferred_language IN ('ar', 'en'))
);

ALTER TABLE public.user_notification_preferences
  ADD COLUMN IF NOT EXISTS enable_sms BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS initiative_payment_receipts BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS document_signature_requests BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.user_notification_preferences.enable_sms IS
  'Independent SMS preference. Defaults OFF and never enables the server SMS feature flag.';
COMMENT ON COLUMN public.user_notification_preferences.initiative_payment_receipts IS
  'Controls external wake-ups for initiative settlement; the canonical in-app inbox row is always retained.';
COMMENT ON COLUMN public.user_notification_preferences.document_signature_requests IS
  'Controls external wake-ups for document-signing requests; the canonical in-app inbox row is always retained.';

CREATE TABLE IF NOT EXISTS public.notification_message_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key VARCHAR(100) NOT NULL,
  template_version INTEGER NOT NULL,
  language VARCHAR(5) NOT NULL,
  title_template TEXT NOT NULL,
  body_template TEXT NOT NULL,
  event_type VARCHAR(100) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retired_at TIMESTAMPTZ,
  CONSTRAINT notification_message_templates_identity_unique
    UNIQUE (template_key, template_version, language),
  CONSTRAINT notification_message_templates_version_positive
    CHECK (template_version > 0),
  CONSTRAINT notification_message_templates_language_check
    CHECK (language IN ('ar', 'en')),
  CONSTRAINT notification_message_templates_nonempty
    CHECK (
      BTRIM(template_key) <> ''
      AND BTRIM(title_template) <> ''
      AND BTRIM(body_template) <> ''
      AND BTRIM(event_type) <> ''
    ),
  CONSTRAINT notification_message_templates_retirement_check
    CHECK ((is_active = true AND retired_at IS NULL) OR is_active = false)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_message_template_active
  ON public.notification_message_templates(template_key, language)
  WHERE is_active = true;

INSERT INTO public.notification_message_templates (
  template_key, template_version, language,
  title_template, body_template, event_type, is_active
) VALUES
  (
    'initiative_payment_confirmed', 1, 'ar',
    'تم تأكيد مساهمتك',
    'تم تأكيد مساهمتك بقيمة {{amount}} ر.س في {{initiative_title}}.',
    'initiative_payment_confirmed', true
  ),
  (
    'legal_document_signature_requested', 1, 'ar',
    'مطلوب مراجعة إقرار',
    'يوجد إقرار يتطلب مراجعتك وقبولك من داخل التطبيق.',
    'legal_document_signature_requested', true
  )
ON CONFLICT (template_key, template_version, language) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id UUID NOT NULL
    REFERENCES public.notifications(id) ON DELETE RESTRICT,
  member_id UUID NOT NULL
    REFERENCES public.members(id) ON DELETE RESTRICT,
  channel VARCHAR(20) NOT NULL,
  event_type VARCHAR(100) NOT NULL,
  template_key VARCHAR(100) NOT NULL,
  template_version INTEGER NOT NULL,
  language VARCHAR(5) NOT NULL DEFAULT 'ar',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  preference_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(30) NOT NULL DEFAULT 'pending',
  idempotency_key TEXT NOT NULL,
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 8,
  claim_token UUID,
  claimed_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  provider VARCHAR(60),
  provider_message_id TEXT,
  delivered_at TIMESTAMPTZ,
  dead_lettered_at TIMESTAMPTZ,
  last_error_code VARCHAR(100),
  last_error_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT notification_outbox_idempotency_unique UNIQUE (idempotency_key),
  CONSTRAINT notification_outbox_channel_check CHECK (channel IN ('push', 'sms')),
  CONSTRAINT notification_outbox_status_check CHECK (
    status IN ('pending', 'processing', 'failed', 'delivered', 'dead_letter', 'skipped', 'cancelled')
  ),
  CONSTRAINT notification_outbox_attempts_check CHECK (
    attempt_count >= 0 AND max_attempts > 0 AND attempt_count <= max_attempts
  ),
  CONSTRAINT notification_outbox_identity_nonempty CHECK (
    BTRIM(event_type) <> ''
    AND BTRIM(template_key) <> ''
    AND template_version > 0
    AND BTRIM(idempotency_key) <> ''
  ),
  CONSTRAINT notification_outbox_language_check CHECK (language IN ('ar', 'en')),
  CONSTRAINT notification_outbox_lease_shape CHECK (
    (status = 'processing' AND claim_token IS NOT NULL AND claimed_at IS NOT NULL AND lease_expires_at IS NOT NULL)
    OR
    (status <> 'processing' AND claim_token IS NULL AND claimed_at IS NULL AND lease_expires_at IS NULL)
  ),
  CONSTRAINT notification_outbox_delivery_shape CHECK (
    (status = 'delivered' AND delivered_at IS NOT NULL)
    OR
    (status <> 'delivered' AND delivered_at IS NULL)
  ),
  CONSTRAINT notification_outbox_dead_letter_shape CHECK (
    (status = 'dead_letter' AND dead_lettered_at IS NOT NULL)
    OR
    (status <> 'dead_letter' AND dead_lettered_at IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_due
  ON public.notification_outbox(available_at, created_at, id)
  WHERE status IN ('pending', 'failed', 'processing');

CREATE INDEX IF NOT EXISTS idx_notification_outbox_member
  ON public.notification_outbox(member_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.notification_delivery_attempts (
  id BIGSERIAL PRIMARY KEY,
  outbox_id UUID NOT NULL
    REFERENCES public.notification_outbox(id) ON DELETE RESTRICT,
  attempt_number INTEGER NOT NULL,
  channel VARCHAR(20) NOT NULL,
  provider VARCHAR(60),
  outcome VARCHAR(30) NOT NULL,
  provider_message_id TEXT,
  provider_status VARCHAR(60),
  error_code VARCHAR(100),
  response_code INTEGER,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT notification_delivery_attempt_identity_unique
    UNIQUE (outbox_id, attempt_number),
  CONSTRAINT notification_delivery_attempt_number_positive CHECK (attempt_number > 0),
  CONSTRAINT notification_delivery_attempt_channel_check CHECK (channel IN ('push', 'sms')),
  CONSTRAINT notification_delivery_attempt_outcome_check CHECK (
    outcome IN ('delivered', 'failed', 'deferred', 'skipped', 'dead_letter')
  )
);

CREATE INDEX IF NOT EXISTS idx_notification_delivery_attempts_outbox
  ON public.notification_delivery_attempts(outbox_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION public.protect_notification_outbox_identity()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.notification_id IS DISTINCT FROM OLD.notification_id
     OR NEW.member_id IS DISTINCT FROM OLD.member_id
     OR NEW.channel IS DISTINCT FROM OLD.channel
     OR NEW.event_type IS DISTINCT FROM OLD.event_type
     OR NEW.template_key IS DISTINCT FROM OLD.template_key
     OR NEW.template_version IS DISTINCT FROM OLD.template_version
     OR NEW.language IS DISTINCT FROM OLD.language
     OR NEW.payload IS DISTINCT FROM OLD.payload
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key THEN
    RAISE EXCEPTION 'Notification outbox identity and payload are immutable'
      USING ERRCODE = '23514';
  END IF;
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_notification_outbox_identity ON public.notification_outbox;
CREATE TRIGGER trg_protect_notification_outbox_identity
  BEFORE UPDATE ON public.notification_outbox
  FOR EACH ROW EXECUTE FUNCTION public.protect_notification_outbox_identity();

CREATE OR REPLACE FUNCTION public.prevent_notification_delivery_attempt_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Notification delivery attempts are append-only'
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_notification_delivery_attempt_mutation
  ON public.notification_delivery_attempts;
CREATE TRIGGER trg_prevent_notification_delivery_attempt_mutation
  BEFORE UPDATE OR DELETE ON public.notification_delivery_attempts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_notification_delivery_attempt_mutation();

COMMIT;
