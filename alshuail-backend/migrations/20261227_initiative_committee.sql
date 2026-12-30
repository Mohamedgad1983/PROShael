-- Each initiative can be assigned to one fund committee. The committee chair
-- sees only the initiatives of his committee and records the transfers paid
-- outside the app; a financial reviewer then approves or deletes each entry.
-- NULL = not assigned (every initiative created before this migration).
-- Additive and repeat-safe.

ALTER TABLE public.initiatives
  ADD COLUMN IF NOT EXISTS committee TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.initiatives'::regclass
       AND conname = 'chk_initiatives_committee'
  ) THEN
    ALTER TABLE public.initiatives
      ADD CONSTRAINT chk_initiatives_committee
      CHECK (committee IS NULL OR committee IN ('marriage', 'service_suspension', 'diyas'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_initiatives_committee
  ON public.initiatives (committee)
  WHERE committee IS NOT NULL;

COMMENT ON COLUMN public.initiatives.committee IS
  'Fund committee the initiative is assigned to: marriage, service_suspension or diyas. NULL when unassigned.';
