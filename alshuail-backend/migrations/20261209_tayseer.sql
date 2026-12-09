BEGIN;

-- Tayseer notifications are written once per event through an idempotency key.
-- Same column and index names as the financing reminder migrations, so either order is safe.
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_idempotency_key
  ON public.notifications(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS tayseer_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  member_id uuid NOT NULL REFERENCES members(id),
  membership_number text,
  phone text,
  applicant_name text NOT NULL,
  national_id text NOT NULL,
  employment text NOT NULL CHECK (employment IN ('employed', 'unemployed')),
  goods_type text NOT NULL,
  goods_description text NOT NULL,
  goods_url text,
  member_notes text,
  purchase_amount integer NOT NULL CHECK (purchase_amount > 0),
  service_fee integer NOT NULL CHECK (service_fee >= 0),
  policy_snapshot jsonb NOT NULL,
  paid_subscriptions integer NOT NULL CHECK (paid_subscriptions >= 0),
  requires_exception boolean NOT NULL,
  declarations jsonb NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN (
    'draft', 'submitted', 'in_review', 'needs_information', 'recommended', 'approved',
    'purchasing', 'purchased', 'awaiting_contract', 'awaiting_note', 'ready', 'delivered',
    'repaying', 'late', 'defaulted', 'completed', 'rejected', 'cancelled'
  ))
);

CREATE UNIQUE INDEX IF NOT EXISTS tayseer_one_open_request
  ON tayseer_requests(member_id) WHERE status NOT IN ('completed', 'rejected', 'cancelled');

CREATE TABLE IF NOT EXISTS tayseer_drafts (
  member_id uuid PRIMARY KEY REFERENCES members(id),
  fields jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tayseer_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES tayseer_requests(id),
  kind text NOT NULL,
  content_type text NOT NULL,
  contents bytea NOT NULL CHECK (octet_length(contents) BETWEEN 1 AND 5242880),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, kind)
);

CREATE TABLE IF NOT EXISTS tayseer_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES tayseer_requests(id),
  actor_id text NOT NULL,
  actor_name text NOT NULL,
  from_status text,
  to_status text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tayseer_staff (
  user_id text PRIMARY KEY,
  role text NOT NULL CHECK (role IN (
    'intake', 'committee', 'executive', 'institution', 'collections', 'auditor', 'system'
  ))
);

CREATE TABLE IF NOT EXISTS tayseer_sales (
  request_id uuid PRIMARY KEY REFERENCES tayseer_requests(id),
  supplier text NOT NULL,
  supplier_url text,
  purchase_date date NOT NULL,
  actual_purchase_amount integer NOT NULL CHECK (actual_purchase_amount > 0),
  contract_number text,
  contract_date date,
  accepted_at timestamptz,
  note_reference text,
  delivery_date date,
  delivery_notes text,
  first_overdue_at date
);

CREATE TABLE IF NOT EXISTS tayseer_installments (
  request_id uuid NOT NULL REFERENCES tayseer_sales(request_id),
  number integer NOT NULL CHECK (number > 0),
  amount integer NOT NULL CHECK (amount > 0),
  due_date date NOT NULL,
  PRIMARY KEY (request_id, number),
  UNIQUE (request_id, due_date)
);

CREATE TABLE IF NOT EXISTS tayseer_collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  installment_number integer NOT NULL,
  amount integer NOT NULL CHECK (amount <> 0),
  kind text NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment', 'settlement')),
  fee_amount integer NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  CHECK ((kind = 'payment' AND fee_amount <= amount) OR (kind = 'settlement' AND fee_amount = 0)),
  payment_date date NOT NULL,
  reference text NOT NULL,
  proof_kind text NOT NULL,
  CONSTRAINT tayseer_collection_installment FOREIGN KEY (request_id, installment_number)
    REFERENCES tayseer_installments(request_id, number),
  CONSTRAINT tayseer_collection_proof FOREIGN KEY (request_id, proof_kind)
    REFERENCES tayseer_documents(request_id, kind),
  UNIQUE (request_id, reference)
);

CREATE TABLE IF NOT EXISTS tayseer_support_movements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('received', 'returned', 'adjustment')),
  tranche integer UNIQUE,
  amount integer NOT NULL CHECK (amount <> 0),
  effective_date date NOT NULL,
  reference text NOT NULL UNIQUE,
  notes text,
  actor_id text NOT NULL,
  actor_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'received') = (tranche IS NOT NULL)),
  CHECK (kind = 'adjustment' OR amount > 0)
);

CREATE TABLE IF NOT EXISTS tayseer_claim_actions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES tayseer_requests(id),
  action text NOT NULL CHECK (action IN ('follow_up', 'note_filed', 'authority_evidence')),
  action_date date NOT NULL,
  notes text NOT NULL,
  proof_kind text,
  actor_id text NOT NULL,
  actor_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (request_id, proof_kind) REFERENCES tayseer_documents(request_id, kind),
  CHECK (action <> 'authority_evidence' OR proof_kind IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS tayseer_configuration (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  policy jsonb NOT NULL,
  partnership_terms jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tayseer_configuration_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id text NOT NULL,
  actor_name text NOT NULL,
  action text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION protect_tayseer_history() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Tayseer history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS tayseer_events_append_only ON tayseer_events;
CREATE TRIGGER tayseer_events_append_only BEFORE UPDATE OR DELETE ON tayseer_events
FOR EACH ROW EXECUTE FUNCTION protect_tayseer_history();

DROP TRIGGER IF EXISTS tayseer_configuration_events_append_only ON tayseer_configuration_events;
CREATE TRIGGER tayseer_configuration_events_append_only BEFORE UPDATE OR DELETE ON tayseer_configuration_events
FOR EACH ROW EXECUTE FUNCTION protect_tayseer_history();

DROP TRIGGER IF EXISTS tayseer_collections_append_only ON tayseer_collections;
CREATE TRIGGER tayseer_collections_append_only BEFORE UPDATE OR DELETE ON tayseer_collections
FOR EACH ROW EXECUTE FUNCTION protect_tayseer_history();

DROP TRIGGER IF EXISTS tayseer_support_append_only ON tayseer_support_movements;
CREATE TRIGGER tayseer_support_append_only BEFORE UPDATE OR DELETE ON tayseer_support_movements
FOR EACH ROW EXECUTE FUNCTION protect_tayseer_history();

COMMIT;
