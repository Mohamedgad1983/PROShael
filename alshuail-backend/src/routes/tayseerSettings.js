import express from 'express';
import { pool } from '../services/database.js';
import { loadTayseerPolicy } from '../services/tayseerIntake.js';

const router = express.Router();
const moneyFields = ['supportTotal', 'maximumPurchase', 'requiredSubscriptions', 'lowerFeeThreshold', 'lowerFee', 'upperFee'];
const boundedFields = { supportTranches: 100, maximumMonths: 60, defaultAfterMonths: 12 };
const roles = ['intake', 'committee', 'executive', 'institution', 'collections', 'auditor'];

router.get('/', handle(async (_req, res) => {
  const { rows: staff } = await pool.query('SELECT user_id, role FROM tayseer_staff ORDER BY role, user_id');
  res.json({ policy: await loadTayseerPolicy(pool), staff });
}));

router.put('/policy', handle(async (req, res) => {
  const policy = Object.fromEntries([...moneyFields, ...Object.keys(boundedFields)].map(key => [key, req.body[key]]));
  if (moneyFields.some(key => !Number.isSafeInteger(policy[key]) || policy[key] < 0 || policy[key] > 100_000_000) ||
      Object.entries(boundedFields).some(([key, max]) => !Number.isInteger(policy[key]) || policy[key] < 1 || policy[key] > max) ||
      policy.maximumPurchase < 100 || policy.lowerFeeThreshold > policy.maximumPurchase ||
      policy.lowerFee > policy.upperFee) {
    return res.status(400).json({ error: 'راجع الحدود والرسوم ومدد السداد والتعثر.' });
  }
  await recordChange(req.user, 'policy_updated', policy, client => client.query(
    `INSERT INTO tayseer_configuration (id, policy) VALUES (true, $1)
      ON CONFLICT (id) DO UPDATE SET policy = EXCLUDED.policy, updated_at = now()`,
    [JSON.stringify(policy)]
  ));
  return res.json(policy);
}));

router.put('/staff', handle(async (req, res) => {
  const { userId, role } = req.body;
  if (typeof userId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(userId) ||
      ![...roles, 'revoke'].includes(role) || userId === req.user.id) {
    return res.status(400).json({ error: 'تحقق من معرف المستخدم والصلاحية.' });
  }
  const { rows: [account] } = await pool.query('SELECT id FROM users WHERE id = $1', [userId]);
  if (!account && role !== 'revoke') {
    return res.status(404).json({ error: 'حساب المستخدم غير موجود.' });
  }
  await recordChange(req.user, 'staff_changed', { userId, role }, client =>
    role === 'revoke'
      ? client.query('DELETE FROM tayseer_staff WHERE user_id = $1', [userId])
      : client.query(
        'INSERT INTO tayseer_staff (user_id, role) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role',
        [userId, role]
      )
  );
  return res.json({ userId, role });
}));

async function recordChange(actor, action, payload, mutate) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await mutate(client);
    await client.query(
      `INSERT INTO tayseer_configuration_events (actor_id, actor_name, action, payload)
       VALUES ($1,$2,$3,$4)`,
      [actor.id, actor.full_name || actor.fullName || actor.name || actor.id, action, JSON.stringify(payload)]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function handle(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
}

export default router;
