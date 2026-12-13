-- Versioned legal-document and OTP-bound acceptance foundation.
--
-- This forward-only migration is deliberately schema-only and repeat-safe.
-- It seeds NO legal text, NO approved template, and NO source-personal data.
-- A draft/approved/retired lifecycle is enforced for templates; issued
-- instances snapshot their template and business payload; acceptances are
-- append-only evidence bound to a consumed canonical otp_challenges row.
-- Completed evidence is immutable. A correction is a new completed instance
-- whose supersedes_instance_id points to the prior completed instance.

BEGIN;

CREATE TABLE IF NOT EXISTS public.legal_document_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key VARCHAR(100) NOT NULL,
  document_type VARCHAR(64) NOT NULL,
  version INTEGER NOT NULL,
  locale VARCHAR(5) NOT NULL DEFAULT 'ar',
  title_ar TEXT NOT NULL,
  content_json JSONB NOT NULL,
  participant_roles_json JSONB NOT NULL,
  content_hash CHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'draft',
  effective_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  approved_by UUID,
  retired_at TIMESTAMPTZ,

  -- Actor ids intentionally have no FK: administrators and members live in
  -- different identity tables. Authorization is enforced by the API/RBAC
  -- layer and the actor/role snapshot remains durable audit evidence.
  created_by UUID,
  created_by_role VARCHAR(64),
  approved_by_role VARCHAR(64),
  retired_by UUID,
  retired_by_role VARCHAR(64),
  retirement_reason TEXT,
  access_scope VARCHAR(40) NOT NULL DEFAULT 'authorized_participants',
  required_approval_role VARCHAR(64) NOT NULL DEFAULT 'legal_template_approver',
  retention_class VARCHAR(40) NOT NULL DEFAULT 'legal_record',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT legal_document_templates_identity_unique
    UNIQUE (template_key, version, locale),
  CONSTRAINT legal_document_templates_instance_binding_unique
    UNIQUE (id, template_key, version, content_hash),
  CONSTRAINT legal_document_templates_key_check
    CHECK (template_key ~ '^[a-z][a-z0-9_]{1,99}$'),
  CONSTRAINT legal_document_templates_type_check
    CHECK (document_type ~ '^[a-z][a-z0-9_]{1,63}$'),
  CONSTRAINT legal_document_templates_version_check CHECK (version > 0),
  CONSTRAINT legal_document_templates_locale_check CHECK (locale IN ('ar', 'en')),
  CONSTRAINT legal_document_templates_title_check CHECK (BTRIM(title_ar) <> ''),
  CONSTRAINT legal_document_templates_content_shape_check
    CHECK (jsonb_typeof(content_json) = 'object'),
  CONSTRAINT legal_document_templates_roles_shape_check
    CHECK (jsonb_typeof(participant_roles_json) = 'array'),
  CONSTRAINT legal_document_templates_hash_check
    CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT legal_document_templates_status_check
    CHECK (status IN ('draft', 'approved', 'retired')),
  CONSTRAINT legal_document_templates_access_scope_check
    CHECK (access_scope IN ('authorized_participants', 'legal_operations', 'administrators')),
  CONSTRAINT legal_document_templates_state_shape_check CHECK (
    (
      status = 'draft'
      AND effective_at IS NULL
      AND approved_at IS NULL
      AND approved_by IS NULL
      AND retired_at IS NULL
      AND retired_by IS NULL
    )
    OR (
      status = 'approved'
      AND effective_at IS NOT NULL
      AND approved_at IS NOT NULL
      AND approved_by IS NOT NULL
      AND retired_at IS NULL
      AND retired_by IS NULL
    )
    OR (
      status = 'retired'
      AND effective_at IS NOT NULL
      AND approved_at IS NOT NULL
      AND approved_by IS NOT NULL
      AND retired_at IS NOT NULL
      AND retired_by IS NOT NULL
      AND BTRIM(COALESCE(retirement_reason, '')) <> ''
    )
  )
);

-- One currently effective version per logical Arabic/English template.
CREATE UNIQUE INDEX IF NOT EXISTS uq_legal_document_templates_approved
  ON public.legal_document_templates(template_key, locale)
  WHERE status = 'approved';

CREATE INDEX IF NOT EXISTS idx_legal_document_templates_type_status
  ON public.legal_document_templates(document_type, status, version DESC);

CREATE INDEX IF NOT EXISTS idx_legal_document_templates_retention
  ON public.legal_document_templates(retention_class, retired_at)
  WHERE status = 'retired';

CREATE TABLE IF NOT EXISTS public.legal_document_instances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_number VARCHAR(80) NOT NULL UNIQUE,
  template_id UUID NOT NULL,
  template_key VARCHAR(100) NOT NULL,
  template_version INTEGER NOT NULL,
  template_content_hash CHAR(64) NOT NULL,
  subject_type VARCHAR(64) NOT NULL,
  subject_id UUID NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'draft',
  payload_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  document_hash CHAR(64),
  amount NUMERIC(14,2),
  currency CHAR(3),
  amount_words_ar TEXT,
  issued_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  final_pdf_path TEXT,
  final_pdf_hash CHAR(64),
  final_pdf_size BIGINT,
  supersedes_instance_id UUID,
  retention_until DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Complete template snapshot. These fields make historical evidence
  -- independent of later template retirement or new versions.
  template_locale VARCHAR(5) NOT NULL,
  template_title_ar TEXT NOT NULL,
  template_content_json JSONB NOT NULL,
  participant_roles_json_snapshot JSONB NOT NULL,

  created_by UUID,
  created_by_role VARCHAR(64),
  issued_by UUID,
  issued_by_role VARCHAR(64),
  completed_by UUID,
  completed_by_role VARCHAR(64),
  access_scope VARCHAR(40) NOT NULL DEFAULT 'authorized_participants',
  retention_policy_key VARCHAR(64) NOT NULL DEFAULT 'legal_record_default',
  legal_hold BOOLEAN NOT NULL DEFAULT false,
  fully_accepted_at TIMESTAMPTZ,
  final_pdf_generated_at TIMESTAMPTZ,
  voided_at TIMESTAMPTZ,
  voided_by UUID,
  void_reason TEXT,
  superseded_at TIMESTAMPTZ,
  supersession_reason TEXT,

  CONSTRAINT legal_document_instances_template_binding_fk
    FOREIGN KEY (template_id, template_key, template_version, template_content_hash)
    REFERENCES public.legal_document_templates(id, template_key, version, content_hash)
    ON DELETE RESTRICT,
  CONSTRAINT legal_document_instances_supersedes_fk
    FOREIGN KEY (supersedes_instance_id)
    REFERENCES public.legal_document_instances(id)
    ON DELETE RESTRICT,
  CONSTRAINT legal_document_instances_one_correction_unique
    UNIQUE (supersedes_instance_id),
  CONSTRAINT legal_document_instances_acceptance_binding_unique
    UNIQUE (id, template_version, document_hash),
  CONSTRAINT legal_document_instances_number_check
    CHECK (BTRIM(document_number) <> ''),
  CONSTRAINT legal_document_instances_subject_type_check
    CHECK (subject_type ~ '^[a-z][a-z0-9_]{1,63}$'),
  CONSTRAINT legal_document_instances_payload_shape_check
    CHECK (jsonb_typeof(payload_snapshot) = 'object'),
  CONSTRAINT legal_document_instances_template_snapshot_shape_check CHECK (
    template_locale IN ('ar', 'en')
    AND BTRIM(template_title_ar) <> ''
    AND jsonb_typeof(template_content_json) = 'object'
    AND jsonb_typeof(participant_roles_json_snapshot) = 'array'
  ),
  CONSTRAINT legal_document_instances_template_hash_check
    CHECK (template_content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT legal_document_instances_document_hash_check
    CHECK (document_hash IS NULL OR document_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT legal_document_instances_pdf_hash_check
    CHECK (final_pdf_hash IS NULL OR final_pdf_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT legal_document_instances_pdf_size_check
    CHECK (final_pdf_size IS NULL OR final_pdf_size > 0),
  CONSTRAINT legal_document_instances_pdf_private_path_check CHECK (
    final_pdf_path IS NULL
    OR (
      BTRIM(final_pdf_path) <> ''
      AND final_pdf_path !~* '^(https?://|file://|/)'
      AND POSITION('..' IN final_pdf_path) = 0
    )
  ),
  CONSTRAINT legal_document_instances_amount_shape_check CHECK (
    (
      amount IS NULL
      AND currency IS NULL
      AND amount_words_ar IS NULL
    )
    OR (
      amount IS NOT NULL
      AND amount >= 0
      AND currency ~ '^[A-Z]{3}$'
      AND BTRIM(COALESCE(amount_words_ar, '')) <> ''
    )
  ),
  CONSTRAINT legal_document_instances_status_check CHECK (
    status IN ('draft', 'awaiting_acceptance', 'fully_accepted', 'completed', 'voided', 'superseded')
  ),
  CONSTRAINT legal_document_instances_access_scope_check
    CHECK (access_scope IN ('authorized_participants', 'legal_operations', 'administrators')),
  CONSTRAINT legal_document_instances_not_self_superseding_check
    CHECK (supersedes_instance_id IS NULL OR supersedes_instance_id <> id),
  CONSTRAINT legal_document_instances_issue_shape_check CHECK (
    (status = 'draft' AND issued_at IS NULL AND document_hash IS NULL)
    OR (
      status IN ('awaiting_acceptance', 'fully_accepted', 'completed', 'superseded')
      AND issued_at IS NOT NULL
      AND document_hash IS NOT NULL
    )
    OR (
      status = 'voided'
      AND ((issued_at IS NULL AND document_hash IS NULL) OR (issued_at IS NOT NULL AND document_hash IS NOT NULL))
    )
  ),
  CONSTRAINT legal_document_instances_acceptance_shape_check CHECK (
    (status IN ('draft', 'awaiting_acceptance', 'voided') AND fully_accepted_at IS NULL)
    OR (status IN ('fully_accepted', 'completed', 'superseded') AND fully_accepted_at IS NOT NULL)
  ),
  CONSTRAINT legal_document_instances_completion_shape_check CHECK (
    (
      status IN ('completed', 'superseded')
      AND completed_at IS NOT NULL
      AND completed_by IS NOT NULL
      AND final_pdf_path IS NOT NULL
      AND final_pdf_hash IS NOT NULL
      AND final_pdf_size IS NOT NULL
      AND final_pdf_generated_at IS NOT NULL
    )
    OR (
      status NOT IN ('completed', 'superseded')
      AND completed_at IS NULL
      AND final_pdf_path IS NULL
      AND final_pdf_hash IS NULL
      AND final_pdf_size IS NULL
      AND final_pdf_generated_at IS NULL
    )
  ),
  CONSTRAINT legal_document_instances_void_shape_check CHECK (
    (
      status = 'voided'
      AND voided_at IS NOT NULL
      AND voided_by IS NOT NULL
      AND BTRIM(COALESCE(void_reason, '')) <> ''
    )
    OR (
      status <> 'voided'
      AND voided_at IS NULL
      AND voided_by IS NULL
      AND void_reason IS NULL
    )
  ),
  CONSTRAINT legal_document_instances_superseded_shape_check CHECK (
    (
      status = 'superseded'
      AND superseded_at IS NOT NULL
      AND BTRIM(COALESCE(supersession_reason, '')) <> ''
    )
    OR (
      status <> 'superseded'
      AND superseded_at IS NULL
      AND supersession_reason IS NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_legal_document_instances_subject
  ON public.legal_document_instances(subject_type, subject_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_legal_document_instances_status
  ON public.legal_document_instances(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_legal_document_instances_template
  ON public.legal_document_instances(template_key, template_version, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_legal_document_instances_retention
  ON public.legal_document_instances(retention_until, status)
  WHERE legal_hold = false AND retention_until IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_legal_document_instances_supersession
  ON public.legal_document_instances(supersedes_instance_id)
  WHERE supersedes_instance_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.legal_document_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id UUID NOT NULL
    REFERENCES public.legal_document_instances(id) ON DELETE RESTRICT,
  member_id UUID NOT NULL
    REFERENCES public.members(id) ON DELETE RESTRICT,
  role VARCHAR(64) NOT NULL,
  signing_order INTEGER NOT NULL,
  display_name_snapshot TEXT NOT NULL,
  phone_last4 CHAR(4),
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  assigned_by UUID,
  assigned_by_role VARCHAR(64),

  CONSTRAINT legal_document_participants_role_unique
    UNIQUE (instance_id, role),
  CONSTRAINT legal_document_participants_order_unique
    UNIQUE (instance_id, signing_order),
  CONSTRAINT legal_document_participants_member_unique
    UNIQUE (instance_id, member_id),
  CONSTRAINT legal_document_participants_acceptance_binding_unique
    UNIQUE (id, instance_id, member_id, role),
  CONSTRAINT legal_document_participants_role_check
    CHECK (role ~ '^[a-z][a-z0-9_]{1,63}$'),
  CONSTRAINT legal_document_participants_order_check CHECK (signing_order > 0),
  CONSTRAINT legal_document_participants_name_check
    CHECK (BTRIM(display_name_snapshot) <> ''),
  CONSTRAINT legal_document_participants_phone_last4_check
    CHECK (phone_last4 IS NULL OR phone_last4 ~ '^[0-9]{4}$'),
  CONSTRAINT legal_document_participants_status_check
    CHECK (status IN ('pending', 'accepted')),
  CONSTRAINT legal_document_participants_state_shape_check CHECK (
    (status = 'pending' AND accepted_at IS NULL)
    OR (status = 'accepted' AND accepted_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_legal_document_participants_member_pending
  ON public.legal_document_participants(member_id, created_at DESC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_legal_document_participants_instance_order
  ON public.legal_document_participants(instance_id, signing_order);

CREATE TABLE IF NOT EXISTS public.legal_document_acceptances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id UUID NOT NULL,
  participant_id UUID NOT NULL,
  member_id UUID NOT NULL,
  participant_role VARCHAR(64) NOT NULL,
  otp_challenge_id UUID NOT NULL UNIQUE
    REFERENCES public.otp_challenges(id) ON DELETE RESTRICT,
  template_version INTEGER NOT NULL,
  document_hash CHAR(64) NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_address INET,
  user_agent_hash CHAR(64),
  method VARCHAR(30) NOT NULL DEFAULT 'sms_otp',
  receipt_number VARCHAR(100) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT legal_document_acceptances_instance_binding_fk
    FOREIGN KEY (instance_id, template_version, document_hash)
    REFERENCES public.legal_document_instances(id, template_version, document_hash)
    ON DELETE RESTRICT,
  CONSTRAINT legal_document_acceptances_participant_binding_fk
    FOREIGN KEY (participant_id, instance_id, member_id, participant_role)
    REFERENCES public.legal_document_participants(id, instance_id, member_id, role)
    ON DELETE RESTRICT,
  CONSTRAINT legal_document_acceptances_member_fk
    FOREIGN KEY (member_id) REFERENCES public.members(id) ON DELETE RESTRICT,
  CONSTRAINT legal_document_acceptances_participant_unique UNIQUE (participant_id),
  CONSTRAINT legal_document_acceptances_member_role_unique
    UNIQUE (instance_id, member_id, participant_role),
  CONSTRAINT legal_document_acceptances_role_check
    CHECK (participant_role ~ '^[a-z][a-z0-9_]{1,63}$'),
  CONSTRAINT legal_document_acceptances_version_check CHECK (template_version > 0),
  CONSTRAINT legal_document_acceptances_document_hash_check
    CHECK (document_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT legal_document_acceptances_user_agent_hash_check
    CHECK (user_agent_hash IS NULL OR user_agent_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT legal_document_acceptances_method_check CHECK (method = 'sms_otp'),
  CONSTRAINT legal_document_acceptances_receipt_check CHECK (BTRIM(receipt_number) <> '')
);

CREATE INDEX IF NOT EXISTS idx_legal_document_acceptances_instance
  ON public.legal_document_acceptances(instance_id, accepted_at, id);

CREATE INDEX IF NOT EXISTS idx_legal_document_acceptances_member
  ON public.legal_document_acceptances(member_id, accepted_at DESC);

-- Validates the role list at insert/edit time. SQL CHECK constraints cannot
-- contain the required set-returning duplicate checks.
CREATE OR REPLACE FUNCTION public.validate_legal_document_template_roles()
RETURNS TRIGGER AS $$
DECLARE
  role_count INTEGER;
  distinct_role_count INTEGER;
BEGIN
  IF jsonb_typeof(NEW.participant_roles_json) <> 'array'
     OR jsonb_array_length(NEW.participant_roles_json) = 0 THEN
    RAISE EXCEPTION 'A legal template requires an ordered, non-empty role array'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM jsonb_array_elements(NEW.participant_roles_json) AS role(value)
     WHERE jsonb_typeof(role.value) <> 'string'
        OR (role.value #>> '{}') !~ '^[a-z][a-z0-9_]{1,63}$'
  ) THEN
    RAISE EXCEPTION 'Legal template participant roles must be normalized strings'
      USING ERRCODE = '23514';
  END IF;

  SELECT COUNT(*), COUNT(DISTINCT role.value #>> '{}')
    INTO role_count, distinct_role_count
    FROM jsonb_array_elements(NEW.participant_roles_json) AS role(value);

  IF role_count <> distinct_role_count THEN
    RAISE EXCEPTION 'Legal template participant roles must be unique'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_legal_document_template_roles
  ON public.legal_document_templates;
CREATE TRIGGER trg_validate_legal_document_template_roles
  BEFORE INSERT OR UPDATE OF participant_roles_json
  ON public.legal_document_templates
  FOR EACH ROW EXECUTE FUNCTION public.validate_legal_document_template_roles();

CREATE OR REPLACE FUNCTION public.protect_legal_document_template()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status = 'retired' THEN
    RAISE EXCEPTION 'Retired legal templates are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'approved' THEN
    IF NEW.template_key IS DISTINCT FROM OLD.template_key
       OR NEW.document_type IS DISTINCT FROM OLD.document_type
       OR NEW.version IS DISTINCT FROM OLD.version
       OR NEW.locale IS DISTINCT FROM OLD.locale
       OR NEW.title_ar IS DISTINCT FROM OLD.title_ar
       OR NEW.content_json IS DISTINCT FROM OLD.content_json
       OR NEW.participant_roles_json IS DISTINCT FROM OLD.participant_roles_json
       OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
       OR NEW.effective_at IS DISTINCT FROM OLD.effective_at
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_by_role IS DISTINCT FROM OLD.approved_by_role
       OR NEW.access_scope IS DISTINCT FROM OLD.access_scope
       OR NEW.required_approval_role IS DISTINCT FROM OLD.required_approval_role
       OR NEW.retention_class IS DISTINCT FROM OLD.retention_class THEN
      RAISE EXCEPTION 'Approved legal template content and approval identity are immutable'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.status NOT IN ('approved', 'retired') THEN
      RAISE EXCEPTION 'An approved legal template may only be retired'
        USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.status = 'draft' AND NEW.status NOT IN ('draft', 'approved') THEN
    RAISE EXCEPTION 'A draft legal template may only remain draft or become approved'
      USING ERRCODE = '23514';
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_legal_document_template
  ON public.legal_document_templates;
CREATE TRIGGER trg_protect_legal_document_template
  BEFORE UPDATE ON public.legal_document_templates
  FOR EACH ROW EXECUTE FUNCTION public.protect_legal_document_template();

CREATE OR REPLACE FUNCTION public.prevent_effective_legal_template_delete()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status IN ('approved', 'retired') THEN
    RAISE EXCEPTION 'Approved or retired legal templates are retained evidence and cannot be deleted'
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_effective_legal_template_delete
  ON public.legal_document_templates;
CREATE TRIGGER trg_prevent_effective_legal_template_delete
  BEFORE DELETE ON public.legal_document_templates
  FOR EACH ROW EXECUTE FUNCTION public.prevent_effective_legal_template_delete();

CREATE OR REPLACE FUNCTION public.validate_legal_document_instance_template()
RETURNS TRIGGER AS $$
DECLARE
  source_template public.legal_document_templates%ROWTYPE;
  prior_instance public.legal_document_instances%ROWTYPE;
BEGIN
  SELECT * INTO source_template
    FROM public.legal_document_templates
   WHERE id = NEW.template_id;

  IF NOT FOUND
     OR source_template.status <> 'approved'
     OR source_template.effective_at > NOW() THEN
    RAISE EXCEPTION 'Legal document instances require a currently approved template'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.template_key IS DISTINCT FROM source_template.template_key
     OR NEW.template_version IS DISTINCT FROM source_template.version
     OR NEW.template_content_hash IS DISTINCT FROM source_template.content_hash
     OR NEW.template_locale IS DISTINCT FROM source_template.locale
     OR NEW.template_title_ar IS DISTINCT FROM source_template.title_ar
     OR NEW.template_content_json IS DISTINCT FROM source_template.content_json
     OR NEW.participant_roles_json_snapshot IS DISTINCT FROM source_template.participant_roles_json THEN
    RAISE EXCEPTION 'Legal document instance template snapshot does not match its approved template'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.supersedes_instance_id IS NOT NULL THEN
    SELECT * INTO prior_instance
      FROM public.legal_document_instances
     WHERE id = NEW.supersedes_instance_id;

    IF NOT FOUND
       OR prior_instance.status <> 'completed'
       OR NEW.subject_type IS DISTINCT FROM prior_instance.subject_type
       OR NEW.subject_id IS DISTINCT FROM prior_instance.subject_id THEN
      RAISE EXCEPTION 'A correction must supersede a completed instance for the same subject'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_legal_document_instance_template
  ON public.legal_document_instances;
CREATE TRIGGER trg_validate_legal_document_instance_template
  BEFORE INSERT OR UPDATE OF
    template_id, template_key, template_version, template_content_hash,
    template_locale, template_title_ar, template_content_json,
    participant_roles_json_snapshot, supersedes_instance_id,
    subject_type, subject_id
  ON public.legal_document_instances
  FOR EACH ROW EXECUTE FUNCTION public.validate_legal_document_instance_template();

CREATE OR REPLACE FUNCTION public.protect_legal_document_instance()
RETURNS TRIGGER AS $$
DECLARE
  participants_match BOOLEAN;
  correction_ready BOOLEAN;
BEGIN
  IF OLD.status IN ('voided', 'superseded') THEN
    RAISE EXCEPTION 'Voided or superseded legal document instances are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'completed' THEN
    IF NEW.status <> 'superseded'
       OR NEW.template_id IS DISTINCT FROM OLD.template_id
       OR NEW.template_key IS DISTINCT FROM OLD.template_key
       OR NEW.template_version IS DISTINCT FROM OLD.template_version
       OR NEW.template_content_hash IS DISTINCT FROM OLD.template_content_hash
       OR NEW.template_locale IS DISTINCT FROM OLD.template_locale
       OR NEW.template_title_ar IS DISTINCT FROM OLD.template_title_ar
       OR NEW.template_content_json IS DISTINCT FROM OLD.template_content_json
       OR NEW.participant_roles_json_snapshot IS DISTINCT FROM OLD.participant_roles_json_snapshot
       OR NEW.subject_type IS DISTINCT FROM OLD.subject_type
       OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
       OR NEW.payload_snapshot IS DISTINCT FROM OLD.payload_snapshot
       OR NEW.document_hash IS DISTINCT FROM OLD.document_hash
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.amount_words_ar IS DISTINCT FROM OLD.amount_words_ar
       OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
       OR NEW.fully_accepted_at IS DISTINCT FROM OLD.fully_accepted_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.completed_by IS DISTINCT FROM OLD.completed_by
       OR NEW.final_pdf_path IS DISTINCT FROM OLD.final_pdf_path
       OR NEW.final_pdf_hash IS DISTINCT FROM OLD.final_pdf_hash
       OR NEW.final_pdf_size IS DISTINCT FROM OLD.final_pdf_size
       OR NEW.final_pdf_generated_at IS DISTINCT FROM OLD.final_pdf_generated_at
       OR NEW.supersedes_instance_id IS DISTINCT FROM OLD.supersedes_instance_id
       OR NEW.retention_until IS DISTINCT FROM OLD.retention_until
       OR NEW.retention_policy_key IS DISTINCT FROM OLD.retention_policy_key
       OR NEW.legal_hold IS DISTINCT FROM OLD.legal_hold
       OR NEW.access_scope IS DISTINCT FROM OLD.access_scope THEN
      RAISE EXCEPTION 'Completed legal document instances are immutable; use a superseding correction'
        USING ERRCODE = '23514';
    END IF;

    SELECT EXISTS (
      SELECT 1
        FROM public.legal_document_instances correction
       WHERE correction.supersedes_instance_id = OLD.id
         AND correction.status = 'completed'
    ) INTO correction_ready;

    IF NOT correction_ready THEN
      RAISE EXCEPTION 'A completed correction must exist before superseding legal evidence'
        USING ERRCODE = '23514';
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  IF OLD.status <> 'draft' AND (
       NEW.template_id IS DISTINCT FROM OLD.template_id
       OR NEW.template_key IS DISTINCT FROM OLD.template_key
       OR NEW.template_version IS DISTINCT FROM OLD.template_version
       OR NEW.template_content_hash IS DISTINCT FROM OLD.template_content_hash
       OR NEW.template_locale IS DISTINCT FROM OLD.template_locale
       OR NEW.template_title_ar IS DISTINCT FROM OLD.template_title_ar
       OR NEW.template_content_json IS DISTINCT FROM OLD.template_content_json
       OR NEW.participant_roles_json_snapshot IS DISTINCT FROM OLD.participant_roles_json_snapshot
       OR NEW.subject_type IS DISTINCT FROM OLD.subject_type
       OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
       OR NEW.payload_snapshot IS DISTINCT FROM OLD.payload_snapshot
       OR NEW.document_hash IS DISTINCT FROM OLD.document_hash
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.amount_words_ar IS DISTINCT FROM OLD.amount_words_ar
       OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
       OR NEW.supersedes_instance_id IS DISTINCT FROM OLD.supersedes_instance_id
  ) THEN
    RAISE EXCEPTION 'Issued legal document identity and snapshots are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF (OLD.status = 'draft' AND NEW.status NOT IN ('draft', 'awaiting_acceptance', 'voided'))
     OR (OLD.status = 'awaiting_acceptance' AND NEW.status NOT IN ('awaiting_acceptance', 'fully_accepted', 'voided'))
     OR (OLD.status = 'fully_accepted' AND NEW.status NOT IN ('fully_accepted', 'completed', 'voided')) THEN
    RAISE EXCEPTION 'Invalid legal document instance status transition'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'awaiting_acceptance' THEN
    SELECT
      COUNT(*) = jsonb_array_length(NEW.participant_roles_json_snapshot)
      AND NOT EXISTS (
        SELECT 1
          FROM jsonb_array_elements_text(NEW.participant_roles_json_snapshot)
               WITH ORDINALITY AS expected(role, signing_order)
          LEFT JOIN public.legal_document_participants participant
            ON participant.instance_id = NEW.id
           AND participant.role = expected.role
           AND participant.signing_order = expected.signing_order
         WHERE participant.id IS NULL
      )
      INTO participants_match
      FROM public.legal_document_participants
     WHERE instance_id = NEW.id;

    IF NOT COALESCE(participants_match, false) THEN
      RAISE EXCEPTION 'Issued legal document participants must exactly match the ordered template roles'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status IN ('fully_accepted', 'completed') AND EXISTS (
    SELECT 1
      FROM public.legal_document_participants
     WHERE instance_id = NEW.id
       AND status <> 'accepted'
  ) THEN
    RAISE EXCEPTION 'Every ordered participant must accept before document completion'
      USING ERRCODE = '23514';
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_legal_document_instance
  ON public.legal_document_instances;
CREATE TRIGGER trg_protect_legal_document_instance
  BEFORE UPDATE ON public.legal_document_instances
  FOR EACH ROW EXECUTE FUNCTION public.protect_legal_document_instance();

CREATE OR REPLACE FUNCTION public.prevent_issued_legal_document_delete()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'Issued legal document instances are retained evidence and cannot be deleted'
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_issued_legal_document_delete
  ON public.legal_document_instances;
CREATE TRIGGER trg_prevent_issued_legal_document_delete
  BEFORE DELETE ON public.legal_document_instances
  FOR EACH ROW EXECUTE FUNCTION public.prevent_issued_legal_document_delete();

CREATE OR REPLACE FUNCTION public.protect_legal_document_participant()
RETURNS TRIGGER AS $$
DECLARE
  instance_status VARCHAR(30);
  matching_acceptance BOOLEAN;
BEGIN
  SELECT status INTO instance_status
    FROM public.legal_document_instances
   WHERE id = COALESCE(NEW.instance_id, OLD.instance_id);

  IF TG_OP = 'INSERT' THEN
    IF instance_status <> 'draft' THEN
      RAISE EXCEPTION 'Participants may only be assigned while a legal document is draft'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF instance_status <> 'draft' THEN
      RAISE EXCEPTION 'Issued legal document participants are immutable'
        USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  IF instance_status = 'draft' THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.legal_document_acceptances acceptance
     WHERE acceptance.participant_id = OLD.id
       AND acceptance.accepted_at = NEW.accepted_at
  ) INTO matching_acceptance;

  IF NEW.instance_id IS DISTINCT FROM OLD.instance_id
     OR NEW.member_id IS DISTINCT FROM OLD.member_id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.signing_order IS DISTINCT FROM OLD.signing_order
     OR NEW.display_name_snapshot IS DISTINCT FROM OLD.display_name_snapshot
     OR NEW.phone_last4 IS DISTINCT FROM OLD.phone_last4
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.status <> 'accepted'
     OR NEW.accepted_at IS NULL
     OR NOT matching_acceptance THEN
    RAISE EXCEPTION 'Issued legal document participants are immutable except through a valid acceptance'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_legal_document_participant
  ON public.legal_document_participants;
CREATE TRIGGER trg_protect_legal_document_participant
  BEFORE INSERT OR UPDATE OR DELETE ON public.legal_document_participants
  FOR EACH ROW EXECUTE FUNCTION public.protect_legal_document_participant();

CREATE OR REPLACE FUNCTION public.validate_legal_document_acceptance()
RETURNS TRIGGER AS $$
DECLARE
  instance_row public.legal_document_instances%ROWTYPE;
  participant_row public.legal_document_participants%ROWTYPE;
  challenge_row public.otp_challenges%ROWTYPE;
BEGIN
  SELECT * INTO instance_row
    FROM public.legal_document_instances
   WHERE id = NEW.instance_id
   FOR UPDATE;

  SELECT * INTO participant_row
    FROM public.legal_document_participants
   WHERE id = NEW.participant_id
   FOR UPDATE;

  SELECT * INTO challenge_row
    FROM public.otp_challenges
   WHERE id = NEW.otp_challenge_id;

  IF instance_row.status <> 'awaiting_acceptance' THEN
    RAISE EXCEPTION 'Legal acceptances require an instance awaiting acceptance'
      USING ERRCODE = '23514';
  END IF;

  IF participant_row.status <> 'pending'
     OR participant_row.instance_id IS DISTINCT FROM NEW.instance_id
     OR participant_row.member_id IS DISTINCT FROM NEW.member_id
     OR participant_row.role IS DISTINCT FROM NEW.participant_role THEN
    RAISE EXCEPTION 'Legal acceptance participant identity does not match'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.legal_document_participants earlier
     WHERE earlier.instance_id = participant_row.instance_id
       AND earlier.signing_order < participant_row.signing_order
       AND earlier.status <> 'accepted'
  ) THEN
    RAISE EXCEPTION 'Legal document participants must accept in signing order'
      USING ERRCODE = '23514';
  END IF;

  IF challenge_row.id IS NULL
     OR challenge_row.purpose <> 'document_acceptance'
     OR challenge_row.subject_type <> 'legal_document_instance'
     OR challenge_row.subject_id IS DISTINCT FROM NEW.instance_id
     OR challenge_row.member_id IS DISTINCT FROM NEW.member_id
     OR challenge_row.participant_role IS DISTINCT FROM NEW.participant_role
     OR challenge_row.template_version IS DISTINCT FROM NEW.template_version::text
     OR challenge_row.document_hash IS DISTINCT FROM NEW.document_hash
     OR challenge_row.consumed_at IS NULL
     OR challenge_row.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Legal acceptance OTP binding does not match the document evidence'
      USING ERRCODE = '23514';
  END IF;

  NEW.accepted_at := NOW();
  NEW.created_at := NEW.accepted_at;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_legal_document_acceptance
  ON public.legal_document_acceptances;
CREATE TRIGGER trg_validate_legal_document_acceptance
  BEFORE INSERT ON public.legal_document_acceptances
  FOR EACH ROW EXECUTE FUNCTION public.validate_legal_document_acceptance();

CREATE OR REPLACE FUNCTION public.apply_legal_document_acceptance()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE public.legal_document_participants
     SET status = 'accepted', accepted_at = NEW.accepted_at
   WHERE id = NEW.participant_id;

  IF NOT EXISTS (
    SELECT 1
      FROM public.legal_document_participants
     WHERE instance_id = NEW.instance_id
       AND status <> 'accepted'
  ) THEN
    UPDATE public.legal_document_instances
       SET status = 'fully_accepted',
           fully_accepted_at = NEW.accepted_at,
           updated_at = NOW()
     WHERE id = NEW.instance_id
       AND status = 'awaiting_acceptance';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_apply_legal_document_acceptance
  ON public.legal_document_acceptances;
CREATE TRIGGER trg_apply_legal_document_acceptance
  AFTER INSERT ON public.legal_document_acceptances
  FOR EACH ROW EXECUTE FUNCTION public.apply_legal_document_acceptance();

CREATE OR REPLACE FUNCTION public.prevent_legal_document_acceptance_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Legal document acceptances are append-only'
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_legal_document_acceptance_mutation
  ON public.legal_document_acceptances;
CREATE TRIGGER trg_prevent_legal_document_acceptance_mutation
  BEFORE UPDATE OR DELETE ON public.legal_document_acceptances
  FOR EACH ROW EXECUTE FUNCTION public.prevent_legal_document_acceptance_mutation();

COMMENT ON TABLE public.legal_document_templates IS
  'Versioned legal templates. No approved legal text is seeded by migration; approval is a separate RBAC-governed action.';
COMMENT ON TABLE public.legal_document_instances IS
  'Immutable issued legal-document snapshots. Completed corrections are new rows linked by supersedes_instance_id.';
COMMENT ON COLUMN public.legal_document_instances.payload_snapshot IS
  'Point-in-time subject payload. Treat as confidential participant-only legal data.';
COMMENT ON COLUMN public.legal_document_instances.final_pdf_path IS
  'Private storage key only, never a public URL.';
COMMENT ON TABLE public.legal_document_acceptances IS
  'Append-only OTP-bound acceptance evidence; no OTP plaintext or full user-agent value is stored.';

COMMIT;
