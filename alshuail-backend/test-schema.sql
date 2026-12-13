-- Disposable PostgreSQL schema for integration, security, and E2E tests only.
-- scripts/setup-test-database.mjs refuses non-loopback or non-test databases.
BEGIN;

DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE family_branches (
  id INTEGER PRIMARY KEY,
  name_ar TEXT NOT NULL,
  name_en TEXT
);

CREATE TABLE members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_number TEXT UNIQUE,
  full_name TEXT,
  full_name_ar TEXT,
  full_name_en TEXT,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  national_id TEXT,
  password_hash TEXT,
  temp_password TEXT,
  has_password BOOLEAN NOT NULL DEFAULT FALSE,
  password_changed_at TIMESTAMPTZ,
  role TEXT NOT NULL DEFAULT 'member',
  permissions JSONB DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  membership_status TEXT NOT NULL DEFAULT 'active',
  membership_type TEXT DEFAULT 'regular',
  suspended_at TIMESTAMPTZ,
  reactivated_at TIMESTAMPTZ,
  suspension_reason TEXT,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  has_face_id BOOLEAN NOT NULL DEFAULT FALSE,
  face_id_token TEXT,
  current_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  minimum_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  requires_password_change BOOLEAN NOT NULL DEFAULT FALSE,
  is_first_login BOOLEAN NOT NULL DEFAULT FALSE,
  family_id UUID,
  family_branch_id INTEGER REFERENCES family_branches(id),
  branch_id INTEGER,
  parent_member_id UUID,
  spouse_id UUID,
  generation_level INTEGER DEFAULT 0,
  gender TEXT,
  marital_status TEXT,
  nationality TEXT,
  birth_date DATE,
  joined_date DATE DEFAULT CURRENT_DATE,
  address TEXT,
  city TEXT,
  occupation TEXT,
  profile_image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT,
  role TEXT NOT NULL,
  permissions JSONB DEFAULT '{}'::jsonb,
  full_name_ar TEXT,
  full_name_en TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_name VARCHAR(50) UNIQUE NOT NULL,
  role_name_ar VARCHAR(100) NOT NULL,
  description TEXT,
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  priority INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE user_role_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  role_id UUID NOT NULL REFERENCES user_roles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  assigned_by UUID,
  expires_at TIMESTAMPTZ,
  start_date_gregorian DATE,
  end_date_gregorian DATE,
  start_date_hijri VARCHAR(20),
  end_date_hijri VARCHAR(20),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID
);

CREATE TABLE subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID REFERENCES members(id),
  plan_name TEXT,
  plan_type TEXT DEFAULT 'monthly',
  amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  paid_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  duration_months INTEGER DEFAULT 1,
  year INTEGER,
  hijri_year INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  start_date DATE DEFAULT CURRENT_DATE,
  end_date DATE,
  next_payment_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID REFERENCES members(id),
  payer_id UUID REFERENCES members(id),
  beneficiary_id UUID REFERENCES members(id),
  subscription_id UUID REFERENCES subscriptions(id),
  diya_id UUID,
  initiative_id UUID,
  amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  category TEXT,
  payment_type TEXT,
  payment_method TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  reference_number TEXT UNIQUE,
  transaction_id TEXT,
  title TEXT,
  description TEXT,
  notes TEXT,
  payment_date TIMESTAMPTZ DEFAULT NOW(),
  hijri_year INTEGER,
  hijri_month INTEGER,
  processed_at TIMESTAMPTZ,
  receipt_document_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  category TEXT,
  expense_category TEXT,
  category_id UUID,
  title_ar TEXT,
  title_en TEXT,
  description_ar TEXT,
  currency TEXT DEFAULT 'SAR',
  paid_to TEXT,
  paid_by UUID,
  payment_method TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  expense_date DATE DEFAULT CURRENT_DATE,
  hijri_year INTEGER,
  hijri_month INTEGER,
  hijri_day INTEGER,
  hijri_date_string TEXT,
  hijri_month_name TEXT,
  receipt_url TEXT,
  created_by UUID,
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  description_en TEXT,
  approval_notes TEXT,
  updated_by UUID,
  rejection_reason TEXT,
  rejected_by UUID,
  rejected_at TIMESTAMP WITHOUT TIME ZONE,
  deleted_by UUID,
  deleted_at TIMESTAMP WITHOUT TIME ZONE,
  receipt_image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE expense_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar TEXT NOT NULL,
  name_en TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE diyas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  target_amount NUMERIC(14,2),
  collected_amount NUMERIC(14,2) DEFAULT 0,
  due_date DATE,
  category TEXT DEFAULT 'general',
  classification TEXT,
  status TEXT DEFAULT 'pending',
  member_id UUID REFERENCES members(id),
  payment_reference TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE initiatives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  category TEXT,
  target_amount NUMERIC(14,2),
  current_amount NUMERIC(14,2) DEFAULT 0,
  status TEXT DEFAULT 'active',
  start_date DATE,
  end_date DATE,
  organizer_id UUID REFERENCES members(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE initiative_donations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  initiative_id UUID REFERENCES initiatives(id),
  member_id UUID REFERENCES members(id),
  amount NUMERIC(14,2) NOT NULL,
  payment_method TEXT,
  status TEXT DEFAULT 'pending',
  receipt_path TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE occasions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  occasion_date DATE,
  start_date DATE,
  end_date DATE,
  location TEXT,
  type TEXT,
  status TEXT DEFAULT 'active',
  created_by UUID,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID REFERENCES members(id),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT DEFAULT 'general',
  priority TEXT DEFAULT 'normal',
  target_audience TEXT DEFAULT 'all',
  is_read BOOLEAN DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE documents_metadata (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID REFERENCES members(id),
  title TEXT,
  description TEXT,
  category TEXT,
  file_path TEXT NOT NULL,
  original_name TEXT,
  file_size BIGINT,
  file_type TEXT,
  status TEXT DEFAULT 'active',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  user_role TEXT,
  action_type TEXT,
  action TEXT,
  resource_type TEXT,
  resource_id TEXT,
  details JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT UNIQUE,
  value JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE system_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key TEXT UNIQUE,
  setting_value JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE profiles (
  id UUID PRIMARY KEY,
  member_id UUID REFERENCES members(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE user_details (
  id UUID PRIMARY KEY,
  avatar_url TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO family_branches (id, name_ar, name_en) VALUES
  (1, 'ذرية فالح شعيل', 'Faleh Shuail'),
  (2, 'ذرية مبارك شعيل', 'Mubarak Shuail');

INSERT INTO members (
  id, membership_number, full_name, full_name_ar, full_name_en,
  email, phone, role, current_balance, password_hash, has_password
) VALUES
  ('00000000-0000-4000-8000-000000000101', 'TEST-001', 'Test Member', 'عضو اختبار', 'Test Member',
   'member@test.local', '0501234567', 'member', 100, crypt('test123', gen_salt('bf', 10)), true),
  ('00000000-0000-4000-8000-000000000102', 'TEST-002', 'Second Member', 'عضو ثان', 'Second Member',
   'member2@test.local', '0507654321', 'member', 50, NULL, false);

INSERT INTO users (
  id, email, phone, role, full_name_ar, full_name_en
) VALUES (
  '00000000-0000-4000-8000-000000000201',
  'admin@test.local', '0500000001', 'super_admin', 'مدير اختبار', 'Test Admin'
);

INSERT INTO user_roles (id, role_name, role_name_ar, description, permissions, priority) VALUES
  ('00000000-0000-4000-8000-000000000501', 'super_admin', 'المدير الأعلى', 'Full test administration access', '{"all_access": true}', 100),
  ('00000000-0000-4000-8000-000000000502', 'financial_manager', 'المدير المالي', 'Financial test access', '{"financial": {"full_access": true}}', 80),
  ('00000000-0000-4000-8000-000000000503', 'family_tree_admin', 'مدير شجرة العائلة', 'Family-tree test access', '{"family_tree": {"full_access": true}}', 70),
  ('00000000-0000-4000-8000-000000000504', 'occasions_initiatives_diyas_admin', 'مدير المناسبات والمبادرات والديات', 'Operations test access', '{"occasions": {"full_access": true}}', 60),
  ('00000000-0000-4000-8000-000000000505', 'user_member', 'عضو عادي', 'Member test access', '{"personal_profile": {"view_own_data": true}}', 10);

INSERT INTO subscriptions (id, member_id, plan_name, amount, year, status)
VALUES (
  '00000000-0000-4000-8000-000000000301',
  '00000000-0000-4000-8000-000000000101',
  'Test Plan', 50, 2026, 'active'
);

INSERT INTO payments (
  id, member_id, payer_id, beneficiary_id, amount, payment_type,
  payment_method, status, reference_number
) VALUES (
  '00000000-0000-4000-8000-000000000401',
  '00000000-0000-4000-8000-000000000101',
  '00000000-0000-4000-8000-000000000101',
  '00000000-0000-4000-8000-000000000101',
  50, 'subscription', 'cash', 'completed', 'TEST-PAYMENT-001'
);

CREATE VIEW v_subscription_overview AS
SELECT s.*, s.next_payment_date AS next_payment_due, m.full_name, m.membership_number
FROM subscriptions s
JOIN members m ON m.id = s.member_id;

CREATE VIEW v_user_roles_with_periods AS
SELECT
  ura.id,
  ura.id AS assignment_id,
  ura.user_id,
  COALESCE(u.email, m.email) AS user_email,
  COALESCE(u.full_name_en, m.full_name, m.full_name_en) AS user_name,
  COALESCE(u.phone, m.phone) AS user_phone,
  ur.id AS role_id,
  ur.role_name,
  ur.role_name_ar,
  ur.priority,
  ur.permissions,
  ura.start_date_gregorian,
  ura.end_date_gregorian,
  ura.start_date_hijri,
  ura.end_date_hijri,
  ura.is_active,
  ura.notes,
  ura.assigned_at,
  ura.assigned_by,
  COALESCE(assigner_u.full_name_en, assigner_m.full_name, assigner_m.full_name_en) AS assigned_by_name,
  CASE
    WHEN NOT ura.is_active THEN 'inactive'
    WHEN ura.start_date_gregorian IS NOT NULL AND ura.start_date_gregorian > CURRENT_DATE THEN 'pending'
    WHEN ura.end_date_gregorian IS NOT NULL AND ura.end_date_gregorian < CURRENT_DATE THEN 'expired'
    ELSE 'active'
  END AS status
FROM user_role_assignments ura
JOIN user_roles ur ON ur.id = ura.role_id
LEFT JOIN users u ON u.id = ura.user_id
LEFT JOIN members m ON m.id = ura.user_id
LEFT JOIN users assigner_u ON assigner_u.id = ura.assigned_by
LEFT JOIN members assigner_m ON assigner_m.id = ura.assigned_by;

CREATE FUNCTION get_active_roles(p_user_id UUID, p_check_date DATE DEFAULT CURRENT_DATE)
RETURNS TABLE (
  role_id UUID,
  role_name VARCHAR(50),
  role_name_ar VARCHAR(100),
  permissions JSONB,
  priority INTEGER,
  start_date DATE,
  end_date DATE,
  assignment_id UUID
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    ur.id,
    ur.role_name,
    ur.role_name_ar,
    ur.permissions,
    ur.priority,
    ura.start_date_gregorian,
    ura.end_date_gregorian,
    ura.id
  FROM user_role_assignments ura
  JOIN user_roles ur ON ur.id = ura.role_id
  WHERE ura.user_id = p_user_id
    AND ura.is_active
    AND ur.is_active
    AND (ura.start_date_gregorian IS NULL OR ura.start_date_gregorian <= p_check_date)
    AND (ura.end_date_gregorian IS NULL OR ura.end_date_gregorian >= p_check_date)
  ORDER BY ur.priority DESC;
$$;

CREATE FUNCTION user_has_permission(
  p_user_id UUID,
  p_permission_path TEXT,
  p_check_date DATE DEFAULT CURRENT_DATE
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    bool_or(
      permissions @> jsonb_build_object(p_permission_path, true)
      OR permissions @> '{"all_access": true}'::jsonb
    ),
    false
  )
  FROM get_active_roles(p_user_id, p_check_date);
$$;

CREATE FUNCTION get_merged_permissions(p_user_id UUID, p_check_date DATE DEFAULT CURRENT_DATE)
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(jsonb_object_agg(permission.key, permission.value), '{}'::jsonb)
  FROM get_active_roles(p_user_id, p_check_date) active_role
  CROSS JOIN LATERAL jsonb_each(active_role.permissions) permission;
$$;

COMMIT;
