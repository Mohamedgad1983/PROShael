-- Apply after historical membership numbers have been reconciled.
-- A transactional singleton counter serializes allocation, including explicit imports.
CREATE TABLE IF NOT EXISTS public.member_number_counter (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 last_number bigint NOT NULL CHECK (last_number >= 10000)
);
REVOKE ALL ON public.member_number_counter FROM PUBLIC;
INSERT INTO public.member_number_counter(singleton,last_number)
 SELECT true,GREATEST(10000,COALESCE(max(membership_number::bigint),10000)) FROM public.members
 ON CONFLICT(singleton) DO UPDATE SET last_number=GREATEST(member_number_counter.last_number,EXCLUDED.last_number);
CREATE UNIQUE INDEX IF NOT EXISTS members_membership_number_unique ON public.members(membership_number);
ALTER TABLE public.members ADD CONSTRAINT members_membership_number_format
 CHECK (membership_number IS NOT NULL AND membership_number ~ '^[1-9][0-9]{4,8}$');
CREATE OR REPLACE FUNCTION public.generate_membership_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE allocated bigint;
BEGIN
 IF TG_OP='INSERT' AND (NEW.membership_type='dependent'
   OR NEW.email LIKE '%@child.alshuail.local' OR NEW.email LIKE '%@ancestor.alshuail.local') THEN
  RAISE EXCEPTION 'Tree-only people must be added through the approved family tree workflow' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' AND NEW.membership_number IS NOT DISTINCT FROM OLD.membership_number THEN RETURN NEW; END IF;
 IF NEW.membership_number IS NULL OR NEW.membership_number !~ '^[1-9][0-9]{4,8}$' THEN
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Invalid membership number' USING ERRCODE='23514'; END IF;
  UPDATE public.member_number_counter SET last_number=last_number+1 WHERE singleton RETURNING last_number INTO allocated;
  IF allocated IS NULL THEN RAISE EXCEPTION 'Membership counter missing'; END IF;
  NEW.membership_number=allocated::text;
 ELSE
  UPDATE public.member_number_counter SET last_number=GREATEST(last_number,NEW.membership_number::bigint) WHERE singleton;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS generate_membership_number_trigger ON public.members;
CREATE TRIGGER generate_membership_number_trigger BEFORE INSERT OR UPDATE OF membership_number ON public.members
 FOR EACH ROW EXECUTE FUNCTION public.generate_membership_number();
