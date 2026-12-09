-- Link new financing and marriage-support workflow rows to immutable legal
-- document instances. Existing historical rows remain NULL and unchanged.
-- Repeat-safe, additive and intentionally does not create/approve legal text.

BEGIN;

ALTER TABLE public.loan_requests
  ADD COLUMN IF NOT EXISTS legal_document_instance_id UUID,
  ADD COLUMN IF NOT EXISTS legal_acceptance_receipt_number VARCHAR(100);

ALTER TABLE public.marriage_support_requests
  ADD COLUMN IF NOT EXISTS legal_document_instance_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'loan_requests_legal_document_fk'
       AND conrelid = 'public.loan_requests'::regclass
  ) THEN
    ALTER TABLE public.loan_requests
      ADD CONSTRAINT loan_requests_legal_document_fk
      FOREIGN KEY (legal_document_instance_id)
      REFERENCES public.legal_document_instances(id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'marriage_support_requests_legal_document_fk'
       AND conrelid = 'public.marriage_support_requests'::regclass
  ) THEN
    ALTER TABLE public.marriage_support_requests
      ADD CONSTRAINT marriage_support_requests_legal_document_fk
      FOREIGN KEY (legal_document_instance_id)
      REFERENCES public.legal_document_instances(id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_loan_requests_legal_document
  ON public.loan_requests(legal_document_instance_id)
  WHERE legal_document_instance_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_marriage_support_requests_legal_document
  ON public.marriage_support_requests(legal_document_instance_id)
  WHERE legal_document_instance_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_loan_requests_legal_acceptance_receipt
  ON public.loan_requests(legal_acceptance_receipt_number)
  WHERE legal_acceptance_receipt_number IS NOT NULL;

CREATE OR REPLACE FUNCTION public.validate_loan_legal_document_link()
RETURNS TRIGGER AS $$
DECLARE
  legal_instance public.legal_document_instances%ROWTYPE;
  beneficiary_receipt VARCHAR(100);
BEGIN
  IF NEW.legal_document_instance_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO legal_instance
    FROM public.legal_document_instances
   WHERE id = NEW.legal_document_instance_id;

  SELECT acceptance.receipt_number INTO beneficiary_receipt
    FROM public.legal_document_acceptances acceptance
   WHERE acceptance.instance_id = NEW.legal_document_instance_id
     AND acceptance.member_id = NEW.member_id
     AND acceptance.participant_role = 'beneficiary'
   LIMIT 1;

  IF legal_instance.id IS NULL
     OR legal_instance.status <> 'completed'
     OR legal_instance.template_key <> 'family_financing_declaration'
     OR legal_instance.subject_type <> 'loan_request'
     OR legal_instance.subject_id IS DISTINCT FROM NEW.id
     OR beneficiary_receipt IS NULL THEN
    RAISE EXCEPTION 'Loan request requires a completed member-bound financing declaration'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.legal_acceptance_receipt_number IS DISTINCT FROM beneficiary_receipt THEN
    RAISE EXCEPTION 'Loan legal acceptance receipt does not match immutable evidence'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_loan_legal_document_link
  ON public.loan_requests;
CREATE TRIGGER trg_validate_loan_legal_document_link
  BEFORE INSERT OR UPDATE OF id, member_id, legal_document_instance_id,
    legal_acceptance_receipt_number
  ON public.loan_requests
  FOR EACH ROW EXECUTE FUNCTION public.validate_loan_legal_document_link();

CREATE OR REPLACE FUNCTION public.validate_marriage_legal_document_link()
RETURNS TRIGGER AS $$
DECLARE
  legal_instance public.legal_document_instances%ROWTYPE;
BEGIN
  IF NEW.legal_document_instance_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO legal_instance
    FROM public.legal_document_instances
   WHERE id = NEW.legal_document_instance_id;

  IF legal_instance.id IS NULL
     OR legal_instance.template_key <> 'marriage_support_document_pack'
     OR legal_instance.subject_type <> 'marriage_support_debt_acknowledgment'
     OR legal_instance.subject_id IS DISTINCT FROM NEW.id
     OR legal_instance.status NOT IN ('awaiting_acceptance', 'fully_accepted', 'completed') THEN
    RAISE EXCEPTION 'Marriage request legal-document link does not match issued evidence'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_marriage_legal_document_link
  ON public.marriage_support_requests;
CREATE TRIGGER trg_validate_marriage_legal_document_link
  BEFORE INSERT OR UPDATE OF id, member_id, legal_document_instance_id
  ON public.marriage_support_requests
  FOR EACH ROW EXECUTE FUNCTION public.validate_marriage_legal_document_link();

COMMENT ON COLUMN public.loan_requests.legal_document_instance_id IS
  'Completed immutable financing declaration for new legal-document-enabled submissions; NULL preserves legacy history.';
COMMENT ON COLUMN public.marriage_support_requests.legal_document_instance_id IS
  'Issued immutable three-part marriage document pack for new legal-document-enabled signing workflows.';

COMMIT;
