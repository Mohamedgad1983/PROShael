-- Initiative request workflow: a permanent serial number for every initiative
-- and the approval chain of a marriage-committee initiative
--   committee chair -> executive director -> financial manager -> board chair.
-- Additive and repeat-safe.

-- 1. Serial number (e.g. 2026-0001), assigned once at creation ---------------

ALTER TABLE public.initiatives
  ADD COLUMN IF NOT EXISTS serial_number   VARCHAR(15),
  ADD COLUMN IF NOT EXISTS serial_year     INTEGER,
  ADD COLUMN IF NOT EXISTS serial_in_year  INTEGER,
  ADD COLUMN IF NOT EXISTS request_stage   TEXT,
  ADD COLUMN IF NOT EXISTS request_stage_at TIMESTAMPTZ;

-- Existing initiatives are numbered in creation order within their year.
WITH numbered AS (
  SELECT i.id,
         EXTRACT(YEAR FROM COALESCE(i.created_at, NOW()))::int AS y,
         ROW_NUMBER() OVER (
           PARTITION BY EXTRACT(YEAR FROM COALESCE(i.created_at, NOW()))::int
           ORDER BY i.created_at NULLS LAST, i.id
         ) AS n
    FROM public.initiatives i
   WHERE i.serial_number IS NULL
), base AS (
  SELECT serial_year AS y, MAX(serial_in_year) AS max_n
    FROM public.initiatives
   WHERE serial_number IS NOT NULL
   GROUP BY serial_year
)
UPDATE public.initiatives i
   SET serial_year = numbered.y,
       serial_in_year = numbered.n + COALESCE(base.max_n, 0),
       serial_number = numbered.y || '-' || LPAD((numbered.n + COALESCE(base.max_n, 0))::text, 4, '0')
  FROM numbered
  LEFT JOIN base ON base.y = numbered.y
 WHERE i.id = numbered.id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_initiatives_serial_number
  ON public.initiatives (serial_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_initiatives_serial_year_seq
  ON public.initiatives (serial_year, serial_in_year);

-- Every insert path gets a serial; an assigned serial never changes.
CREATE OR REPLACE FUNCTION public.assign_initiative_serial()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  y INTEGER;
  n INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.serial_number IS NOT NULL AND (
         NEW.serial_number IS DISTINCT FROM OLD.serial_number
      OR NEW.serial_year IS DISTINCT FROM OLD.serial_year
      OR NEW.serial_in_year IS DISTINCT FROM OLD.serial_in_year) THEN
      RAISE EXCEPTION 'Initiative serial number is permanent'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  y := EXTRACT(YEAR FROM COALESCE(NEW.created_at, NOW()))::int;
  PERFORM pg_advisory_xact_lock(hashtextextended('initiatives:serial:' || y, 0));
  SELECT COALESCE(MAX(serial_in_year), 0) + 1 INTO n
    FROM public.initiatives
   WHERE serial_year = y;
  NEW.serial_year := y;
  NEW.serial_in_year := n;
  NEW.serial_number := y || '-' || LPAD(n::text, 4, '0');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_initiative_serial ON public.initiatives;
CREATE TRIGGER trg_assign_initiative_serial
  BEFORE INSERT OR UPDATE OF serial_number, serial_year, serial_in_year
  ON public.initiatives
  FOR EACH ROW EXECUTE FUNCTION public.assign_initiative_serial();

-- 2. Request stage -----------------------------------------------------------
-- NULL = the initiative has no approval request (no committee workflow).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.initiatives'::regclass
       AND conname = 'chk_initiatives_request_stage'
  ) THEN
    ALTER TABLE public.initiatives
      ADD CONSTRAINT chk_initiatives_request_stage
      CHECK (request_stage IS NULL OR request_stage IN
        ('committee', 'executive', 'finance', 'board', 'closed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_initiatives_request_stage
  ON public.initiatives (request_stage)
  WHERE request_stage IS NOT NULL;

-- 3. Movement log: one row per action, never edited or removed ----------------

CREATE TABLE IF NOT EXISTS public.initiative_request_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  initiative_id   UUID NOT NULL REFERENCES public.initiatives(id) ON DELETE RESTRICT,
  action          TEXT NOT NULL CHECK (action IN (
                    'assigned_to_committee',
                    'forwarded_to_executive',
                    'executive_approved', 'executive_rejected',
                    'finance_forwarded', 'finance_rejected',
                    'board_saved', 'board_returned')),
  from_stage      TEXT,
  to_stage        TEXT NOT NULL,
  actor_id        UUID NOT NULL,
  actor_role      TEXT NOT NULL,
  actor_name      TEXT,
  reason          TEXT,
  attachment_kind TEXT CHECK (attachment_kind IS NULL OR attachment_kind IN
                    ('disbursement_letter', 'payment_voucher', 'transfer_receipt')),
  attachment_path TEXT,
  attachment_name TEXT,
  attachment_type TEXT,
  attachment_size INTEGER,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- A rejection or return always states why.
  CONSTRAINT chk_initiative_request_event_reason CHECK (
    action NOT IN ('executive_rejected', 'finance_rejected', 'board_returned')
    OR LENGTH(BTRIM(COALESCE(reason, ''))) >= 5),
  -- An approval that moves money forward always carries its document.
  CONSTRAINT chk_initiative_request_event_attachment CHECK (
    action NOT IN ('executive_approved', 'finance_forwarded')
    OR (attachment_path IS NOT NULL AND attachment_kind IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_initiative_request_events_initiative
  ON public.initiative_request_events (initiative_id, created_at);

CREATE OR REPLACE FUNCTION public.protect_initiative_request_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Initiative request history is append-only'
    USING ERRCODE = '23514';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_initiative_request_event ON public.initiative_request_events;
CREATE TRIGGER trg_protect_initiative_request_event
  BEFORE UPDATE OR DELETE ON public.initiative_request_events
  FOR EACH ROW EXECUTE FUNCTION public.protect_initiative_request_event();

COMMENT ON COLUMN public.initiatives.serial_number IS
  'Permanent human-readable reference, YYYY-NNNN, assigned at creation.';
COMMENT ON COLUMN public.initiatives.request_stage IS
  'Who holds the approval request now: committee, executive, finance, board, or closed. NULL when the initiative has no request.';
