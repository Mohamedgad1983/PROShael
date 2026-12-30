-- WhatsApp queue: record why a message was not delivered, so the admin can
-- tell a member with no phone number apart from a provider rejection.
-- Additive and repeat-safe.

ALTER TABLE public.whatsapp_delivery_queue
  ADD COLUMN IF NOT EXISTS failure_reason TEXT,
  ADD COLUMN IF NOT EXISTS failure_detail TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_delivery_queue_failure_reason_check') THEN
    ALTER TABLE public.whatsapp_delivery_queue
      ADD CONSTRAINT whatsapp_delivery_queue_failure_reason_check
      CHECK (failure_reason IS NULL OR failure_reason IN ('no_phone', 'provider_rejected', 'outcome_unknown'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_delivery_queue_failure_detail_check') THEN
    ALTER TABLE public.whatsapp_delivery_queue
      ADD CONSTRAINT whatsapp_delivery_queue_failure_detail_check
      CHECK (failure_detail IS NULL OR length(failure_detail) <= 200);
  END IF;
END $$;

-- Past failures carry no reason. A job addressed to a member only, whose member
-- still has no number at all, can only have failed for that reason.
UPDATE public.whatsapp_delivery_queue q
   SET failure_reason = 'no_phone'
  FROM public.members m
 WHERE m.id = q.member_id
   AND q.status = 'failed'
   AND q.failure_reason IS NULL
   AND q.phone IS NULL
   AND NULLIF(btrim(m.phone), '') IS NULL
   AND NULLIF(btrim(m.whatsapp_number), '') IS NULL;
