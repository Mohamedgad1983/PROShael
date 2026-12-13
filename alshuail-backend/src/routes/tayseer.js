import express from 'express';
import multer from 'multer';
import { authenticateToken } from '../middleware/auth.js';
import { pool } from '../config/database.js';
import { log } from '../utils/logger.js';
import {
  saveTayseerDraft, submitTayseerRequest, tayseerDeclarations, tayseerIntakeEnabled, tayseerMemberContext, tayseerNotice,
} from '../services/tayseerIntake.js';

import {
  cancelTayseerRequest, isOwnTayseerRequest, loadTayseerInstallments, supplementTayseerRequest, updateTayseerSale,
} from '../services/tayseerSale.js';
import { notifyStaff } from '../services/staffAlertService.js';
import { notifyTayseerMember } from '../services/tayseerNotifications.js';

const router = express.Router();
router.param('id', (_req, res, next, id) => {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    return res.status(404).json({ error: 'الطلب غير موجود.' });
  }
  return next();
});
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 3, fields: 10, fieldSize: 8192 },
});

// Any signed-in family member may use Tayseer, whatever their role (a fund
// admin is also a member). The account must be a member record; staff-only
// accounts (users table, Brouj) get 403. Activity checks stay in the intake.
router.use(authenticateToken, requireMemberAccount);
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.get('/availability', (_req, res) => res.json({ enabled: tayseerIntakeEnabled() }));
router.use((_req, res, next) => {
  if (!tayseerIntakeEnabled()) {
    return res.status(503).json({ error: 'برنامج تيسير غير متاح حالياً.' });
  }
  return next();
});

router.get('/intake', endpoint(async (req, res) => {
  const context = await tayseerMemberContext(pool, req.user.id);
  const { member, hasOpenRequest, paidSubscriptions, warning } = context;
  const { maximumPurchase, lowerFeeThreshold, lowerFee, upperFee, maximumMonths, requiredSubscriptions } =
    context.policy;

  const { rows: [draft] } = await pool.query('SELECT fields FROM tayseer_drafts WHERE member_id = $1', [req.user.id]);
  res.json({
    draft: draft?.fields || null,
    member: { membershipNumber: member.membership_number, phone: member.phone },
    policy: { maximumPurchase, lowerFeeThreshold, lowerFee, upperFee, maximumMonths, requiredSubscriptions },
    declarations: tayseerDeclarations,
    notice: tayseerNotice,
    hasOpenRequest,
    paidSubscriptions,
    warning,
  });
}));

router.put('/draft', endpoint(async (req, res) => {
  res.json(await saveTayseerDraft(pool, req.user.id, req.body || {}));
}));

router.get('/requests', endpoint(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, request_number, status, goods_type, purchase_amount, service_fee, submitted_at
       FROM tayseer_requests WHERE member_id = $1 ORDER BY request_number DESC LIMIT 100`,
    [req.user.id]
  );
  res.json(rows);
}));

router.get('/requests/:id', endpoint(async (req, res) => {
  const { rows: [request] } = await pool.query(
    `SELECT r.id, r.status, r.request_number, r.purchase_amount, r.service_fee,
            s.contract_number, s.contract_date::text, s.accepted_at,
            (SELECT e.reason FROM tayseer_events e WHERE e.request_id = r.id AND e.to_status = r.status AND r.status IN ('needs_information', 'rejected')
             ORDER BY e.id DESC LIMIT 1) AS status_reason
       FROM tayseer_requests r LEFT JOIN tayseer_sales s ON s.request_id = r.id
      WHERE r.id = $1 AND r.member_id = $2`, [req.params.id, req.user.id]
  );
  if (!request) return res.status(404).json({ error: 'الطلب غير موجود.' });
  const installments = await loadTayseerInstallments(pool, request.id);
  return res.json({ request, installments });
}));

router.get('/requests/:id/contract', endpoint(async (req, res) => {
  const { rows: [file] } = await pool.query(
    `SELECT d.content_type, d.contents FROM tayseer_documents d
      JOIN tayseer_requests r ON r.id = d.request_id
     WHERE r.id = $1 AND r.member_id = $2 AND d.kind = 'sale_contract'`, [req.params.id, req.user.id]
  );
  if (!file) return res.status(404).json({ error: 'العقد غير موجود.' });
  return res.set({
    'Cache-Control': 'private, no-store',
    'Content-Disposition': 'attachment',
    'Content-Type': file.content_type,
    'X-Content-Type-Options': 'nosniff',
  }).send(file.contents);
}));

router.post('/requests/:id/cancel', endpoint(async (req, res) => {
  const result = await cancelTayseerRequest({ requestId: req.params.id, actor: req.user });
  notifyMemberAfterCommit(req.params.id, 'cancelled');
  res.json(result);
}));

router.post('/requests/:id/supplement', upload.single('proof'), endpoint(async (req, res) => {
  const result = await supplementTayseerRequest({
    requestId: req.params.id, actor: req.user, body: req.body || {}, file: req.file,
  });
  alertTayseerReviewers(req.params.id, {
    stage: `supplement:${Date.now()}`, staffRoles: ['intake'],
    title: 'استكمال بيانات طلب تيسير',
    body: (number) => `أرفق العضو البيانات المطلوبة لطلب تيسير رقم ${number} وعاد الطلب لقائمة المراجعة.`,
  });
  res.json(result);
}));

router.post('/requests/:id/accept-contract', endpoint(async (req, res) => {
  const result = await updateTayseerSale({
    requestId: req.params.id, action: 'accept_contract', actor: req.user, body: req.body || {},
  });
  alertTayseerReviewers(req.params.id, {
    stage: 'contract_accepted', staffRoles: ['institution'],
    title: 'قبول عقد بيع في برنامج تيسير',
    body: (number) => `وافق العضو على عقد البيع لطلب تيسير رقم ${number}، والطلب بانتظار تسجيل السند لأمر.`,
  });
  res.json(result);
}));

router.post('/requests', upload.fields([
  { name: 'simah_report', maxCount: 1 },
  { name: 'bank_statement', maxCount: 1 },
  { name: 'salary_certificate', maxCount: 1 },
]), endpoint(async (req, res) => {
  const created = await submitTayseerRequest(req.user.id, req.body, req.files || {});
  if (created?.id) {
    notifyMemberAfterCommit(created.id, 'received');
    alertTayseerReviewers(created.id, {
      stage: 'submitted', staffRoles: ['intake'],
      title: 'طلب تيسير جديد بانتظار المراجعة',
      body: (number) => `وصل طلب تيسير جديد رقم ${number} ويحتاج إلى مراجعة الاستقبال.`,
    });
  }
  res.status(201).json(created);
}));

router.use((error, _req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ error: 'تحقق من عدد المرفقات وحجم كل ملف (٥ ميغابايت كحد أقصى).' });
  }
  return next(error);
});

async function requireMemberAccount(req, res, next) {
  const id = req.user?.id;
  try {
    const { rows: [member] } = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(id || ''))
      ? await pool.query('SELECT id, full_name FROM members WHERE id = $1 AND deleted_at IS NULL', [id])
      : { rows: [] };
    if (!member) return res.status(403).json({ error: 'برنامج تيسير متاح لأعضاء الصندوق فقط.' });
    // Admin-role tokens carry no name; events record the actor's name.
    req.user.full_name ??= member.full_name;
    return next();
  } catch (error) {
    log.error('Tayseer member check failed', { code: error.code });
    return res.status(500).json({ error: 'تعذر تنفيذ العملية. حاول مرة أخرى.' });
  }
}

/** Member inbox notice (WhatsApp copy via the queue) after the action committed. Fire-and-forget. */
function notifyMemberAfterCommit(requestId, notice) {
  (async () => {
    const { rows: [request] } = await pool.query(
      'SELECT id, member_id, request_number FROM tayseer_requests WHERE id = $1', [requestId]
    );
    if (request) { await notifyTayseerMember(pool, request, notice); }
  })().catch((error) => log.warn('Tayseer member notice failed', { code: error.code }));
}

/**
 * WhatsApp alert to the Tayseer staff who act next (plus 'system' and super
 * admins), sent after the member action has committed. The applicant is never
 * alerted about their own request. Fire-and-forget: never changes the response.
 */
function alertTayseerReviewers(requestId, { stage, staffRoles, title, body }) {
  (async () => {
    const { rows: [request] } = await pool.query(
      'SELECT id, member_id, request_number FROM tayseer_requests WHERE id = $1', [requestId]
    );
    if (!request) { return; }
    await notifyStaff({
      roles: ['super_admin'],
      tayseerStaffRoles: [...staffRoles, 'system'],
      title,
      body: body(request.request_number || ''),
      eventType: 'tayseer_review',
      relatedId: request.id,
      relatedType: 'tayseer',
      idempotencyKey: `tayseer:${request.id}:${stage}`,
      excludeMemberIds: [request.member_id],
      isExcluded: ({ userId, memberId }) => isOwnTayseerRequest(pool, request.member_id, { id: userId || memberId }),
    });
  })().catch((error) => log.warn('Tayseer staff alert failed', { code: error.code }));
}

function endpoint(handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      log.error('Tayseer intake failed', { code: error.code });
      return res.status(500).json({ error: 'تعذر تنفيذ العملية. حاول مرة أخرى.' });
    }
  };
}

export default router;
