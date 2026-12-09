-- Short, stable public links for approved initiative landing pages.
-- The public page exposes initiative summary data only; contributions remain
-- authenticated and are completed inside the native application.

BEGIN;

ALTER TABLE public.initiatives
  ADD COLUMN IF NOT EXISTS public_share_slug VARCHAR(32);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'initiatives_public_share_slug_format_check'
       AND conrelid = 'public.initiatives'::regclass
  ) THEN
    ALTER TABLE public.initiatives
      ADD CONSTRAINT initiatives_public_share_slug_format_check
      CHECK (
        public_share_slug IS NULL
        OR public_share_slug ~ '^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$'
      );
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS initiatives_public_share_slug_unique
  ON public.initiatives (LOWER(public_share_slug))
  WHERE public_share_slug IS NOT NULL;

UPDATE public.initiatives
   SET public_share_slug = 'frjt',
       updated_at = NOW()
 WHERE id = 'c8add63b-87bd-413a-b82a-d3d88256e5a4'
   AND (public_share_slug IS NULL OR public_share_slug = 'frjt');

COMMIT;
