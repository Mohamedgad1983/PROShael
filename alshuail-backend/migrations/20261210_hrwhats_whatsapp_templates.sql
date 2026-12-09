-- HRwhats WhatsApp templates: broadcast inbox rows must not auto-send WhatsApp.
-- Requires 20260919_whatsapp_delivery_queue.sql. Idempotent; it only replaces
-- the trigger function body (the notifications_whatsapp_queue trigger is kept).
-- Broadcast fan-outs (news/initiative rows sent to every member) set
-- metadata {"whatsapp":"skip"}; WhatsApp for broadcasts is sent only through an
-- explicit admin campaign (event types news_announcement / initiative_announcement).
-- initiative_contributor_thanked rows are a fan-out to every member written on
-- each gateway contribution, so they never queue WhatsApp either (it would send
-- the paid MARKETING template to the whole family without an admin choice).
-- Otherwise identical to the 20260919 version.
BEGIN;
CREATE OR REPLACE FUNCTION enqueue_notification_whatsapp() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_key text; payment_id text;
BEGIN
  IF to_jsonb(NEW)->'metadata'->>'whatsapp' = 'skip' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.notification_type,NEW.type) = 'initiative_contributor_thanked' THEN RETURN NEW; END IF;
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
COMMIT;
