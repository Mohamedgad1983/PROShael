-- Initiative gateway settlement foundation (schema only, flag-off safe).
--
-- This is the additive database foundation for member-initiated Moyasar
-- protocol-v2 initiative contributions. It adds NO route, NO controller, NO
-- service and NO feature flag: nothing in the running application creates a
-- gateway initiative payment or donation until a later batch wires the member
-- session creator behind INITIATIVE_GATEWAY_ENABLED. Because the new triggers
-- only ever act on rows that carry the canonical Moyasar/initiative identity
-- (category = 'initiative' AND a moyasar gateway charge), a database that has
-- this migration but the flag off keeps behaving exactly as before: existing
-- manual bank-transfer initiative donations, subscription checkout and family
-- financing are all untouched.
--
-- The migration is ADDITIVE, forward-only and safe to apply repeatedly. It is
-- deliberately dated after 20260830 so the widened gateway guard bodies below
-- cannot be overwritten by the earlier 20260810..20260821 gateway migrations.
--
-- Internal-only, brand-neutral terminology is used throughout. This batch does
-- NOT decide the legal donation-vs-contribution classification, the Apple Pay
-- button type, or any production readiness; those remain external Phase 0 gates.
--
-- Invariants established here:
--   1.  payments.initiative_id UUID NULL -> initiatives(id) ON DELETE RESTRICT.
--   2.  initiative_donations.payment_id UUID NULL -> payments(id) ON DELETE
--       RESTRICT, unique when non-null.
--   3.  initiative_donations.settlement_channel is an immutable classification
--       ('manual_bank_transfer' | 'gateway') separating human-reviewed manual
--       receipts from gateway-settled contributions. Legacy rows are manual.
--   4.  initiative_donation_reversals is an append-only, immutable ledger of one
--       exact full provider refund/void per gateway donation/payment.
--   5.  At most one open protocol-v2 gateway intent per (payer_id, initiative_id).
--   6.  The protocol/status/electronic-alias/capture-after-abandonment gateway
--       boundary is widened ONLY for initiative payments; diya/general/manual
--       electronic aliases remain rejected. Readiness-probed trigger names are
--       preserved (only the function bodies are widened in place).
--   7.  Deferred constraint triggers enforce, AT COMMIT, the payment<->donation
--       bijection and the exact member/initiative/amount/SAR/Moyasar/provider
--       identity + paid/verified evidence for gateway-settled rows.
--   8.  Manual donations stay bank-transfer-only with an archived owned receipt
--       and human review; gateway donations never carry a receipt or approver.
--   9.  Gateway financial identity is frozen and hard deletion is prevented;
--       historical rows are preserved without inventing evidence (NOT VALID is
--       used only where legacy tolerance is required).
--  10.  initiatives.current_amount / collected_amount are recomputed idempotently
--       as successful manual + gateway contributions minus exact reversals.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. payments.initiative_id : nullable FK, ON DELETE RESTRICT.
-- ---------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS initiative_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.payments'::regclass
       AND conname = 'payments_initiative_id_fkey'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_initiative_id_fkey
      FOREIGN KEY (initiative_id)
      REFERENCES public.initiatives(id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payments_initiative_gateway
  ON public.payments (initiative_id)
  WHERE initiative_id IS NOT NULL;

COMMENT ON COLUMN public.payments.initiative_id IS
  'Direct FK to the funded initiative for gateway-settled contributions; NULL for every other payment category. ON DELETE RESTRICT preserves settled financial rows.';

-- ---------------------------------------------------------------------------
-- 2. initiative_donations : payment link + immutable settlement classification.
-- ---------------------------------------------------------------------------
ALTER TABLE public.initiative_donations
  ADD COLUMN IF NOT EXISTS payment_id UUID,
  ADD COLUMN IF NOT EXISTS settlement_channel VARCHAR(30);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.initiative_donations'::regclass
       AND conname = 'initiative_donations_payment_id_fkey'
  ) THEN
    ALTER TABLE public.initiative_donations
      ADD CONSTRAINT initiative_donations_payment_id_fkey
      FOREIGN KEY (payment_id)
      REFERENCES public.payments(id)
      ON DELETE RESTRICT;
  END IF;
END $$;

-- One donation per gateway payment. Partial index keeps NULLs (manual rows)
-- outside the uniqueness scope.
CREATE UNIQUE INDEX IF NOT EXISTS uq_initiative_donations_payment
  ON public.initiative_donations (payment_id)
  WHERE payment_id IS NOT NULL;

-- Every pre-existing initiative donation was a manual bank transfer: that is the
-- only path that has ever existed. Backfilling the classification is a factual
-- restatement, not invented financial evidence.
UPDATE public.initiative_donations
   SET settlement_channel = 'manual_bank_transfer'
 WHERE settlement_channel IS NULL;

ALTER TABLE public.initiative_donations
  ALTER COLUMN settlement_channel SET DEFAULT 'manual_bank_transfer';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'initiative_donations'
       AND column_name = 'settlement_channel'
       AND is_nullable = 'YES'
  ) THEN
    ALTER TABLE public.initiative_donations
      ALTER COLUMN settlement_channel SET NOT NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.initiative_donations'::regclass
       AND conname = 'chk_initiative_donation_settlement_channel'
  ) THEN
    ALTER TABLE public.initiative_donations
      ADD CONSTRAINT chk_initiative_donation_settlement_channel
      CHECK (settlement_channel IN ('manual_bank_transfer', 'gateway'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_initiative_donations_gateway_channel
  ON public.initiative_donations (initiative_id)
  WHERE settlement_channel = 'gateway';

COMMENT ON COLUMN public.initiative_donations.payment_id IS
  'Unique link to the settled Moyasar payment for gateway contributions; NULL for manual bank-transfer donations. ON DELETE RESTRICT preserves settled rows.';
COMMENT ON COLUMN public.initiative_donations.settlement_channel IS
  'Immutable neutral classification: manual_bank_transfer (human-reviewed receipt) or gateway (provider-settled). No donation-vs-contribution branding is implied.';

-- ---------------------------------------------------------------------------
-- 3. initiative_donation_reversals : append-only exact full reversal ledger.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.initiative_donation_reversals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  donation_id UUID NOT NULL
    REFERENCES public.initiative_donations(id) ON DELETE RESTRICT,
  payment_id UUID NOT NULL
    REFERENCES public.payments(id) ON DELETE RESTRICT,
  initiative_id UUID NOT NULL
    REFERENCES public.initiatives(id) ON DELETE RESTRICT,
  member_id UUID NOT NULL
    REFERENCES public.members(id) ON DELETE RESTRICT,
  reversal_kind VARCHAR(20) NOT NULL,
  target_payment_status VARCHAR(30) NOT NULL,
  gateway_provider VARCHAR(40) NOT NULL,
  gateway_payment_id TEXT NOT NULL,
  provider_status VARCHAR(30) NOT NULL,
  amount_minor BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL,
  provider_response JSONB NOT NULL,
  provider_verified_at TIMESTAMPTZ NOT NULL,
  evidence_source VARCHAR(30) NOT NULL,
  reversed_by_id UUID,
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT initiative_donation_reversals_payment_unique UNIQUE (payment_id),
  CONSTRAINT initiative_donation_reversals_donation_unique UNIQUE (donation_id),
  CONSTRAINT initiative_donation_reversals_idempotency_unique UNIQUE (idempotency_key),
  CONSTRAINT initiative_donation_reversals_amount_positive CHECK (amount_minor > 0),
  CONSTRAINT initiative_donation_reversals_currency_nonempty CHECK (BTRIM(currency) <> ''),
  CONSTRAINT initiative_donation_reversals_source_check CHECK (
    evidence_source IN ('webhook', 'reconciliation', 'provider_api')
  ),
  CONSTRAINT initiative_donation_reversals_terminal_mapping CHECK (
    (
      reversal_kind = 'refund'
      AND target_payment_status = 'refunded'
      AND provider_status = 'refunded'
    )
    OR
    (
      reversal_kind = 'void'
      AND target_payment_status = 'cancelled'
      AND provider_status = 'voided'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_initiative_donation_reversals_initiative
  ON public.initiative_donation_reversals (initiative_id, created_at DESC);

COMMENT ON TABLE public.initiative_donation_reversals IS
  'Immutable one-exact-full provider refund/void evidence per settled gateway initiative donation. Original donations are never edited or deleted; net totals subtract this ledger.';

-- ---------------------------------------------------------------------------
-- 4. Idempotent net-total recomputation (manual + gateway - reversals).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recalculate_initiative_net_total(p_initiative_id UUID)
RETURNS VOID AS $$
  UPDATE public.initiatives i
     SET collected_amount = net.amount,
         current_amount = net.amount,
         updated_at = NOW()
    FROM (
      SELECT COALESCE((
               SELECT SUM(d.amount)
                 FROM public.initiative_donations d
                WHERE d.initiative_id = p_initiative_id
                  AND d.status IN ('completed', 'approved', 'confirmed')
             ), 0)
             - COALESCE((
               SELECT SUM(r.amount_minor)::numeric / 100
                 FROM public.initiative_donation_reversals r
                WHERE r.initiative_id = p_initiative_id
             ), 0) AS amount
    ) net
   WHERE i.id = p_initiative_id;
$$ LANGUAGE sql;

COMMENT ON FUNCTION public.recalculate_initiative_net_total(UUID) IS
  'Rebuilds initiatives.current_amount/collected_amount as successful contributions minus the exact reversal ledger; idempotent, never a blind increment.';

-- Replace the 20260805 recalculation, keeping the established function and
-- trigger names, so successful contributions are counted net of reversals.
CREATE OR REPLACE FUNCTION update_initiative_amount()
RETURNS TRIGGER AS $$
DECLARE
  target_initiative_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_initiative_id := OLD.initiative_id;
  ELSE
    target_initiative_id := NEW.initiative_id;
  END IF;

  PERFORM public.recalculate_initiative_net_total(target_initiative_id);

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_initiative_amount_trigger ON public.initiative_donations;
CREATE TRIGGER update_initiative_amount_trigger
  AFTER INSERT OR UPDATE OR DELETE ON public.initiative_donations
  FOR EACH ROW EXECUTE FUNCTION update_initiative_amount();

CREATE OR REPLACE FUNCTION public.recalculate_initiative_amount_after_reversal()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM public.recalculate_initiative_net_total(NEW.initiative_id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_recalculate_initiative_amount_after_reversal
  ON public.initiative_donation_reversals;
CREATE TRIGGER trg_recalculate_initiative_amount_after_reversal
  AFTER INSERT ON public.initiative_donation_reversals
  FOR EACH ROW EXECUTE FUNCTION public.recalculate_initiative_amount_after_reversal();

-- Rebuild every initiative total once so historical rows already reflect the
-- net-of-reversal definition (reversals are empty at first apply).
UPDATE public.initiatives i
   SET collected_amount = totals.amount,
       current_amount = totals.amount,
       updated_at = NOW()
  FROM (
    SELECT d.initiative_id AS id,
           COALESCE(SUM(d.amount) FILTER (
             WHERE d.status IN ('completed', 'approved', 'confirmed')
           ), 0)
           - COALESCE((
               SELECT SUM(r.amount_minor)::numeric / 100
                 FROM public.initiative_donation_reversals r
                WHERE r.initiative_id = d.initiative_id
             ), 0) AS amount
      FROM public.initiative_donations d
     GROUP BY d.initiative_id
  ) totals
 WHERE i.id = totals.id;

-- ---------------------------------------------------------------------------
-- 5. Manual-vs-gateway evidence : widen require_initiative_contribution_evidence
--    with a gateway branch (established name preserved).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.require_initiative_contribution_evidence()
RETURNS trigger AS $$
DECLARE
  new_status TEXT := LOWER(BTRIM(COALESCE(NEW.status, '')));
  old_status TEXT := CASE
    WHEN TG_OP = 'UPDATE' THEN LOWER(BTRIM(COALESCE(OLD.status, '')))
    ELSE ''
  END;
  new_successful BOOLEAN;
  old_successful BOOLEAN;
  valid_receipt BOOLEAN;
  identity_changed BOOLEAN := FALSE;
  is_donation BOOLEAN := TG_TABLE_NAME = 'initiative_donations';
  new_channel TEXT := CASE
    WHEN TG_TABLE_NAME = 'initiative_donations'
      THEN LOWER(BTRIM(COALESCE(to_jsonb(NEW)->>'settlement_channel', 'manual_bank_transfer')))
    ELSE 'manual_bank_transfer'
  END;
  old_channel TEXT := CASE
    WHEN TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'initiative_donations'
      THEN LOWER(BTRIM(COALESCE(to_jsonb(OLD)->>'settlement_channel', 'manual_bank_transfer')))
    ELSE 'manual_bank_transfer'
  END;
BEGIN
  -- Gateway-settled donations are provider evidence, never a manual receipt.
  -- They must reference their settled payment, carry no receipt, and never be
  -- reclassified. The bijection and payment guards prove the money is real; the
  -- manual receipt/human-review rules below deliberately do not apply here.
  IF is_donation AND new_channel = 'gateway' THEN
    IF TG_OP = 'UPDATE' AND old_channel <> 'gateway' THEN
      RAISE EXCEPTION 'A manual initiative donation cannot be reclassified as gateway-settled'
        USING ERRCODE = '23514';
    END IF;
    IF NULLIF(BTRIM(COALESCE(to_jsonb(NEW)->>'payment_id', '')), '') IS NULL THEN
      RAISE EXCEPTION 'A gateway initiative donation must reference its settled payment'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.receipt_document_id IS NOT NULL
       OR NULLIF(BTRIM(COALESCE(to_jsonb(NEW)->>'receipt_url', '')), '') IS NOT NULL THEN
      RAISE EXCEPTION 'A gateway initiative donation must not carry a manual receipt'
        USING ERRCODE = '23514';
    END IF;
    IF LOWER(BTRIM(COALESCE(NEW.payment_method, ''))) <> 'moyasar' THEN
      RAISE EXCEPTION 'A gateway initiative donation must record the moyasar payment method'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF is_donation AND TG_OP = 'UPDATE' AND old_channel = 'gateway' AND new_channel <> 'gateway' THEN
    RAISE EXCEPTION 'A gateway initiative donation cannot be reclassified as manual'
      USING ERRCODE = '23514';
  END IF;

  new_successful := new_status IN ('confirmed', 'completed', 'approved')
    OR (TG_TABLE_NAME = 'initiative_donations'
        AND NULLIF(to_jsonb(NEW)->>'approved_by', '') IS NOT NULL);
  old_successful := TG_OP = 'UPDATE'
    AND (old_status IN ('confirmed', 'completed', 'approved')
      OR (TG_TABLE_NAME = 'initiative_donations'
          AND NULLIF(to_jsonb(OLD)->>'approved_by', '') IS NOT NULL));

  IF TG_OP = 'UPDATE' THEN
    identity_changed := NEW.member_id IS DISTINCT FROM OLD.member_id
      OR NEW.amount IS DISTINCT FROM OLD.amount
      OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
      OR NEW.receipt_document_id IS DISTINCT FROM OLD.receipt_document_id
      OR (to_jsonb(NEW)->>'activity_id') IS DISTINCT FROM (to_jsonb(OLD)->>'activity_id')
      OR (to_jsonb(NEW)->>'initiative_id') IS DISTINCT FROM (to_jsonb(OLD)->>'initiative_id');

    IF old_successful AND identity_changed THEN
      RAISE EXCEPTION 'Approved initiative contribution financial identity is immutable'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR new_successful
     OR (TG_OP = 'UPDATE' AND (
       NEW.payment_method IS DISTINCT FROM OLD.payment_method
       OR NEW.receipt_document_id IS DISTINCT FROM OLD.receipt_document_id
     )) THEN
    IF LOWER(BTRIM(COALESCE(NEW.payment_method, ''))) <> 'bank_transfer' THEN
      RAISE EXCEPTION 'Initiative contributions require bank_transfer evidence'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.receipt_document_id IS NULL THEN
      RAISE EXCEPTION 'Initiative contribution requires an archived receipt'
        USING ERRCODE = '23514';
    END IF;

    PERFORM pg_advisory_xact_lock(
      hashtextextended(NEW.receipt_document_id::text, 0)
    );
    SELECT EXISTS (
      SELECT 1
        FROM public.documents_metadata d
       WHERE d.id = NEW.receipt_document_id
         AND d.member_id = NEW.member_id
         AND d.category = 'receipts'
         AND d.status = 'active'
    ) INTO valid_receipt;

    IF NOT COALESCE(valid_receipt, FALSE) THEN
      RAISE EXCEPTION 'Initiative receipt must be active and owned by the contributor'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_require_activity_contribution_evidence
  ON public.activity_contributions;
CREATE TRIGGER trg_require_activity_contribution_evidence
  BEFORE INSERT OR UPDATE ON public.activity_contributions
  FOR EACH ROW EXECUTE FUNCTION public.require_initiative_contribution_evidence();

DROP TRIGGER IF EXISTS trg_require_initiative_donation_evidence
  ON public.initiative_donations;
CREATE TRIGGER trg_require_initiative_donation_evidence
  BEFORE INSERT OR UPDATE ON public.initiative_donations
  FOR EACH ROW EXECUTE FUNCTION public.require_initiative_contribution_evidence();

COMMENT ON FUNCTION public.require_initiative_contribution_evidence() IS
  'Manual initiative/activity contributions require an active contributor-owned bank-transfer receipt and freeze approved identity; gateway-settled donations are provider evidence with no receipt.';

-- ---------------------------------------------------------------------------
-- 6. Approval audit : allow a gateway-settled confirmed row with no human
--    approver ONLY when it carries a valid payment link. Manual stays strict.
-- ---------------------------------------------------------------------------
ALTER TABLE public.initiative_donations
  DROP CONSTRAINT IF EXISTS chk_initiative_donation_approval_audit;
ALTER TABLE public.initiative_donations
  ADD CONSTRAINT chk_initiative_donation_approval_audit
  CHECK (
    (
      LOWER(BTRIM(COALESCE(status, ''))) IN ('approved', 'completed', 'confirmed')
      AND COALESCE(settlement_channel, 'manual_bank_transfer') = 'manual_bank_transfer'
      AND approved_by IS NOT NULL
      AND approval_date IS NOT NULL
      AND rejection_reason IS NULL
      AND rejected_by_id IS NULL
      AND rejected_at IS NULL
    )
    OR (
      LOWER(BTRIM(COALESCE(status, ''))) = 'confirmed'
      AND settlement_channel = 'gateway'
      AND payment_id IS NOT NULL
      AND approved_by IS NULL
      AND approval_date IS NULL
      AND rejection_reason IS NULL
      AND rejected_by_id IS NULL
      AND rejected_at IS NULL
      AND receipt_document_id IS NULL
    )
    OR (
      LOWER(BTRIM(COALESCE(status, ''))) NOT IN ('approved', 'completed', 'confirmed')
      AND approved_by IS NULL
      AND approval_date IS NULL
    )
  ) NOT VALID;

-- ---------------------------------------------------------------------------
-- 7. Review-audit immutability : also freeze settlement_channel + payment_id
--    and protect gateway rows (established name preserved).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_initiative_donation_review_audit()
RETURNS TRIGGER AS $$
DECLARE
  old_status TEXT := LOWER(BTRIM(COALESCE(OLD.status, '')));
  new_status TEXT;
  old_channel TEXT := LOWER(BTRIM(COALESCE(OLD.settlement_channel, 'manual_bank_transfer')));
  old_was_approved BOOLEAN;
  old_was_rejected BOOLEAN;
  old_was_reviewed BOOLEAN;
  old_was_gateway BOOLEAN;
BEGIN
  old_was_approved := old_status IN ('approved', 'completed', 'confirmed')
    OR OLD.approved_by IS NOT NULL
    OR OLD.approval_date IS NOT NULL;
  old_was_rejected := old_status = 'rejected'
    OR OLD.rejection_reason IS NOT NULL
    OR OLD.rejected_by_id IS NOT NULL
    OR OLD.rejected_at IS NOT NULL;
  old_was_gateway := old_channel = 'gateway';
  old_was_reviewed := old_was_approved
    OR old_was_rejected
    OR old_was_gateway;

  IF TG_OP = 'DELETE' THEN
    IF old_was_reviewed THEN
      RAISE EXCEPTION 'Reviewed initiative donation evidence cannot be deleted'
        USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  new_status := LOWER(BTRIM(COALESCE(NEW.status, '')));

  -- The immutable settlement classification and payment link are frozen for
  -- every donation, never only after review.
  IF NEW.settlement_channel IS DISTINCT FROM OLD.settlement_channel THEN
    RAISE EXCEPTION 'Initiative donation settlement channel is immutable'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.payment_id IS DISTINCT FROM OLD.payment_id THEN
    RAISE EXCEPTION 'Initiative donation payment link is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF old_was_gateway THEN
    IF (to_jsonb(NEW) - ARRAY['updated_at']::text[]) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['updated_at']::text[]) THEN
      RAISE EXCEPTION 'A gateway-settled initiative donation is immutable financial evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF old_was_reviewed AND (
    NEW.initiative_id IS DISTINCT FROM OLD.initiative_id
    OR NEW.member_id IS DISTINCT FROM OLD.member_id
    OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
    OR NEW.payment_reference IS DISTINCT FROM OLD.payment_reference
    OR NEW.payment_date IS DISTINCT FROM OLD.payment_date
    OR NEW.receipt_document_id IS DISTINCT FROM OLD.receipt_document_id
  ) THEN
    RAISE EXCEPTION 'Reviewed initiative donation financial identity is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF old_was_rejected AND (
    new_status IS DISTINCT FROM old_status
    OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
    OR NEW.rejected_by_id IS DISTINCT FROM OLD.rejected_by_id
    OR NEW.rejected_at IS DISTINCT FROM OLD.rejected_at
  ) THEN
    RAISE EXCEPTION 'Rejected initiative donation audit is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF old_was_approved AND (
    new_status NOT IN ('approved', 'completed', 'confirmed')
    OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
    OR NEW.approval_date IS DISTINCT FROM OLD.approval_date
  ) THEN
    RAISE EXCEPTION 'Approved initiative donation review audit is immutable'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_initiative_donation_review_audit
  ON public.initiative_donations;
CREATE TRIGGER trg_protect_initiative_donation_review_audit
  BEFORE UPDATE OR DELETE ON public.initiative_donations
  FOR EACH ROW EXECUTE FUNCTION public.protect_initiative_donation_review_audit();

-- ---------------------------------------------------------------------------
-- 8. Reversal insert validation + append-only immutability.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_initiative_donation_reversal_insert()
RETURNS TRIGGER AS $$
DECLARE
  payment_row public.payments%ROWTYPE;
  donation_row public.initiative_donations%ROWTYPE;
  response_id TEXT;
  response_given_id TEXT;
  response_status TEXT;
  response_currency TEXT;
  response_amount BIGINT;
  response_refunded BIGINT;
  response_captured BIGINT;
BEGIN
  SELECT * INTO payment_row FROM public.payments WHERE id = NEW.payment_id;
  SELECT * INTO donation_row FROM public.initiative_donations WHERE id = NEW.donation_id;

  IF payment_row.id IS NULL
     OR payment_row.category IS DISTINCT FROM 'initiative'
     OR payment_row.initiative_id IS NULL
     OR payment_row.financing_plan_id IS NOT NULL THEN
    RAISE EXCEPTION 'Initiative reversal requires an existing gateway initiative payment'
      USING ERRCODE = '23514';
  END IF;
  IF payment_row.status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Initiative reversal evidence may be appended only for a paid payment'
      USING ERRCODE = '23514';
  END IF;
  IF donation_row.id IS NULL
     OR LOWER(BTRIM(COALESCE(donation_row.settlement_channel, ''))) IS DISTINCT FROM 'gateway'
     OR donation_row.payment_id IS DISTINCT FROM NEW.payment_id
     OR LOWER(BTRIM(COALESCE(donation_row.status, ''))) IS DISTINCT FROM 'confirmed' THEN
    RAISE EXCEPTION 'Initiative reversal must reference the confirmed gateway donation for its payment'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.initiative_id IS DISTINCT FROM payment_row.initiative_id
     OR NEW.initiative_id IS DISTINCT FROM donation_row.initiative_id
     OR NEW.member_id IS DISTINCT FROM payment_row.payer_id
     OR NEW.member_id IS DISTINCT FROM donation_row.member_id
     OR LOWER(BTRIM(NEW.gateway_provider)) IS DISTINCT FROM
          LOWER(BTRIM(payment_row.gateway_provider))
     OR LOWER(BTRIM(NEW.gateway_provider)) IS DISTINCT FROM 'moyasar'
     OR BTRIM(NEW.gateway_payment_id) IS DISTINCT FROM
          BTRIM(payment_row.gateway_payment_id::text)
     OR NEW.amount_minor IS DISTINCT FROM ROUND(payment_row.amount * 100)::bigint
     OR NEW.amount_minor IS DISTINCT FROM payment_row.gateway_amount_minor
     OR NEW.amount_minor IS DISTINCT FROM ROUND(donation_row.amount * 100)::bigint
     OR UPPER(BTRIM(NEW.currency)) IS DISTINCT FROM
          UPPER(BTRIM(payment_row.gateway_currency))
     OR UPPER(BTRIM(NEW.currency)) IS DISTINCT FROM 'SAR' THEN
    RAISE EXCEPTION 'Initiative reversal identity, amount, or currency does not match the settled payment'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.idempotency_key IS DISTINCT FROM
       ('initiative-payment:' || NEW.payment_id::text || ':provider-reversal') THEN
    RAISE EXCEPTION 'Initiative reversal requires its deterministic idempotency key'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.provider_verified_at IS NULL
     OR jsonb_typeof(NEW.provider_response) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Initiative reversal requires verified provider evidence'
      USING ERRCODE = '23514';
  END IF;

  response_id := NULLIF(BTRIM(NEW.provider_response->>'id'), '');
  response_given_id := NULLIF(BTRIM(NEW.provider_response->>'given_id'), '');
  response_status := LOWER(BTRIM(COALESCE(NEW.provider_response->>'status', '')));
  response_currency := UPPER(BTRIM(COALESCE(NEW.provider_response->>'currency', '')));
  BEGIN
    response_amount := (NEW.provider_response->>'amount')::bigint;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'Initiative reversal provider amount is invalid'
      USING ERRCODE = '23514';
  END;

  IF response_id IS DISTINCT FROM BTRIM(NEW.gateway_payment_id)
     OR (response_given_id IS NOT NULL
         AND response_given_id IS DISTINCT FROM BTRIM(NEW.gateway_payment_id))
     OR response_status IS DISTINCT FROM NEW.provider_status
     OR response_amount IS DISTINCT FROM NEW.amount_minor
     OR response_currency IS DISTINCT FROM UPPER(BTRIM(NEW.currency)) THEN
    RAISE EXCEPTION 'Initiative reversal requires exact full provider evidence'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.provider_status = 'refunded' THEN
    BEGIN
      response_refunded := (NEW.provider_response->>'refunded')::bigint;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Initiative refund evidence has an invalid refunded amount'
        USING ERRCODE = '23514';
    END;
    IF response_refunded IS DISTINCT FROM NEW.amount_minor
       OR NULLIF(BTRIM(NEW.provider_response->>'refunded_at'), '') IS NULL THEN
      RAISE EXCEPTION 'Partial initiative refunds require quarantine and financial review'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.provider_status = 'voided' THEN
    BEGIN
      response_captured := (NEW.provider_response->>'captured')::bigint;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Initiative void evidence has an invalid captured amount'
        USING ERRCODE = '23514';
    END;
    IF response_captured IS DISTINCT FROM NEW.amount_minor
       OR NULLIF(BTRIM(NEW.provider_response->>'voided_at'), '') IS NULL THEN
      RAISE EXCEPTION 'Initiative void evidence requires exact full captured amount and voided_at'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.prevent_initiative_donation_reversal_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Initiative donation reversal evidence is append-only'
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_initiative_donation_reversal_insert
  ON public.initiative_donation_reversals;
CREATE TRIGGER trg_validate_initiative_donation_reversal_insert
  BEFORE INSERT ON public.initiative_donation_reversals
  FOR EACH ROW EXECUTE FUNCTION public.validate_initiative_donation_reversal_insert();

DROP TRIGGER IF EXISTS trg_prevent_initiative_donation_reversal_mutation
  ON public.initiative_donation_reversals;
CREATE TRIGGER trg_prevent_initiative_donation_reversal_mutation
  BEFORE UPDATE OR DELETE ON public.initiative_donation_reversals
  FOR EACH ROW EXECUTE FUNCTION public.prevent_initiative_donation_reversal_mutation();

-- ---------------------------------------------------------------------------
-- 9. Initiative payment reversal terminal guard: a paid gateway initiative
--    payment may leave 'paid' only with its exact append-only reversal, and is
--    terminal afterwards. This is additive to the shared gateway guards below.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_initiative_gateway_reversal_evidence()
RETURNS TRIGGER AS $$
DECLARE
  reversal_row public.initiative_donation_reversals%ROWTYPE;
BEGIN
  IF OLD.category IS DISTINCT FROM 'initiative'
     OR OLD.initiative_id IS NULL
     OR OLD.financing_plan_id IS NOT NULL
     OR LOWER(BTRIM(COALESCE(OLD.gateway_provider, ''))) IS DISTINCT FROM 'moyasar' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT * INTO reversal_row
    FROM public.initiative_donation_reversals r
   WHERE r.payment_id = OLD.id;

  IF reversal_row.id IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'A reversed initiative payment is terminal and cannot be deleted'
        USING ERRCODE = '23514';
    END IF;
    -- The single paid -> target transition that matches the reversal is allowed
    -- once; any later change to reversed financial evidence is rejected.
    IF OLD.status = 'paid'
       AND NEW.status = reversal_row.target_payment_status
       AND ROUND(NEW.amount * 100)::bigint = reversal_row.amount_minor
       AND NEW.gateway_amount_minor IS NOT DISTINCT FROM reversal_row.amount_minor
       AND UPPER(BTRIM(COALESCE(NEW.gateway_currency, ''))) = UPPER(BTRIM(reversal_row.currency)) THEN
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
      RAISE EXCEPTION 'A reversed initiative payment is terminal financial evidence'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  -- No reversal exists yet: a settled initiative contribution cannot silently
  -- leave 'paid'. Only the exact reversal package may move it.
  IF TG_OP = 'UPDATE'
     AND OLD.status = 'paid'
     AND NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status IN ('refunded', 'cancelled') THEN
    RAISE EXCEPTION 'A settled initiative payment requires exact full reversal evidence'
      USING ERRCODE = '23514';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_initiative_gateway_reversal_evidence
  ON public.payments;
CREATE TRIGGER trg_enforce_initiative_gateway_reversal_evidence
  BEFORE UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_initiative_gateway_reversal_evidence();

-- ---------------------------------------------------------------------------
-- 10. One open protocol-v2 gateway intent per (payer_id, initiative_id).
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_initiative_one_open_gateway_intent_per_payer
  ON public.payments (payer_id, initiative_id)
  WHERE financing_plan_id IS NULL
    AND category = 'initiative'
    AND initiative_id IS NOT NULL
    AND LOWER(BTRIM(gateway_provider)) = 'moyasar'
    AND gateway_protocol_version = 2
    AND status IN ('pending', 'pending_verification');

-- ---------------------------------------------------------------------------
-- 11. Deferred (commit-time) payment<->donation bijection + exact identity.
--     Constraint triggers fire at COMMIT so the settling transaction may insert
--     the paid payment and its donation in the correct order.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_initiative_gateway_payment_bijection()
RETURNS TRIGGER AS $$
DECLARE
  match_count INTEGER;
BEGIN
  -- Only a currently-paid gateway initiative payment must own its donation.
  -- Prepared/submitted/pending_refund/failed and reversed rows are governed by
  -- the donation-side check and the reversal guard.
  IF NEW.category IS DISTINCT FROM 'initiative'
     OR NEW.initiative_id IS NULL
     OR NEW.financing_plan_id IS NOT NULL
     OR LOWER(BTRIM(COALESCE(NEW.gateway_provider, ''))) IS DISTINCT FROM 'moyasar'
     OR NEW.status IS DISTINCT FROM 'paid' THEN
    RETURN NEW;
  END IF;

  SELECT COUNT(*) INTO match_count
    FROM public.initiative_donations d
   WHERE d.payment_id = NEW.id
     AND d.settlement_channel = 'gateway'
     AND LOWER(BTRIM(COALESCE(d.status, ''))) = 'confirmed'
     AND d.initiative_id = NEW.initiative_id
     AND d.member_id = NEW.payer_id
     AND ROUND(d.amount * 100)::bigint = NEW.gateway_amount_minor
     AND ROUND(d.amount * 100)::bigint = ROUND(NEW.amount * 100)::bigint;

  IF match_count <> 1 THEN
    RAISE EXCEPTION 'A paid gateway initiative payment must have exactly one matching confirmed donation'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.enforce_initiative_gateway_donation_bijection()
RETURNS TRIGGER AS $$
DECLARE
  payment_row public.payments%ROWTYPE;
  reversal_exists BOOLEAN;
BEGIN
  IF NEW.settlement_channel IS DISTINCT FROM 'gateway' THEN
    RETURN NEW;
  END IF;

  IF NEW.payment_id IS NULL THEN
    RAISE EXCEPTION 'A gateway initiative donation must reference its settled payment'
      USING ERRCODE = '23514';
  END IF;

  SELECT * INTO payment_row FROM public.payments WHERE id = NEW.payment_id;
  IF payment_row.id IS NULL THEN
    RAISE EXCEPTION 'A gateway initiative donation must reference an existing payment'
      USING ERRCODE = '23514';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.initiative_donation_reversals r
     WHERE r.payment_id = NEW.payment_id
  ) INTO reversal_exists;

  -- The donation must match its paid (or fully reversed) Moyasar payment on
  -- member/payer, initiative, amount, SAR currency, provider and verification.
  IF payment_row.category IS DISTINCT FROM 'initiative'
     OR payment_row.initiative_id IS DISTINCT FROM NEW.initiative_id
     OR payment_row.financing_plan_id IS NOT NULL
     OR payment_row.payer_id IS DISTINCT FROM NEW.member_id
     OR LOWER(BTRIM(COALESCE(payment_row.gateway_provider, ''))) IS DISTINCT FROM 'moyasar'
     OR payment_row.gateway_verified_at IS NULL
     OR payment_row.gateway_amount_minor IS DISTINCT FROM ROUND(NEW.amount * 100)::bigint
     OR ROUND(payment_row.amount * 100)::bigint IS DISTINCT FROM ROUND(NEW.amount * 100)::bigint
     OR UPPER(BTRIM(COALESCE(payment_row.gateway_currency, ''))) IS DISTINCT FROM 'SAR'
     OR LOWER(BTRIM(COALESCE(NEW.status, ''))) IS DISTINCT FROM 'confirmed'
     OR NOT (
       payment_row.status = 'paid'
       OR (reversal_exists AND payment_row.status IN ('refunded', 'cancelled'))
     ) THEN
    RAISE EXCEPTION 'A gateway initiative donation must match its paid Moyasar payment identity'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_initiative_gateway_payment_bijection
  ON public.payments;
CREATE CONSTRAINT TRIGGER trg_enforce_initiative_gateway_payment_bijection
  AFTER INSERT OR UPDATE ON public.payments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enforce_initiative_gateway_payment_bijection();

DROP TRIGGER IF EXISTS trg_enforce_initiative_gateway_donation_bijection
  ON public.initiative_donations;
CREATE CONSTRAINT TRIGGER trg_enforce_initiative_gateway_donation_bijection
  AFTER INSERT OR UPDATE ON public.initiative_donations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enforce_initiative_gateway_donation_bijection();

-- ---------------------------------------------------------------------------
-- 12. Widen the shared gateway guards for initiative payments ONLY. Each guard
--     keeps its established function name so its existing (readiness-probed)
--     triggers keep firing; subscription and financing behavior is preserved
--     byte-for-byte and only an initiative branch is added.
-- ---------------------------------------------------------------------------

-- 12a. Protocol v2 identity/state machine: add initiative_id to the immutable
-- charge identity. The prepared/submitted/not-submitted state machine is
-- category-agnostic and is unchanged.
CREATE OR REPLACE FUNCTION public.enforce_gateway_protocol_v2_state()
RETURNS TRIGGER AS $$
DECLARE
  marker_transition BOOLEAN := FALSE;
  abandon_transition BOOLEAN := FALSE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.gateway_protocol_version = 2 THEN
      IF NEW.status IS DISTINCT FROM 'pending'
         OR NEW.gateway_status IS DISTINCT FROM 'prepared_v2'
         OR NEW.gateway_submission_started_at IS NOT NULL
         OR NEW.gateway_abandoned_at IS NOT NULL
         OR NEW.gateway_verified_at IS NOT NULL THEN
        RAISE EXCEPTION 'Gateway protocol v2 rows must start prepared and unsubmitted'
          USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.gateway_protocol_version IS DISTINCT FROM NEW.gateway_protocol_version THEN
    RAISE EXCEPTION 'Gateway protocol version is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.gateway_protocol_version IS DISTINCT FROM 2 THEN
    RETURN NEW;
  END IF;

  -- These fields identify one exact provider charge.  Protocol-v2 cancellation
  -- releases only the local plan/scope reservation; it never repurposes the
  -- same payment row or given_id for a different amount, member or initiative.
  IF NEW.payer_id IS DISTINCT FROM OLD.payer_id
     OR NEW.beneficiary_id IS DISTINCT FROM OLD.beneficiary_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.category IS DISTINCT FROM OLD.category
     OR NEW.initiative_id IS DISTINCT FROM OLD.initiative_id
     OR NEW.financing_plan_id IS DISTINCT FROM OLD.financing_plan_id
     OR NEW.financing_payment_scope IS DISTINCT FROM OLD.financing_payment_scope
     OR NEW.gateway_provider IS DISTINCT FROM OLD.gateway_provider
     OR NEW.gateway_payment_id IS DISTINCT FROM OLD.gateway_payment_id
     OR NEW.gateway_amount_minor IS DISTINCT FROM OLD.gateway_amount_minor
     OR NEW.gateway_currency IS DISTINCT FROM OLD.gateway_currency THEN
    RAISE EXCEPTION 'Gateway protocol v2 charge identity is immutable'
      USING ERRCODE = '23514';
  END IF;

  marker_transition :=
    OLD.status = 'pending'
    AND OLD.gateway_status = 'prepared_v2'
    AND OLD.gateway_submission_started_at IS NULL
    AND OLD.gateway_abandoned_at IS NULL
    AND NEW.status = 'pending_verification'
    AND NEW.gateway_status = 'submission_started'
    AND NEW.gateway_submission_started_at IS NOT NULL
    AND NEW.gateway_abandoned_at IS NULL
    AND NEW.gateway_verified_at IS NULL
    AND NEW.gateway_failure_reason IS NULL
    AND NEW.gateway_response IS NOT DISTINCT FROM OLD.gateway_response;

  abandon_transition :=
    OLD.status = 'pending'
    AND OLD.gateway_status = 'prepared_v2'
    AND OLD.gateway_submission_started_at IS NULL
    AND OLD.gateway_abandoned_at IS NULL
    AND NEW.status = 'cancelled'
    AND NEW.gateway_status = 'not_submitted'
    AND NEW.gateway_submission_started_at IS NULL
    AND NEW.gateway_abandoned_at IS NOT NULL
    AND NEW.gateway_verified_at IS NULL
    AND NEW.gateway_failure_reason IN (
      'CLIENT_CANCELLED_BEFORE_PROVIDER_SUBMISSION',
      'SESSION_EXPIRED_BEFORE_PROVIDER_SUBMISSION'
    )
    AND NEW.gateway_response IS NOT DISTINCT FROM OLD.gateway_response;

  IF OLD.gateway_status = 'prepared_v2'
     AND (
       NEW.status IS DISTINCT FROM OLD.status
       OR NEW.gateway_status IS DISTINCT FROM OLD.gateway_status
       OR NEW.gateway_submission_started_at IS DISTINCT FROM OLD.gateway_submission_started_at
       OR NEW.gateway_abandoned_at IS DISTINCT FROM OLD.gateway_abandoned_at
       OR NEW.gateway_verified_at IS DISTINCT FROM OLD.gateway_verified_at
       OR NEW.gateway_failure_reason IS DISTINCT FROM OLD.gateway_failure_reason
       OR NEW.gateway_response IS DISTINCT FROM OLD.gateway_response
     )
     AND NOT marker_transition
     AND NOT abandon_transition THEN
    RAISE EXCEPTION 'Prepared gateway session may only start submission or become not_submitted'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.gateway_submission_started_at IS NOT NULL THEN
    IF NEW.gateway_submission_started_at IS DISTINCT FROM OLD.gateway_submission_started_at
       OR NEW.gateway_abandoned_at IS NOT NULL
       OR NEW.gateway_status = 'not_submitted' THEN
      RAISE EXCEPTION 'Submitted gateway identity must remain reserved for reconciliation'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF OLD.status = 'cancelled' AND OLD.gateway_status = 'not_submitted' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.gateway_status IS DISTINCT FROM OLD.gateway_status
       OR NEW.gateway_submission_started_at IS DISTINCT FROM OLD.gateway_submission_started_at
       OR NEW.gateway_abandoned_at IS DISTINCT FROM OLD.gateway_abandoned_at
       OR NEW.gateway_failure_reason IS DISTINCT FROM OLD.gateway_failure_reason
       OR NEW.gateway_response IS DISTINCT FROM OLD.gateway_response
       OR NEW.gateway_verified_at IS DISTINCT FROM OLD.gateway_verified_at THEN
      RAISE EXCEPTION 'A not-submitted gateway session is terminal'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 12b. Managed gateway payment status/evidence. Widen the INSERT allow-list and
-- the immutable identity to include initiative payments (which require
-- initiative_id). All subscription state/evidence logic is preserved.
CREATE OR REPLACE FUNCTION public.enforce_gateway_subscription_evidence()
RETURNS trigger AS $$
DECLARE
  gateway_managed BOOLEAN;
  old_gateway_managed BOOLEAN;
  expected_minor BIGINT;
  response_status TEXT;
  response_id TEXT;
  response_currency TEXT;
  response_amount BIGINT;
  response_captured BIGINT;
  response_refunded BIGINT;
BEGIN
  gateway_managed := NEW.financing_plan_id IS NULL AND (
    NULLIF(BTRIM(COALESCE(NEW.gateway_provider, '')), '') IS NOT NULL
    OR NULLIF(BTRIM(COALESCE(NEW.gateway_payment_id::text, '')), '') IS NOT NULL
    OR LOWER(BTRIM(COALESCE(NEW.payment_method, ''))) IN ('app_payment', 'apple_pay', 'moyasar')
  );

  IF TG_OP = 'INSERT' THEN
    IF NOT gateway_managed THEN
      RETURN NEW;
    END IF;
    expected_minor := ROUND(NEW.amount::numeric * 100)::bigint;
    IF NEW.category IN ('subscription', 'initiative')
       AND (NEW.category <> 'initiative' OR NEW.initiative_id IS NOT NULL)
       AND NEW.status = 'pending'
       AND LOWER(BTRIM(COALESCE(NEW.gateway_provider, ''))) = 'moyasar'
       AND NEW.gateway_protocol_version = 2
       AND NEW.gateway_status = 'prepared_v2'
       AND NEW.gateway_submission_started_at IS NULL
       AND NULLIF(BTRIM(COALESCE(NEW.gateway_payment_id::text, '')), '') IS NOT NULL
       AND expected_minor > 0
       AND NEW.gateway_amount_minor IS NOT DISTINCT FROM expected_minor
       AND UPPER(BTRIM(COALESCE(NEW.gateway_currency, ''))) = 'SAR' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Gateway subscription rows may be inserted only as canonical prepared-v2 sessions'
      USING ERRCODE = '23514';
  END IF;

  old_gateway_managed := OLD.financing_plan_id IS NULL AND (
    NULLIF(BTRIM(COALESCE(OLD.gateway_provider, '')), '') IS NOT NULL
    OR NULLIF(BTRIM(COALESCE(OLD.gateway_payment_id::text, '')), '') IS NOT NULL
    OR LOWER(BTRIM(COALESCE(OLD.payment_method, ''))) IN ('app_payment', 'apple_pay', 'moyasar')
  );
  gateway_managed := gateway_managed OR old_gateway_managed;

  IF NOT gateway_managed THEN
    RETURN NEW;
  END IF;

  IF old_gateway_managed AND (
    NEW.payer_id IS DISTINCT FROM OLD.payer_id
    OR NEW.beneficiary_id IS DISTINCT FROM OLD.beneficiary_id
    OR NEW.financing_plan_id IS DISTINCT FROM OLD.financing_plan_id
    OR NEW.category IS DISTINCT FROM OLD.category
    OR NEW.initiative_id IS DISTINCT FROM OLD.initiative_id
    OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.gateway_provider IS DISTINCT FROM OLD.gateway_provider
    OR NEW.gateway_payment_id IS DISTINCT FROM OLD.gateway_payment_id
    OR NEW.gateway_amount_minor IS DISTINCT FROM OLD.gateway_amount_minor
    OR NEW.gateway_currency IS DISTINCT FROM OLD.gateway_currency
    OR (
      NEW.payment_method IS DISTINCT FROM OLD.payment_method
      AND NOT (
        LOWER(BTRIM(COALESCE(OLD.payment_method, ''))) IN ('app_payment', 'apple_pay')
        AND LOWER(BTRIM(COALESCE(NEW.payment_method, ''))) = 'moyasar'
      )
    )
  ) THEN
    RAISE EXCEPTION 'Gateway-managed payment charge identity is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.gateway_status IS NOT DISTINCT FROM OLD.gateway_status
     AND NEW.gateway_response IS NOT DISTINCT FROM OLD.gateway_response
     AND NEW.gateway_verified_at IS NOT DISTINCT FROM OLD.gateway_verified_at
     AND NEW.gateway_failure_reason IS NOT DISTINCT FROM OLD.gateway_failure_reason THEN
    RETURN NEW;
  END IF;

  -- The only local state transitions allowed without provider evidence are
  -- the atomic protocol-v2 submission marker and abandonment before submit.
  IF OLD.status = 'pending'
     AND OLD.gateway_status = 'prepared_v2'
     AND NEW.status = 'pending_verification'
     AND NEW.gateway_status = 'submission_started'
     AND OLD.gateway_submission_started_at IS NULL
     AND NEW.gateway_submission_started_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'pending'
     AND OLD.gateway_status = 'prepared_v2'
     AND NEW.status = 'cancelled'
     AND NEW.gateway_status = 'not_submitted'
     AND OLD.gateway_submission_started_at IS NULL
     AND NEW.gateway_submission_started_at IS NULL
     AND NEW.gateway_abandoned_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.gateway_verified_at IS NULL
     OR NEW.gateway_verified_at IS NOT DISTINCT FROM OLD.gateway_verified_at
     OR NEW.gateway_response IS NULL
     OR NEW.gateway_response IS NOT DISTINCT FROM OLD.gateway_response
     OR jsonb_typeof(NEW.gateway_response) <> 'object' THEN
    RAISE EXCEPTION 'Gateway-managed payment status requires fresh provider evidence'
      USING ERRCODE = '23514';
  END IF;

  expected_minor := ROUND(NEW.amount::numeric * 100)::bigint;
  response_status := LOWER(BTRIM(COALESCE(NEW.gateway_response->>'status', '')));
  response_id := BTRIM(COALESCE(NEW.gateway_response->>'id', ''));
  response_currency := UPPER(BTRIM(COALESCE(NEW.gateway_response->>'currency', '')));

  IF COALESCE(NEW.gateway_response->>'amount', '') !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'Gateway-managed payment evidence amount is invalid'
      USING ERRCODE = '23514';
  END IF;
  response_amount := (NEW.gateway_response->>'amount')::bigint;
  response_captured := CASE
    WHEN COALESCE(NEW.gateway_response->>'captured', '') ~ '^[0-9]+$'
      THEN (NEW.gateway_response->>'captured')::bigint
    ELSE NULL
  END;
  response_refunded := CASE
    WHEN COALESCE(NEW.gateway_response->>'refunded', '') ~ '^[0-9]+$'
      THEN (NEW.gateway_response->>'refunded')::bigint
    ELSE NULL
  END;

  IF expected_minor IS NULL OR expected_minor <= 0
     OR (
       NEW.gateway_amount_minor IS NOT NULL
       AND NEW.gateway_amount_minor IS DISTINCT FROM expected_minor
     )
     OR response_amount IS DISTINCT FROM expected_minor
     OR response_currency <> 'SAR'
     OR response_id <> BTRIM(COALESCE(NEW.gateway_payment_id::text, ''))
     OR LOWER(BTRIM(COALESCE(NEW.gateway_provider, ''))) <> 'moyasar'
     OR response_status <> LOWER(BTRIM(COALESCE(NEW.gateway_status, ''))) THEN
    RAISE EXCEPTION 'Gateway-managed payment evidence identity, amount, currency, or status mismatch'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'paid'
     AND NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status NOT IN ('refunded', 'cancelled') THEN
    RAISE EXCEPTION 'A paid gateway subscription may exit only through exact refund or void evidence'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'pending_refund'
     AND NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status NOT IN ('refunded', 'cancelled') THEN
    RAISE EXCEPTION 'A pending-refund gateway subscription may exit only through exact refund or void evidence'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'cancelled'
     AND OLD.gateway_verified_at IS NOT NULL
     AND LOWER(BTRIM(COALESCE(OLD.gateway_status, ''))) IN ('voided', 'canceled', 'cancelled') THEN
    RAISE EXCEPTION 'A verified provider cancellation cannot be resurrected'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'refunded' THEN
    RAISE EXCEPTION 'A refunded gateway subscription cannot be resurrected'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('paid', 'pending_refund')
     AND NEW.status IS DISTINCT FROM OLD.status
     AND OLD.status NOT IN ('pending', 'pending_verification') THEN
    RAISE EXCEPTION 'Gateway capture may settle only an open submitted payment'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('paid', 'pending_refund') THEN
    IF response_status NOT IN ('paid', 'captured')
       OR (response_status = 'captured' AND response_captured IS DISTINCT FROM expected_minor) THEN
      RAISE EXCEPTION 'Gateway paid state requires exact full capture evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'refunded' THEN
    IF response_status <> 'refunded'
       OR response_refunded IS DISTINCT FROM expected_minor
       OR NULLIF(BTRIM(COALESCE(NEW.gateway_response->>'refunded_at', '')), '') IS NULL THEN
      RAISE EXCEPTION 'Gateway refund state requires exact full timestamped refund evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'cancelled' THEN
    IF response_status NOT IN ('voided', 'canceled', 'cancelled') THEN
      RAISE EXCEPTION 'Gateway cancellation state requires provider cancellation evidence'
        USING ERRCODE = '23514';
    END IF;
    IF OLD.status IN ('paid', 'pending_refund') AND (
      response_captured IS DISTINCT FROM expected_minor
      OR NULLIF(BTRIM(COALESCE(NEW.gateway_response->>'voided_at', '')), '') IS NULL
    ) THEN
      RAISE EXCEPTION 'Settled gateway cancellation requires exact full timestamped void evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'failed' THEN
    IF response_status <> 'failed' THEN
      RAISE EXCEPTION 'Gateway failure state requires provider failure evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'pending_verification' THEN
    IF response_status NOT IN ('initiated', 'authorized', 'verified') THEN
      RAISE EXCEPTION 'Gateway verification state requires provider pending evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported gateway-managed payment status transition'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION public.enforce_gateway_subscription_evidence() IS
  'Prevents generic admin status/process/bulk APIs from mutating Moyasar subscription or initiative money without fresh exact provider evidence; initiative rows additionally require initiative_id.';

-- 12c. Pending-refund guard: allow the initiative category (with its own
-- captured-but-uncredited review reason). Subscription behavior is unchanged.
CREATE OR REPLACE FUNCTION public.enforce_gateway_pending_refund_state()
RETURNS TRIGGER AS $$
DECLARE
  response_id TEXT;
  response_given_id TEXT;
  response_status TEXT;
  response_currency TEXT;
  response_amount BIGINT;
  response_captured BIGINT;
  response_captured_at TEXT;
  response_refunded BIGINT;
  response_refunded_at TEXT;
  response_voided_at TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'pending_refund' THEN
      RAISE EXCEPTION 'A pending-refund gateway payment cannot be deleted'
        USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.status = 'pending_refund'
     OR (TG_OP = 'UPDATE' AND OLD.status = 'pending_refund') THEN
    IF jsonb_typeof(NEW.gateway_response) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Pending-refund payment requires verified gateway evidence'
        USING ERRCODE = '23514';
    END IF;

    response_id := NULLIF(BTRIM(NEW.gateway_response->>'id'), '');
    response_given_id := NULLIF(BTRIM(NEW.gateway_response->>'given_id'), '');
    response_status := LOWER(BTRIM(COALESCE(NEW.gateway_response->>'status', '')));
    response_currency := UPPER(BTRIM(COALESCE(NEW.gateway_response->>'currency', '')));
    response_captured := NULL;
    response_captured_at := NULLIF(BTRIM(NEW.gateway_response->>'captured_at'), '');
    response_refunded := NULL;
    response_refunded_at := NULLIF(BTRIM(NEW.gateway_response->>'refunded_at'), '');
    response_voided_at := NULLIF(BTRIM(NEW.gateway_response->>'voided_at'), '');
    BEGIN
      response_amount := (NEW.gateway_response->>'amount')::bigint;
      IF NULLIF(BTRIM(NEW.gateway_response->>'captured'), '') IS NOT NULL THEN
        response_captured := (NEW.gateway_response->>'captured')::bigint;
      END IF;
      IF NULLIF(BTRIM(NEW.gateway_response->>'refunded'), '') IS NOT NULL THEN
        response_refunded := (NEW.gateway_response->>'refunded')::bigint;
      END IF;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Pending-refund payment has invalid gateway amount evidence'
        USING ERRCODE = '23514';
    END;

    IF NEW.financing_plan_id IS NOT NULL
       OR NEW.category NOT IN ('subscription', 'initiative')
       OR (NEW.category = 'initiative' AND NEW.initiative_id IS NULL)
       OR LOWER(BTRIM(COALESCE(NEW.gateway_provider, ''))) <> 'moyasar'
       OR NULLIF(BTRIM(NEW.gateway_payment_id::text), '') IS NULL
       OR response_id IS DISTINCT FROM BTRIM(NEW.gateway_payment_id::text)
       OR (response_given_id IS NOT NULL
           AND response_given_id IS DISTINCT FROM BTRIM(NEW.gateway_payment_id::text))
       OR NEW.gateway_verified_at IS NULL
       OR NEW.gateway_amount_minor IS DISTINCT FROM ROUND(NEW.amount * 100)::bigint
       OR response_amount IS DISTINCT FROM NEW.gateway_amount_minor
       OR NULLIF(BTRIM(NEW.gateway_currency), '') IS NULL
       OR response_currency IS DISTINCT FROM UPPER(BTRIM(NEW.gateway_currency)) THEN
      RAISE EXCEPTION 'Pending-refund payment requires matching gateway identity, amount, and currency'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'pending_refund' THEN
      IF NOT (
           (
             LOWER(BTRIM(COALESCE(NEW.gateway_status, ''))) = 'paid'
             AND response_status = 'paid'
           )
           OR (
             LOWER(BTRIM(COALESCE(NEW.gateway_status, ''))) = 'captured'
             AND response_status = 'captured'
             AND response_captured IS NOT DISTINCT FROM NEW.gateway_amount_minor
             AND (
               NOT (NEW.gateway_response ? 'captured_at')
               OR response_captured_at IS NOT NULL
             )
           )
         )
         OR NEW.gateway_failure_reason IS DISTINCT FROM (
              CASE WHEN NEW.category = 'initiative'
                   THEN 'INITIATIVE_CAPTURE_UNCREDITED'
                   ELSE 'SUBSCRIPTION_LIMIT_EXCEEDED_AFTER_CAPTURE' END
            ) THEN
        RAISE EXCEPTION 'Pending-refund payment requires exact full paid/captured provider evidence and review reason'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'pending_refund' THEN
    IF NEW.payer_id IS DISTINCT FROM OLD.payer_id
       OR NEW.beneficiary_id IS DISTINCT FROM OLD.beneficiary_id
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.initiative_id IS DISTINCT FROM OLD.initiative_id
       OR NEW.financing_plan_id IS DISTINCT FROM OLD.financing_plan_id
       OR NEW.gateway_provider IS DISTINCT FROM OLD.gateway_provider
       OR NEW.gateway_payment_id IS DISTINCT FROM OLD.gateway_payment_id
       OR NEW.gateway_amount_minor IS DISTINCT FROM OLD.gateway_amount_minor
       OR NEW.gateway_currency IS DISTINCT FROM OLD.gateway_currency THEN
      RAISE EXCEPTION 'Pending-refund gateway charge identity is immutable'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT (
         NEW.status = 'refunded'
         AND LOWER(BTRIM(COALESCE(NEW.gateway_status, ''))) = 'refunded'
         AND response_status = 'refunded'
         AND response_refunded IS NOT DISTINCT FROM NEW.gateway_amount_minor
         AND response_refunded_at IS NOT NULL
       )
       AND NOT (
         NEW.status = 'cancelled'
         AND LOWER(BTRIM(COALESCE(NEW.gateway_status, ''))) = 'voided'
         AND response_status = 'voided'
         AND response_captured IS NOT DISTINCT FROM NEW.gateway_amount_minor
         AND response_voided_at IS NOT NULL
       ) THEN
      RAISE EXCEPTION 'Pending-refund resolution requires exact full refund or captured-void evidence with provider timestamp'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 12d. Capture-after-abandonment: add initiative to the allow-list. The
-- category-agnostic abandonment routing already covers cancelled/not_submitted
-- captures, and every provider-evidence check is preserved.
CREATE OR REPLACE FUNCTION public.enforce_gateway_capture_after_abandonment()
RETURNS TRIGGER AS $$
DECLARE
  initial_resolution BOOLEAN;
  financing_refund_resolution BOOLEAN;
  expected_minor BIGINT;
  response_id TEXT;
  response_given_id TEXT;
  response_status TEXT;
  response_currency TEXT;
  response_amount BIGINT;
  response_captured BIGINT;
  response_refunded BIGINT;
  response_refunded_at TEXT;
  response_voided_at TEXT;
BEGIN
  initial_resolution :=
    OLD.status = 'cancelled'
    AND LOWER(BTRIM(COALESCE(OLD.gateway_status, ''))) = 'not_submitted';
  financing_refund_resolution :=
    OLD.status = 'pending_refund'
    AND OLD.gateway_failure_reason = 'CAPTURE_AFTER_LOCAL_ABANDONMENT'
    AND OLD.financing_plan_id IS NOT NULL;

  IF TG_OP <> 'UPDATE'
     OR NOT public.is_gateway_abandonment_exception_transition(
       OLD.status::text,
       OLD.gateway_status::text,
       OLD.gateway_failure_reason::text,
       OLD.financing_plan_id::text,
       NEW.status::text,
       NEW.gateway_status::text,
       NEW.gateway_verified_at
     ) THEN
    RAISE EXCEPTION 'Invalid capture-after-abandonment transition'
      USING ERRCODE = '23514';
  END IF;

  IF (to_jsonb(NEW) - ARRAY[
        'status', 'payment_method', 'gateway_status', 'gateway_response',
        'gateway_verified_at', 'gateway_failure_reason', 'processed_at', 'updated_at'
      ]::text[]) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY[
        'status', 'payment_method', 'gateway_status', 'gateway_response',
        'gateway_verified_at', 'gateway_failure_reason', 'processed_at', 'updated_at'
      ]::text[]) THEN
    RAISE EXCEPTION 'Capture-after-abandonment charge identity is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF LOWER(BTRIM(COALESCE(NEW.gateway_provider, ''))) <> 'moyasar'
     OR LOWER(BTRIM(COALESCE(NEW.payment_method, ''))) <> 'moyasar'
     OR NULLIF(BTRIM(COALESCE(NEW.gateway_payment_id::text, '')), '') IS NULL
     OR NEW.gateway_protocol_version IS DISTINCT FROM 2
     OR NEW.gateway_submission_started_at IS NOT NULL
     OR NEW.gateway_abandoned_at IS NULL
     OR NEW.gateway_verified_at IS NULL
     OR NEW.gateway_verified_at IS NOT DISTINCT FROM OLD.gateway_verified_at
     OR NEW.gateway_response IS NULL
     OR NEW.gateway_response IS NOT DISTINCT FROM OLD.gateway_response
     OR jsonb_typeof(NEW.gateway_response) IS DISTINCT FROM 'object'
     OR NOT (
       NEW.financing_plan_id IS NOT NULL
       OR NEW.category = 'subscription'
       OR (NEW.category = 'initiative' AND NEW.initiative_id IS NOT NULL)
     ) THEN
    RAISE EXCEPTION 'Capture-after-abandonment requires canonical gateway state and fresh evidence'
      USING ERRCODE = '23514';
  END IF;

  IF initial_resolution AND (
    OLD.gateway_verified_at IS NOT NULL
    OR OLD.gateway_abandoned_at IS NULL
    OR OLD.gateway_failure_reason NOT IN (
      'CLIENT_CANCELLED_BEFORE_PROVIDER_SUBMISSION',
      'SESSION_EXPIRED_BEFORE_PROVIDER_SUBMISSION'
    )
  ) THEN
    RAISE EXCEPTION 'Capture-after-abandonment requires a canonical local abandonment'
      USING ERRCODE = '23514';
  END IF;

  expected_minor := ROUND(NEW.amount::numeric * 100)::bigint;
  IF expected_minor IS NULL OR expected_minor <= 0
     OR NEW.gateway_amount_minor IS DISTINCT FROM expected_minor
     OR UPPER(BTRIM(COALESCE(NEW.gateway_currency, ''))) <> 'SAR' THEN
    RAISE EXCEPTION 'Capture-after-abandonment local amount or currency is invalid'
      USING ERRCODE = '23514';
  END IF;

  response_id := NULLIF(BTRIM(NEW.gateway_response->>'id'), '');
  response_given_id := NULLIF(BTRIM(NEW.gateway_response->>'given_id'), '');
  response_status := LOWER(BTRIM(COALESCE(NEW.gateway_response->>'status', '')));
  response_currency := UPPER(BTRIM(COALESCE(NEW.gateway_response->>'currency', '')));
  response_refunded_at := NULLIF(BTRIM(NEW.gateway_response->>'refunded_at'), '');
  response_voided_at := NULLIF(BTRIM(NEW.gateway_response->>'voided_at'), '');

  IF COALESCE(NEW.gateway_response->>'amount', '') !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'Capture-after-abandonment provider amount is invalid'
      USING ERRCODE = '23514';
  END IF;
  response_amount := (NEW.gateway_response->>'amount')::bigint;
  response_captured := CASE
    WHEN COALESCE(NEW.gateway_response->>'captured', '') ~ '^[0-9]+$'
      THEN (NEW.gateway_response->>'captured')::bigint
    ELSE NULL
  END;
  response_refunded := CASE
    WHEN COALESCE(NEW.gateway_response->>'refunded', '') ~ '^[0-9]+$'
      THEN (NEW.gateway_response->>'refunded')::bigint
    ELSE NULL
  END;

  IF response_id IS DISTINCT FROM BTRIM(NEW.gateway_payment_id::text)
     OR (response_given_id IS NOT NULL
         AND response_given_id IS DISTINCT FROM BTRIM(NEW.gateway_payment_id::text))
     OR response_amount IS DISTINCT FROM expected_minor
     OR response_currency <> 'SAR'
     OR response_status <> LOWER(BTRIM(COALESCE(NEW.gateway_status, ''))) THEN
    RAISE EXCEPTION 'Capture-after-abandonment provider identity or amount mismatch'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.financing_plan_id IS NOT NULL AND EXISTS (
    SELECT 1
      FROM public.financing_payment_allocations a
     WHERE a.payment_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Abandoned financing capture cannot have installment allocations'
      USING ERRCODE = '23514';
  END IF;

  IF initial_resolution AND NEW.status = 'pending_refund' THEN
    IF NEW.gateway_failure_reason IS DISTINCT FROM 'CAPTURE_AFTER_LOCAL_ABANDONMENT'
       OR response_status NOT IN ('paid', 'captured')
       OR (
         response_status = 'captured'
         AND response_captured IS DISTINCT FROM expected_minor
       ) THEN
      RAISE EXCEPTION 'Late abandoned capture requires exact full paid/captured evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'refunded' THEN
    IF response_status <> 'refunded'
       OR response_refunded IS DISTINCT FROM expected_minor
       OR response_refunded_at IS NULL THEN
      RAISE EXCEPTION 'Abandoned payment refund requires exact full timestamped evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'cancelled' THEN
    IF response_status NOT IN ('voided', 'canceled', 'cancelled')
       OR (
         financing_refund_resolution
         AND (
           response_status <> 'voided'
           OR response_captured IS DISTINCT FROM expected_minor
           OR response_voided_at IS NULL
         )
       ) THEN
      RAISE EXCEPTION 'Abandoned payment cancellation requires exact provider evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF initial_resolution AND NEW.status = 'failed' THEN
    IF response_status <> 'failed' THEN
      RAISE EXCEPTION 'Abandoned payment failure requires provider failure evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported capture-after-abandonment resolution'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 12e. Electronic alias boundary: treat a canonical Moyasar initiative charge
-- (category = 'initiative' AND initiative_id set) as canonical, exactly like
-- subscription/financing. Bare electronic aliases for diya/general/manual stay
-- rejected because they never satisfy this canonical identity.
CREATE OR REPLACE FUNCTION public.enforce_electronic_payment_alias_boundary()
RETURNS TRIGGER AS $$
DECLARE
  old_method TEXT;
  new_method TEXT;
  old_electronic BOOLEAN := FALSE;
  new_electronic BOOLEAN := FALSE;
  old_canonical_identity BOOLEAN := FALSE;
  new_canonical_identity BOOLEAN := FALSE;
  new_canonical_prepared BOOLEAN := FALSE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_method := LOWER(BTRIM(COALESCE(OLD.payment_method, '')));
    old_electronic := public.is_electronic_payment_alias(old_method);
    old_canonical_identity :=
      old_electronic
      AND LOWER(BTRIM(COALESCE(OLD.gateway_provider, ''))) = 'moyasar'
      AND NULLIF(BTRIM(COALESCE(OLD.gateway_payment_id::text, '')), '') IS NOT NULL
      AND OLD.gateway_protocol_version = 2
      AND OLD.gateway_amount_minor = ROUND(OLD.amount::numeric * 100)::bigint
      AND UPPER(BTRIM(COALESCE(OLD.gateway_currency, ''))) = 'SAR'
      AND (
        OLD.category = 'subscription'
        OR OLD.financing_plan_id IS NOT NULL
        OR (OLD.category = 'initiative' AND OLD.initiative_id IS NOT NULL)
      );
  END IF;

  IF TG_OP <> 'DELETE' THEN
    new_method := LOWER(BTRIM(COALESCE(NEW.payment_method, '')));
    new_electronic := public.is_electronic_payment_alias(new_method);
    new_canonical_identity :=
      new_electronic
      AND LOWER(BTRIM(COALESCE(NEW.gateway_provider, ''))) = 'moyasar'
      AND NULLIF(BTRIM(COALESCE(NEW.gateway_payment_id::text, '')), '') IS NOT NULL
      AND NEW.gateway_protocol_version = 2
      AND NEW.gateway_amount_minor = ROUND(NEW.amount::numeric * 100)::bigint
      AND UPPER(BTRIM(COALESCE(NEW.gateway_currency, ''))) = 'SAR'
      AND (
        NEW.category = 'subscription'
        OR NEW.financing_plan_id IS NOT NULL
        OR (NEW.category = 'initiative' AND NEW.initiative_id IS NOT NULL)
      );
    new_canonical_prepared :=
      new_canonical_identity
      AND NEW.status = 'pending'
      AND NEW.gateway_status = 'prepared_v2'
      AND NEW.gateway_submission_started_at IS NULL
      AND NEW.gateway_abandoned_at IS NULL
      AND NEW.gateway_verified_at IS NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF new_electronic AND NOT new_canonical_prepared THEN
      RAISE EXCEPTION 'Electronic payment aliases require a canonical prepared Moyasar protocol-v2 session'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF old_electronic
       OR LOWER(BTRIM(COALESCE(OLD.status, ''))) IN (
         'paid', 'refunded', 'pending_refund'
       ) THEN
      RAISE EXCEPTION 'Electronic, settled, or refund-required payment evidence cannot be hard-deleted'
        USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  IF NOT old_electronic AND NOT new_electronic THEN
    RETURN NEW;
  END IF;

  IF NOT old_electronic AND new_electronic THEN
    RAISE EXCEPTION 'A manual payment cannot be relabelled as an electronic payment'
      USING ERRCODE = '23514';
  END IF;

  -- Bare historical aliases stay visible for audit. Only descriptive metadata
  -- may be corrected; money, ownership, state and provider evidence are frozen.
  IF old_electronic AND NOT old_canonical_identity THEN
    IF (to_jsonb(NEW) - ARRAY[
          'title', 'description', 'notes', 'updated_at'
        ]::text[]) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY[
          'title', 'description', 'notes', 'updated_at'
        ]::text[]) THEN
      RAISE EXCEPTION 'Historical bare electronic payment financial state is immutable'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  -- Canonical v2 rows may move only inside the existing gateway state machine.
  -- This trigger freezes their exact charge identity while migrations 20260810,
  -- 20260813, 20260815 and 20260831 validate fresh evidence and transitions.
  IF NOT new_electronic OR NOT new_canonical_identity THEN
    RAISE EXCEPTION 'Canonical gateway payment identity cannot leave the electronic workflow'
      USING ERRCODE = '23514';
  END IF;

  IF new_method IS DISTINCT FROM old_method
     AND NOT (new_method = 'moyasar' AND old_method <> 'moyasar') THEN
    RAISE EXCEPTION 'Canonical gateway payment method may only normalize to moyasar'
      USING ERRCODE = '23514';
  END IF;

  IF (to_jsonb(NEW) - ARRAY[
        'status', 'payment_method', 'gateway_status', 'gateway_response',
        'gateway_verified_at', 'gateway_failure_reason',
        'gateway_submission_started_at', 'gateway_abandoned_at',
        'processed_at', 'approved_at', 'title', 'description', 'notes', 'updated_at'
      ]::text[]) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY[
        'status', 'payment_method', 'gateway_status', 'gateway_response',
        'gateway_verified_at', 'gateway_failure_reason',
        'gateway_submission_started_at', 'gateway_abandoned_at',
        'processed_at', 'approved_at', 'title', 'description', 'notes', 'updated_at'
      ]::text[]) THEN
    RAISE EXCEPTION 'Canonical gateway charge identity is immutable'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE PLPGSQL;

COMMENT ON FUNCTION public.enforce_electronic_payment_alias_boundary() IS
  'Rejects new bare electronic aliases and freezes historical electronic financial evidence while preserving canonical Moyasar protocol v2 for subscription, financing and initiative charges.';

COMMIT;
