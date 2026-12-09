BEGIN;
ALTER TABLE members ADD COLUMN IF NOT EXISTS subscription_started_on date;
CREATE TABLE IF NOT EXISTS family_tree_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid UNIQUE REFERENCES members(id),
  full_name text NOT NULL,
  given_name text NOT NULL,
  gender text,
  date_of_birth date,
  family_branch_id uuid REFERENCES family_branches(id),
  parent_member_id uuid,
  spouse_id uuid,
  generation_level integer NOT NULL DEFAULT 0,
  lineage_key text UNIQUE,
  source_request_id uuid REFERENCES family_tree_addition_requests(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (member_id IS NULL OR member_id=id),
  CHECK (parent_member_id IS DISTINCT FROM id AND spouse_id IS DISTINCT FROM id)
);
CREATE INDEX IF NOT EXISTS family_tree_people_parent ON family_tree_people(parent_member_id);
CREATE INDEX IF NOT EXISTS family_tree_people_spouse ON family_tree_people(spouse_id);
ALTER TABLE family_tree_addition_requests ADD COLUMN IF NOT EXISTS date_of_birth date;
ALTER TABLE family_tree_addition_requests ADD COLUMN IF NOT EXISTS is_employed boolean;
ALTER TABLE family_tree_addition_requests ADD COLUMN IF NOT EXISTS added_on date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kuwait')::date;
ALTER TABLE family_tree_addition_requests ADD COLUMN IF NOT EXISTS approved_person_id uuid REFERENCES family_tree_people(id);
ALTER TABLE family_tree_addition_requests DROP CONSTRAINT IF EXISTS family_tree_addition_requests_relation_type_check;
ALTER TABLE family_tree_addition_requests ADD CONSTRAINT family_tree_addition_requests_relation_type_check CHECK (relation_type IN ('lineage','son','daughter','wife'));
DO $$ DECLARE constraint_name text; BEGIN
  FOR constraint_name IN SELECT conname FROM pg_constraint WHERE conrelid='family_tree_addition_requests'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%approved_member_id%'
  LOOP EXECUTE format('ALTER TABLE family_tree_addition_requests DROP CONSTRAINT %I', constraint_name); END LOOP;
END $$;
ALTER TABLE family_tree_addition_requests ADD CONSTRAINT family_tree_approved_target CHECK
  (status<>'approved' OR approved_person_id IS NOT NULL OR (approved_member_id IS NOT NULL AND anchor_member_id IS NOT NULL AND anchor_role IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS family_tree_one_lineage ON family_tree_addition_requests(requester_member_id) WHERE relation_type='lineage' AND status IN ('pending','approved');
-- Only tree readers use this view. Financial/member readers continue to use members.
CREATE OR REPLACE VIEW family_tree_directory AS
SELECT (jsonb_populate_record(NULL::members, to_jsonb(m) || CASE WHEN p.id IS NULL THEN '{}'::jsonb ELSE
  jsonb_build_object('full_name',p.full_name,'full_name_ar',p.given_name,'parent_member_id',COALESCE(p.parent_member_id,m.parent_member_id),'spouse_id',COALESCE(p.spouse_id,m.spouse_id),'generation_level',CASE WHEN p.parent_member_id IS NULL THEN m.generation_level ELSE p.generation_level END) END)).*
FROM members m LEFT JOIN family_tree_people p ON p.member_id=m.id
UNION ALL
SELECT (jsonb_populate_record(NULL::members, to_jsonb(p) || jsonb_build_object('full_name_ar',p.given_name,'is_active',true,'membership_status','active','status','active','membership_type','tree_only'))).*
FROM family_tree_people p WHERE p.member_id IS NULL;
UPDATE family_branches SET branch_name='عائلة سلامه',branch_name_ar='عائلة سلامه'
WHERE trim(branch_name) IN ('الاحيمر','الأحيمر') OR trim(branch_name_ar) IN ('الاحيمر','الأحيمر');
COMMIT;
