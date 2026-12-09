-- Privacy-preserving persistent throttling events for canonical SMS OTP.
-- Raw phone numbers, IP addresses and installation identifiers are NEVER stored;
-- callers HMAC each scope before inserting it here.

BEGIN;

CREATE TABLE IF NOT EXISTS public.otp_rate_limit_events (
  id BIGSERIAL PRIMARY KEY,
  scope_hash CHAR(64) NOT NULL,
  scope_kind VARCHAR(20) NOT NULL,
  purpose VARCHAR(32) NOT NULL,
  event_type VARCHAR(30) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT otp_rate_limit_scope_hash_check CHECK (scope_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT otp_rate_limit_scope_kind_check CHECK (
    scope_kind IN ('phone', 'ip', 'member', 'installation')
  ),
  CONSTRAINT otp_rate_limit_purpose_check CHECK (
    purpose IN ('login', 'password_reset', 'document_acceptance')
  ),
  CONSTRAINT otp_rate_limit_event_type_check CHECK (
    event_type IN ('request', 'verify_failed', 'delivery_failed')
  )
);

CREATE INDEX IF NOT EXISTS idx_otp_rate_limit_scope_recent
  ON public.otp_rate_limit_events(scope_hash, purpose, event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_otp_rate_limit_cleanup
  ON public.otp_rate_limit_events(created_at);

CREATE OR REPLACE FUNCTION public.prevent_otp_rate_limit_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'OTP rate-limit events are append-only'
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_otp_rate_limit_event_mutation
  ON public.otp_rate_limit_events;
CREATE TRIGGER trg_prevent_otp_rate_limit_event_mutation
  BEFORE UPDATE OR DELETE ON public.otp_rate_limit_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_otp_rate_limit_event_mutation();

COMMIT;
