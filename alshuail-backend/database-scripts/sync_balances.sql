-- ============================================
-- Sync members.current_balance from payments_yearly
-- Run this on VPS: psql -U alshuail_user -d alshuail_fund -f sync_balances.sql
-- Date: 2026-04-08
-- ============================================

-- Step 1: Show current state (before)
SELECT 'BEFORE SYNC' as step;
SELECT COUNT(*) as total_members,
       COUNT(CASE WHEN current_balance > 0 THEN 1 END) as has_balance,
       COUNT(CASE WHEN current_balance IS NULL OR current_balance = 0 THEN 1 END) as zero_balance
FROM members;

-- Step 2: Sync members.current_balance and total_paid from payments_yearly
UPDATE members m
SET 
  current_balance = sub.total_paid,
  total_paid = sub.total_paid
FROM (
  SELECT member_id, COALESCE(SUM(amount), 0) as total_paid
  FROM payments_yearly
  WHERE amount > 0
  GROUP BY member_id
) sub
WHERE m.id = sub.member_id
AND (
  m.current_balance IS NULL 
  OR m.current_balance = 0 
  OR m.current_balance != sub.total_paid
);

-- Step 3: Show results (after)
SELECT 'AFTER SYNC' as step;
SELECT COUNT(*) as total_members,
       COUNT(CASE WHEN current_balance > 0 THEN 1 END) as has_balance,
       COUNT(CASE WHEN current_balance IS NULL OR current_balance = 0 THEN 1 END) as zero_balance,
       SUM(current_balance) as total_fund_balance
FROM members;

-- Step 4: Show sample of synced members
SELECT membership_number, full_name, current_balance, total_paid
FROM members
WHERE current_balance > 0
ORDER BY membership_number
LIMIT 10;

-- Step 5: Verify against payments_yearly
SELECT 'VERIFICATION' as step;
SELECT 
  COUNT(CASE WHEN m.current_balance = py.total_paid THEN 1 END) as matching,
  COUNT(CASE WHEN m.current_balance != py.total_paid THEN 1 END) as mismatched
FROM members m
JOIN (
  SELECT member_id, SUM(amount) as total_paid
  FROM payments_yearly WHERE amount > 0
  GROUP BY member_id
) py ON m.id = py.member_id;
