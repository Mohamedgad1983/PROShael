BEGIN;
CREATE TABLE IF NOT EXISTS legal_document_template_deployments (
  release_key text PRIMARY KEY,
  authorization_reference text NOT NULL,
  actor_id uuid NOT NULL,
  template_hashes jsonb NOT NULL,
  deployed_at timestamptz NOT NULL DEFAULT NOW()
);
COMMIT;
