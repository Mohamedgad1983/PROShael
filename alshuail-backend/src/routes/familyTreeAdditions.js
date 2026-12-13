import express from 'express';
import { authenticateToken, authorize } from '../middleware/auth.js';
import { submitFamilyAddition, listFamilyAdditions, reviewFamilyAddition, familyAdditionCandidates, getMyApprovedFamily } from '../services/familyTreeAdditionService.js';
import { log } from '../utils/logger.js';

const router = express.Router();
const admin = authorize(['super_admin','admin','family_tree_admin']);
const handler = work => async (req, res) => {
  try { await work(req, res); }
  catch (error) {
    if (!error.statusCode) { log.error('[family-additions] operation failed', { code: error.code || 'INTERNAL_ERROR' }); }
    res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : 'تعذر تنفيذ طلب الشجرة؛ حاول مرة أخرى' });
  }
};
router.use(authenticateToken);
router.post('/', handler(async (req, res) => {
  const data = await submitFamilyAddition(req.user.id, req.body);
  res.status(201).json({ success: true, message: 'تم إرسال الطلب؛ سيظهر الاسم بعد مراجعة الإدارة واعتماد الربط', data });
}));
router.get('/mine', handler(async (req, res) => res.json({ success: true, data: await listFamilyAdditions(req.user.id, { status: 'all' }) })));
router.get('/my-family', handler(async (req, res) => res.json({ success: true, data: await getMyApprovedFamily(req.user.id) })));
router.get('/admin/members', admin, handler(async (req, res) => res.json({ success: true, data: await familyAdditionCandidates(req.query.q) })));
router.get('/admin', admin, handler(async (req, res) => res.json({ success: true, data: await listFamilyAdditions(req.user.id, { admin: true, status: req.query.status || 'pending' }) })));
router.post('/admin/:id/review', admin, handler(async (req, res) => res.json({ success: true, data: await reviewFamilyAddition(req.params.id, req.user.id, req.body) })));
export default router;

// Older clients keep the endpoint but cannot bypass approval or mutate the tree.
export const submitLegacyChild = handler(async (req, res) => {
  const gender = req.body?.gender;
  if (!['male','female',undefined,null].includes(gender)) { return res.status(400).json({ success: false, message: 'الجنس غير صالح' }); }
  const data = await submitFamilyAddition(req.user.id, {
    name_parts: req.body?.name_parts || (typeof req.body?.full_name === 'string' ? [req.body.full_name] : []),
    relation_type: gender === 'female' ? 'daughter' : 'son',
    client_request_id: req.body?.client_request_id,
    date_of_birth: req.body?.date_of_birth,
    is_employed: req.body?.is_employed,
  });
  return res.status(202).json({ success: true, status: 'pending', message: 'تم إرسال طلب الإضافة لمراجعة الإدارة', data });
});
