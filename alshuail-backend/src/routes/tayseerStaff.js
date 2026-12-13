import express from 'express';
import multer from 'multer';
import settings from './tayseerSettings.js';
import { authenticateToken } from '../middleware/auth.js';
import { pool } from '../config/database.js';
import { log } from '../utils/logger.js';
import { tayseerIntakeEnabled } from '../services/tayseerIntake.js';
import { TAYSEER_STATUS_NOTICE, notifyTayseerMember } from '../services/tayseerNotifications.js';

import { addTayseerSupportMovement, getTayseerReport, getTayseerSupport } from '../services/tayseerReports.js';
import {
  isOwnTayseerRequest, loadTayseerInstallments, tayseerLinkedMemberIds, recordTayseerClaim, recordTayseerCollection, updateTayseerSale,
} from '../services/tayseerSale.js';

const router = express.Router();
const saleActions = ['start_purchase', 'record_purchase', 'prepare_contract', 'record_note', 'record_delivery', 'activate'];
const uploadProof = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 8, fieldSize: 8192 },
}).single('proof');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const transitions = {
  in_review: { role: 'intake', from: ['submitted'] },
  needs_information: { role: 'intake', from: ['in_review'], reasonRequired: true },
  recommended: { role: 'committee', from: ['in_review'] },
  approved: { role: 'executive', from: ['recommended'] },
  rejected: { role: 'executive', from: ['in_review', 'recommended'], reasonRequired: true },
};

router.use(authenticateToken);
router.use(async (req, res, next) => {
  if (!tayseerIntakeEnabled()) {
    return res.status(503).json({ error: 'برنامج تيسير غير متاح حالياً.' });
  }
  try {
    const { rows: [staff] } = await pool.query('SELECT role FROM tayseer_staff WHERE user_id = $1', [req.user.id]);
    if (staff?.role === 'system' || (!staff && req.user.role === 'super_admin')) {
      req.tayseerRole = 'system';
      return next();
    }
    if (!staff) {
      return res.status(403).json({ error: 'يتطلب الوصول صلاحية في برنامج تيسير.' });
    }
    req.tayseerRole = staff.role;
    return next();
  } catch (error) {
    return next(error);
  }
});

router.param('id', (_req, res, next, id) => {
  if (!uuid.test(id)) {
    return res.status(404).json({ error: 'الطلب غير موجود.' });
  }
  return next();
});

router.use('/settings', limitTo(['system']), settings);

router.get('/support', limitTo(['executive', 'auditor']), endpoint(async (_req, res) => {
  res.json(await getTayseerSupport());
}));

router.post('/support', limitTo(['executive']), endpoint(async (req, res) => {
  res.status(201).json(await addTayseerSupportMovement(req.user, req.body || {}));
}));

router.put('/support/partnership', limitTo(['executive']), endpoint(async (req, res) => {
  const reference = typeof req.body.reference === 'string' ? req.body.reference.trim() : '';
  const terms = typeof req.body.terms === 'string' ? req.body.terms.trim() : '';
  if (!reference || reference.length > 200 || !terms || terms.length > 6000 || req.body.approved !== true) {
    return res.status(400).json({ error: 'أدخل مرجع عقد الشراكة وشروط الاسترداد وأكد اعتمادها.' });
  }
  const payload = { reference, terms, approvedAt: new Date().toISOString() };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO tayseer_configuration (id, policy, partnership_terms) VALUES (true, '{}'::jsonb, $1)
        ON CONFLICT (id) DO UPDATE SET partnership_terms = EXCLUDED.partnership_terms, updated_at = now()`,
      [JSON.stringify(payload)]
    );
    await client.query(
      `INSERT INTO tayseer_configuration_events (actor_id, actor_name, action, payload)
       VALUES ($1,$2,'partnership_approved',$3)`,
      [req.user.id, req.user.full_name || req.user.fullName || req.user.name || req.user.id, JSON.stringify(payload)]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return res.json(payload);
}));

router.get('/reports', limitTo(['executive', 'auditor']), endpoint(async (req, res) => {
  res.json(await getTayseerReport(req.query));
}));

function limitTo(roles) {
  return (req, res, next) => {
    if (!roles.includes(req.tayseerRole)) {
      return res.status(403).json({ error: 'الإجراء غير متاح لصلاحيتك.' });
    }
    return next();
  };
}

const institutionStates = ['approved', 'purchasing', 'purchased', 'awaiting_contract', 'awaiting_note', 'ready',
  'delivered', 'repaying', 'late', 'defaulted', 'completed'];
const collectionStates = ['delivered', 'repaying', 'late', 'defaulted', 'completed'];

function visibleStatuses(role) {
  if (role === 'institution') return institutionStates;
  if (role === 'collections') return collectionStates;
  return null;
}

router.get('/requests', endpoint(async (req, res) => {
  if (req.tayseerRole === 'system') return res.json({ role: 'system', requests: [] });
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 200) : '';
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const own = await tayseerLinkedMemberIds(pool, req.user);
  const { rows } = await pool.query(
    `SELECT id, request_number, applicant_name, membership_number, status, goods_type,
            purchase_amount, service_fee, requires_exception, submitted_at
       FROM tayseer_requests
      WHERE ($1 = '' OR strpos(lower(applicant_name), lower($1)) > 0
         OR strpos(COALESCE(membership_number, ''), $1) > 0 OR request_number::text = $1)
        AND ($2 = '' OR status = $2)
        AND ($3::text[] IS NULL OR status = ANY($3))
        AND NOT (member_id::text = ANY($4::text[]))
      ORDER BY request_number DESC LIMIT 100`, [search, status, visibleStatuses(req.tayseerRole), own]
  );
  const { rows: [alerts] } = await pool.query(
    `SELECT count(*)::int AS defaulted FROM tayseer_requests
      WHERE status = 'defaulted' AND ($1::text[] IS NULL OR status = ANY($1))`, [visibleStatuses(req.tayseerRole)]
  );
  res.json({ role: req.tayseerRole, requests: rows, defaulted: alerts.defaulted });
}));

router.get('/requests/:id', limitTo(['intake', 'committee', 'executive', 'institution', 'collections', 'auditor']), endpoint(async (req, res) => {
  const { rows: [request] } = await pool.query(
    `SELECT id, request_number, applicant_name, membership_number, phone, national_id, employment,
            goods_type, goods_description, goods_url, member_notes, purchase_amount, service_fee,
            paid_subscriptions, requires_exception, declarations, submitted_at, status,
            (policy_snapshot->>'maximumMonths')::int AS maximum_months
       FROM tayseer_requests WHERE id = $1 AND ($2::text[] IS NULL OR status = ANY($2))
        AND NOT (member_id::text = ANY($3::text[]))`,
    [req.params.id, visibleStatuses(req.tayseerRole), await tayseerLinkedMemberIds(pool, req.user)]
  );
  if (!request) {
    return res.status(404).json({ error: 'الطلب غير موجود.' });
  }
  const [documents, events, installments, claims] = await Promise.all([
    pool.query('SELECT kind, created_at FROM tayseer_documents WHERE request_id = $1 ORDER BY kind', [request.id]),
    pool.query(
      `SELECT actor_name, from_status, to_status, reason, created_at
         FROM tayseer_events WHERE request_id = $1 ORDER BY id`, [request.id]
    ),
    loadTayseerInstallments(pool, request.id),
    pool.query(
      `SELECT action, action_date::text, notes, proof_kind, actor_name
         FROM tayseer_claim_actions WHERE request_id = $1 ORDER BY id`, [request.id]
    ),
  ]);
  return res.json({ request, documents: documents.rows, events: events.rows, installments, claims: claims.rows });
}));

router.get('/requests/:id/documents/:kind', limitTo(['intake', 'committee', 'executive', 'institution', 'collections', 'auditor']), endpoint(async (req, res) => {
  const { rows: [file] } = await pool.query(
    `SELECT d.content_type, d.contents FROM tayseer_documents d JOIN tayseer_requests r ON r.id = d.request_id
      WHERE d.request_id = $1 AND d.kind = $2 AND ($3::text[] IS NULL OR r.status = ANY($3))
        AND NOT (r.member_id::text = ANY($4::text[]))`,
    [req.params.id, req.params.kind, visibleStatuses(req.tayseerRole), await tayseerLinkedMemberIds(pool, req.user)]
  );
  if (!file) {
    return res.status(404).json({ error: 'المستند غير موجود.' });
  }
  return res.set({
    'Cache-Control': 'private, no-store',
    'Content-Disposition': 'attachment',
    'Content-Type': file.content_type,
    'X-Content-Type-Options': 'nosniff',
  }).send(file.contents);
}));

router.post('/requests/:id/status', endpoint(async (req, res) => {
  const to = req.body.status;
  const rule = Object.hasOwn(transitions, to) ? transitions[to] : null;
  if (!rule || rule.role !== req.tayseerRole) {
    return res.status(403).json({ error: 'الإجراء غير متاح لصلاحيتك.' });
  }
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length > 2000 || (rule.reasonRequired && !reason)) {
    return res.status(400).json({ error: 'أدخل سبب الإجراء (حتى ٢٠٠٠ حرف).' });
  }

  const result = await transitionRequest(req, to, rule, reason);
  return res.status(result.status).json(result.body);
}));

router.post('/requests/:id/sale/:action', (req, res, next) => {
  if (req.tayseerRole !== 'institution' || !saleActions.includes(req.params.action)) {
    return res.status(403).json({ error: 'الإجراء غير متاح لصلاحيتك.' });
  }
  return next();
}, uploadProof, endpoint(async (req, res) => {
  const result = await updateTayseerSale({
    requestId: req.params.id, action: req.params.action, actor: req.user, body: req.body || {}, file: req.file,
  });
  if (req.params.action === 'prepare_contract') {
    notifyMemberAfterCommit(req.params.id, 'contract_ready');
  }
  res.json(result);
}));

router.post('/requests/:id/collections', (req, res, next) => {
  if (req.tayseerRole !== 'collections') {
    return res.status(403).json({ error: 'الإجراء غير متاح لصلاحيتك.' });
  }
  return next();
}, uploadProof, endpoint(async (req, res) => {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const result = await recordTayseerCollection({
    requestId: req.params.id, actor: req.user, body: req.body || {}, file: req.file, today,
  });
  notifyMemberAfterCommit(req.params.id, 'installment_collected', `collection-${Date.now()}`);
  res.json(result);
}));

router.post('/requests/:id/settlements', limitTo(['executive']), uploadProof, endpoint(async (req, res) => {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  res.status(201).json(await recordTayseerCollection({
    requestId: req.params.id, actor: req.user, body: req.body || {}, file: req.file, today, settlement: true,
  }));
}));

router.post('/requests/:id/claims', limitTo(['collections']), uploadProof, endpoint(async (req, res) => {
  res.status(201).json(await recordTayseerClaim({
    requestId: req.params.id, actor: req.user, body: req.body || {}, file: req.file,
  }));
}));

async function transitionRequest(req, to, rule, reason) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const { rows: [request] } = await db.query(
      'SELECT status, requires_exception, member_id, request_number FROM tayseer_requests WHERE id = $1 FOR UPDATE', [req.params.id]
    );
    if (!request || !rule.from.includes(request.status) || await isOwnTayseerRequest(db, request.member_id, req.user)) {
      await db.query('ROLLBACK');
      return { status: 409, body: { error: 'الإجراء غير متاح لهذا الطلب.' } };
    }
    if (to === 'approved') {
      const { rows: [recommendation] } = await db.query(
        `SELECT actor_id FROM tayseer_events WHERE request_id = $1 AND to_status = 'recommended'
          ORDER BY id DESC LIMIT 1`, [req.params.id]
      );
      if (!recommendation || recommendation.actor_id === req.user.id) {
        await db.query('ROLLBACK');
        return { status: 403, body: { error: 'يجب فصل التوصية عن الاعتماد.' } };
      }
    }
    if (to === 'approved' && request.requires_exception && !reason) {
      await db.query('ROLLBACK');
      return { status: 400, body: { error: 'سجّل سبب اعتماد استثناء الاشتراكات.' } };
    }

    await db.query('UPDATE tayseer_requests SET status = $2 WHERE id = $1', [req.params.id, to]);
    const { rows: [event] } = await db.query(
      `INSERT INTO tayseer_events (request_id, actor_id, actor_name, from_status, to_status, reason)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.params.id, req.user.id, req.user.full_name || req.user.fullName || req.user.name || req.user.id,
        request.status, to, reason || null]
    );
    await db.query('COMMIT');
    const notice = TAYSEER_STATUS_NOTICE[to];
    if (notice) {
      // Non-terminal steps can repeat (needs_information -> supplement -> in_review ...),
      // so they are keyed per transition; terminal notices stay one per request.
      const suffix = TERMINAL_NOTICES.has(notice) ? null : (event?.id ? `event-${event.id}` : `at-${Date.now()}`);
      void notifyTayseerMember(pool, {
        id: req.params.id, member_id: request.member_id, request_number: request.request_number,
      }, notice, { suffix });
    }
    return { status: 200, body: { status: to } };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

const TERMINAL_NOTICES = new Set(['approved', 'rejected', 'cancelled', 'defaulted']);

/** Member notice after the staff action has committed. Fire-and-forget. */
function notifyMemberAfterCommit(requestId, notice, suffix = null) {
  (async () => {
    const { rows: [request] } = await pool.query(
      'SELECT id, member_id, request_number FROM tayseer_requests WHERE id = $1', [requestId]
    );
    if (request) { await notifyTayseerMember(pool, request, notice, { suffix }); }
  })().catch((error) => log.warn('Tayseer member notice failed', { code: error.code }));
}

function endpoint(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
}

router.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ error: 'تحقق من حجم المستند (٥ ميغابايت كحد أقصى).' });
  }
  if (error.statusCode) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  log.error('Tayseer staff request failed', { code: error.code });
  return res.status(500).json({ error: 'تعذر تنفيذ العملية.' });
});

export default router;
