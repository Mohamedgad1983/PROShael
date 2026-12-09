-- Canonical, hashed OTP challenge store (foundation only).
--
-- This creates ONE hashed, single-use, scope-deduplicated store intended to
-- become the canonical home for one-time passwords across every purpose (login,
-- password reset, document acceptance). It is only the foundation: this
-- migration adds NO route, NO delivery channel and NO feature flag, and it
-- neither wires nor retires the existing legacy OTP paths (the in-memory Map
-- behind /api/otp/* and the password_reset_tokens table). Wiring issuance to SMS
-- and controllers, and any legacy cutover, are later batches. This migration is
-- ADDITIVE, forward-only and repeat-safe: it only creates a new table plus its
-- indexes.
--
-- Security invariants enforced at the schema level:
--   * Only a bcrypt hash of the code is ever stored (otp_hash regex rejects any
--     plaintext OTP), so the code cannot be recovered from a database leak.
--   * purpose is allow-listed; login / password_reset carry NO document subject
--     binding, while document_acceptance REQUIRES the full subject binding
--     (instance id, participant role, template version, SHA-256 document hash).
--   * At most one ACTIVE (unconsumed, uninvalidated) challenge per logical
--     scope, via a partial UNIQUE index whose predicate is column-only and
--     deliberately free of NOW(). Expiry is a service/read-time concern.
--   * subject_id is a plain UUID, NOT a foreign key: the legal-document tables
--     do not exist in this batch and must not be invented here.
BEGIN;

CREATE TABLE IF NOT EXISTS public.otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Nullable member identity. NULL supports anti-enumeration "decoy" issuance
  -- for an unregistered phone: the response and timing stay uniform while no
  -- real member is bound. ON DELETE SET NULL keeps the ephemeral audit row and
  -- never blocks member deletion.
  member_id UUID REFERENCES public.members(id) ON DELETE SET NULL,

  -- Server-normalized E.164, e.g. +9665XXXXXXXX. Never a local/raw format.
  phone_e164 VARCHAR(20) NOT NULL,

  -- Allow-listed purpose. The client can never supply a free-form purpose.
  purpose VARCHAR(32) NOT NULL,

  -- Document-acceptance subject binding. All NULL for login / password_reset.
  subject_type VARCHAR(48),
  subject_id UUID,
  participant_role VARCHAR(48),
  template_version VARCHAR(48),
  document_hash CHAR(64),

  -- Deterministic dedup identity for the "one active challenge per scope" rule.
  -- Generated so it can never drift from its source columns, and NOT NULL so a
  -- login scope (whose subject columns are NULL) still collides with itself in
  -- the partial unique index (SQL NULLs would otherwise be treated distinct).
  scope_key TEXT GENERATED ALWAYS AS (
    phone_e164 || '|' || purpose || '|'
    || COALESCE(subject_type, '') || '|'
    || COALESCE(subject_id::text, '') || '|'
    || COALESCE(participant_role, '')
  ) STORED,

  -- bcrypt hash of the code ONLY. Plaintext is rejected by the regex below.
  otp_hash TEXT NOT NULL,

  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,

  consumed_at TIMESTAMPTZ,
  invalidated_at TIMESTAMPTZ,
  invalidated_reason VARCHAR(40),

  -- Delivery placeholders populated by the future SMS caller. Never a secret.
  provider_message_id VARCHAR(128),
  provider_status VARCHAR(30),

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT otp_challenges_purpose_check
    CHECK (purpose IN ('login', 'password_reset', 'document_acceptance')),

  -- E.164: leading '+', non-zero country digit, 7-15 total digits.
  CONSTRAINT otp_challenges_phone_e164_check
    CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),

  -- Reject anything that is not a bcrypt hash, which structurally forbids
  -- persisting the plaintext six-digit code.
  CONSTRAINT otp_challenges_otp_hash_check
    CHECK (otp_hash ~ '^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$'),

  -- SHA-256 hex when a document hash is present.
  CONSTRAINT otp_challenges_document_hash_check
    CHECK (document_hash IS NULL OR document_hash ~ '^[0-9a-f]{64}$'),

  -- The purpose/subject boundary. login & password_reset MUST NOT carry any
  -- subject binding; document_acceptance MUST carry the complete binding.
  CONSTRAINT otp_challenges_subject_binding_check
    CHECK (
      (
        purpose IN ('login', 'password_reset')
        AND subject_type IS NULL
        AND subject_id IS NULL
        AND participant_role IS NULL
        AND template_version IS NULL
        AND document_hash IS NULL
      )
      OR (
        purpose = 'document_acceptance'
        AND subject_type IS NOT NULL
        AND subject_id IS NOT NULL
        AND participant_role IS NOT NULL
        AND template_version IS NOT NULL
        AND document_hash IS NOT NULL
      )
    ),

  CONSTRAINT otp_challenges_attempts_check
    CHECK (attempts >= 0 AND attempts <= max_attempts),

  CONSTRAINT otp_challenges_max_attempts_check
    CHECK (max_attempts > 0),

  -- A challenge is terminal in exactly one way: consumed OR invalidated, never
  -- both.
  CONSTRAINT otp_challenges_terminal_state_check
    CHECK (consumed_at IS NULL OR invalidated_at IS NULL)
);

-- Core guarantee: at most one ACTIVE challenge per logical scope. The predicate
-- is column-only (no NOW()) so PostgreSQL can enforce it; expiry is handled by
-- the verification/read path, and issuing a replacement first invalidates the
-- prior active row inside the same transaction.
CREATE UNIQUE INDEX IF NOT EXISTS uq_otp_challenges_active_scope
  ON public.otp_challenges (scope_key)
  WHERE consumed_at IS NULL AND invalidated_at IS NULL;

-- Expiry sweeps only need to look at rows still active.
CREATE INDEX IF NOT EXISTS idx_otp_challenges_active_expiry
  ON public.otp_challenges (expires_at)
  WHERE consumed_at IS NULL AND invalidated_at IS NULL;

-- Multi-dimensional rate / abuse review by phone+purpose and by member.
CREATE INDEX IF NOT EXISTS idx_otp_challenges_phone_purpose_recent
  ON public.otp_challenges (phone_e164, purpose, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_otp_challenges_member_recent
  ON public.otp_challenges (member_id, created_at DESC)
  WHERE member_id IS NOT NULL;

-- Document-acceptance lookups by the bound instance.
CREATE INDEX IF NOT EXISTS idx_otp_challenges_subject
  ON public.otp_challenges (subject_type, subject_id)
  WHERE subject_id IS NOT NULL;

COMMENT ON TABLE public.otp_challenges IS
  'Canonical hashed single-use OTP challenge store; one active challenge per (phone, purpose, document subject) scope.';
COMMENT ON COLUMN public.otp_challenges.member_id IS
  'Bound member, or NULL for anti-enumeration decoy issuance to an unregistered phone.';
COMMENT ON COLUMN public.otp_challenges.otp_hash IS
  'bcrypt hash of the one-time code. Plaintext codes are structurally rejected and never stored.';
COMMENT ON COLUMN public.otp_challenges.scope_key IS
  'Generated dedup identity of phone|purpose|subject_type|subject_id|participant_role for the active-scope unique index.';
COMMENT ON COLUMN public.otp_challenges.subject_id IS
  'Legal-document instance id for document_acceptance. Deliberately not a FK: the legal-document tables are out of scope for this batch.';

COMMIT;
