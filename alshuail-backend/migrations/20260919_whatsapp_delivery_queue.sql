BEGIN;
CREATE TABLE IF NOT EXISTS whatsapp_delivery_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  capture_enabled boolean NOT NULL DEFAULT false,
  batch_size integer NOT NULL DEFAULT 50 CHECK (batch_size BETWEEN 1 AND 100),
  interval_seconds integer NOT NULL DEFAULT 60 CHECK (interval_seconds BETWEEN 60 AND 86400),
  next_batch_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO whatsapp_delivery_settings(id) VALUES (true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS whatsapp_delivery_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid REFERENCES members(id),
  phone text,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4096),
  event_type text NOT NULL DEFAULT 'general_announcement',
  idempotency_key text UNIQUE NOT NULL,
  campaign_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','accepted','failed','unknown','skipped','cancelled')),
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  provider_message_id text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (member_id IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS whatsapp_delivery_queue_due ON whatsapp_delivery_queue(scheduled_at, created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS whatsapp_delivery_queue_campaign ON whatsapp_delivery_queue(campaign_id);
-- Capture inbox events in the same transaction, including payments, diyas,
-- financing reminders and events. Deduplication also covers inbox replays.
CREATE OR REPLACE FUNCTION enqueue_notification_whatsapp() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_key text; payment_id text;
BEGIN
  IF (SELECT capture_enabled FROM whatsapp_delivery_settings WHERE id=true) AND NEW.member_id IS NOT NULL AND EXISTS(SELECT 1 FROM members WHERE id=NEW.member_id) THEN
    payment_id := to_jsonb(NEW)->'metadata'->>'payment_id';
    event_key := 'inbox:'||NEW.id::text;
    IF payment_id IS NOT NULL AND COALESCE(NEW.notification_type,NEW.type) IN
      ('subscription_payment_confirmed','initiative_payment_confirmed','payment_receipt') THEN
      event_key := 'payment:'||payment_id||':'||NEW.member_id::text;
    END IF;
    INSERT INTO whatsapp_delivery_queue(member_id,body,event_type,idempotency_key)
    VALUES(NEW.member_id, LEFT(CONCAT_WS(E'\n',COALESCE(NEW.title_ar,NEW.title),COALESCE(NEW.message_ar,NEW.message)),4096),
      COALESCE(NEW.notification_type,NEW.type,'general_announcement'),event_key)
    ON CONFLICT(idempotency_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS notifications_whatsapp_queue ON notifications;
CREATE TRIGGER notifications_whatsapp_queue AFTER INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION enqueue_notification_whatsapp();
-- Every confirmed payment category receives one private WhatsApp receipt,
-- including manual/bank payments that do not pass through gateway outboxes.
CREATE OR REPLACE FUNCTION enqueue_payment_whatsapp_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE category_label text; currency_label text;
BEGIN
  IF NOT (SELECT capture_enabled FROM whatsapp_delivery_settings WHERE id=true) THEN RETURN NEW; END IF;
  IF NEW.status <> 'paid' OR NEW.payer_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'paid' THEN RETURN NEW; END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM members WHERE id=NEW.payer_id) THEN RETURN NEW; END IF;
  category_label := CASE to_jsonb(NEW)->>'category'
    WHEN 'subscription' THEN 'الاشتراك' WHEN 'diya' THEN 'الدية'
    WHEN 'initiative' THEN 'المبادرة' ELSE 'الدفعة' END;
  currency_label := COALESCE(NULLIF(to_jsonb(NEW)->>'currency',''),NULLIF(to_jsonb(NEW)->>'gateway_currency',''),'SAR');
  INSERT INTO whatsapp_delivery_queue(member_id,body,event_type,idempotency_key)
  VALUES(NEW.payer_id, 'تم تأكيد سداد '||category_label||' بمبلغ '||NEW.amount::text||' '||currency_label||'. يمكنك مراجعة تفاصيل الدفع داخل التطبيق.',
    'payment_receipt','payment:'||NEW.id::text||':'||NEW.payer_id::text)
  ON CONFLICT(idempotency_key) DO NOTHING;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payments_whatsapp_receipt ON payments;
CREATE TRIGGER payments_whatsapp_receipt AFTER INSERT OR UPDATE OF status ON payments FOR EACH ROW EXECUTE FUNCTION enqueue_payment_whatsapp_receipt();
COMMIT;
