-- Generalize the marriage declaration subject after product clarification:
-- the supplied scan is a layout/example, not a mandatory debt declaration.
-- Existing debt-acknowledgment instances remain valid and immutable.

BEGIN;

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
     OR legal_instance.subject_type NOT IN (
       'marriage_support_declaration',
       'marriage_support_debt_acknowledgment'
     )
     OR legal_instance.subject_id IS DISTINCT FROM NEW.id
     OR legal_instance.status NOT IN ('awaiting_acceptance', 'fully_accepted', 'completed') THEN
    RAISE EXCEPTION 'Marriage request legal-document link does not match issued evidence'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION public.validate_marriage_legal_document_link() IS
  'Accepts generic marriage-support declarations while retaining immutable legacy debt-example links.';

COMMIT;
