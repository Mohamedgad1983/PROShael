BEGIN;
CREATE TABLE IF NOT EXISTS family_tree_addition_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_member_id uuid NOT NULL REFERENCES members(id),
  client_request_id uuid NOT NULL,
  relation_type text NOT NULL CHECK (relation_type IN ('son','daughter','wife')),
  name_parts jsonb NOT NULL CHECK (jsonb_typeof(name_parts)='array' AND jsonb_array_length(name_parts) BETWEEN 1 AND 64),
  full_name text NOT NULL,
  normalized_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text,
  reviewed_name_parts jsonb,
  approved_member_id uuid REFERENCES members(id),
  anchor_member_id uuid REFERENCES members(id),
  anchor_role text CHECK (anchor_role IN ('father','mother','husband')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(requester_member_id,client_request_id),
  CHECK ((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status<>'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
  CHECK (status<>'approved' OR (approved_member_id IS NOT NULL AND anchor_member_id IS NOT NULL AND anchor_role IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS family_tree_addition_pending_name
  ON family_tree_addition_requests(requester_member_id,relation_type,normalized_name) WHERE status='pending';
CREATE INDEX IF NOT EXISTS family_tree_addition_review_queue ON family_tree_addition_requests(status,created_at);
CREATE TABLE IF NOT EXISTS family_tree_addition_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES family_tree_addition_requests(id),
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK(action IN ('submitted','approved','rejected')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Requests are deliberately separate from members and notification tables.
-- Submission cannot publish a name, create a lineage, or send a message.
COMMIT;
