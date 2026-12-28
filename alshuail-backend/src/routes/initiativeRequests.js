/**
 * Initiative approval requests («الطلبات»).
 *
 * A marriage-committee initiative moves through a fixed chain, one holder at a
 * time:
 *
 *   committee chair ──forward──► executive director
 *   executive       ──approve (disbursement letter)──► financial manager
 *                   ──reject  (reason)──────────────► committee chair
 *   finance         ──forward (voucher / transfer receipt)──► board chair
 *                   ──reject  (reason)──────────────► executive director
 *   board chair     ──save────► closed
 *                   ──return (reason)───────────────► financial manager
 *
 * Every action appends one row to initiative_request_events (who, when, why,
 * which document) and alerts the role that receives the request.
 */

import express from 'express';
import { query, getClient } from '../services/database.js';
import { authenticateToken } from '../middleware/auth.js';
import { log } from '../utils/logger.js';
import { isUuid } from '../utils/initiativeInput.js';
import {
  getSignedUrl,
  upload,
  uploadToSupabase as uploadDocumentFile,
  deleteFromSupabase as deleteDocumentFile
} from '../config/documentStorage.js';
import { alertStaff } from '../services/staffAlertService.js';

const router = express.Router();

export const REQUEST_STAGES = Object.freeze(['committee', 'executive', 'finance', 'board', 'closed']);

/** Roles that hold a request at each stage. */
export const STAGE_ROLES = Object.freeze({
  committee: Object.freeze(['marriage_committee_chair']),
  executive: Object.freeze(['executive_director']),
  finance: Object.freeze(['financial_manager']),
  board: Object.freeze(['super_admin', 'admin']),
  closed: Object.freeze([])
});

/** Stages a role may see in its list: its own inbox and everything after it. */
const VISIBLE_STAGES = Object.freeze({
  marriage_committee_chair: REQUEST_STAGES,
  executive_director: ['executive', 'finance', 'board', 'closed'],
  financial_manager: ['finance', 'board', 'closed'],
  super_admin: REQUEST_STAGES,
  admin: REQUEST_STAGES
});

const REQUEST_ROLES = Object.keys(VISIBLE_STAGES);

const ATTACHMENT_KINDS = Object.freeze(['disbursement_letter', 'payment_voucher', 'transfer_receipt']);
const ATTACHMENT_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

/**
 * action → { from, to, event, reason?, attachment? }
 * `attachment` lists the document kinds the action must carry one of.
 */
export const REQUEST_ACTIONS = Object.freeze({
  forward_to_executive: { from: 'committee', to: 'executive', event: 'forwarded_to_executive' },
  executive_approve: { from: 'executive', to: 'finance', event: 'executive_approved', attachment: ['disbursement_letter'] },
  executive_reject: { from: 'executive', to: 'committee', event: 'executive_rejected', reason: true },
  finance_forward: { from: 'finance', to: 'board', event: 'finance_forwarded', attachment: ['payment_voucher', 'transfer_receipt'] },
  finance_reject: { from: 'finance', to: 'executive', event: 'finance_rejected', reason: true },
  board_save: { from: 'board', to: 'closed', event: 'board_saved' },
  board_return: { from: 'board', to: 'finance', event: 'board_returned', reason: true }
});

const STAGE_ALERTS = Object.freeze({
  executive: 'طلب مبادرة بانتظار قرار المدير التنفيذي',
  finance: 'طلب مبادرة بانتظار سند الصرف من القيادي المالي',
  board: 'طلب مبادرة بانتظار اطلاع رئيس مجلس الأمناء',
  committee: 'أُعيد طلب المبادرة إلى رئيس لجنة الزواج'
});

const cleanReason = (value) => String(value || '').trim().replace(/\s+/g, ' ');

const identityFor = async (userId) => {
  if (!isUuid(userId)) { return null; }
  const { rows } = await query(
    `SELECT id, role, name
       FROM (
         SELECT id, role, COALESCE(NULLIF(full_name_ar, ''), NULLIF(full_name_en, ''), email) AS name, 1 AS priority
           FROM users
          WHERE id = $1
            AND role = ANY($2::text[])
            AND COALESCE(is_active, true) = true
            AND COALESCE(NULLIF(LOWER(BTRIM(status)), ''), 'active') = 'active'
         UNION ALL
         SELECT id, role, full_name AS name, 2 AS priority
           FROM members
          WHERE id = $1
            AND role = ANY($2::text[])
            AND COALESCE(is_active, true) = true
            AND COALESCE(NULLIF(LOWER(BTRIM(membership_status)), ''), 'active') = 'active'
            AND NOT (suspended_at IS NOT NULL AND (reactivated_at IS NULL OR reactivated_at < suspended_at))
       ) identity
      ORDER BY priority
      LIMIT 1`,
    [userId, REQUEST_ROLES]
  );
  return rows[0] || null;
};

const requestActor = async (req, res, next) => {
  try {
    const actor = await identityFor(req.user?.id);
    if (!actor) {
      return res.status(403).json({ success: false, error: 'ليس لديك صلاحية الاطلاع على الطلبات' });
    }
    req.requestActor = actor;
    return next();
  } catch (error) {
    log.error('Initiative request identity error', { error: error.message });
    return res.status(500).json({ success: false, error: 'تعذر التحقق من الصلاحية' });
  }
};

const idRequired = (req, res, next) => (
  isUuid(req.params.id)
    ? next()
    : res.status(400).json({ success: false, error: 'معرف الطلب غير صالح' })
);

const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

const REQUEST_COLUMNS = `i.id, i.serial_number, i.title_ar, i.title_en, i.beneficiary_name_ar,
  i.status, i.committee, i.target_amount, i.current_amount, i.created_at,
  i.request_stage, i.request_stage_at`;

// LIST ------------------------------------------------------------------------
// ?scope=inbox (default: what waits on me) | all (everything my role may see)
// ?q=serial or title   ?from=YYYY-MM-DD   ?to=YYYY-MM-DD (creation date)
router.get('/', authenticateToken, requestActor, async (req, res) => {
  try {
    const { role } = req.requestActor;
    const scope = req.query.scope === 'all' ? 'all' : 'inbox';
    const stages = scope === 'inbox'
      ? REQUEST_STAGES.filter((stage) => STAGE_ROLES[stage].includes(role))
      : VISIBLE_STAGES[role];

    const params = [stages];
    const where = ['i.request_stage = ANY($1::text[])'];

    const search = String(req.query.q || '').trim().slice(0, 80);
    if (search) {
      params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(i.serial_number ILIKE $${params.length}
        OR i.title_ar ILIKE $${params.length}
        OR i.title_en ILIKE $${params.length}
        OR i.beneficiary_name_ar ILIKE $${params.length})`);
    }
    for (const [key, operator] of [['from', '>='], ['to', '<']]) {
      const value = req.query[key];
      if (value === undefined || value === '') { continue; }
      if (!isDate(value)) {
        return res.status(400).json({ success: false, error: 'صيغة التاريخ غير صحيحة' });
      }
      params.push(value);
      where.push(key === 'from'
        ? `i.created_at ${operator} $${params.length}::date`
        : `i.created_at ${operator} ($${params.length}::date + INTERVAL '1 day')`);
    }

    const { rows } = await query(
      `SELECT ${REQUEST_COLUMNS}
         FROM initiatives i
        WHERE ${where.join(' AND ')}
        ORDER BY i.request_stage_at DESC NULLS LAST, i.created_at DESC
        LIMIT 500`,
      params
    );

    const inboxStages = REQUEST_STAGES.filter((stage) => STAGE_ROLES[stage].includes(role));
    const inbox = await query(
      'SELECT COUNT(*)::int AS count FROM initiatives WHERE request_stage = ANY($1::text[])',
      [inboxStages]
    );

    return res.json({
      success: true,
      role,
      scope,
      inbox_count: inbox.rows[0]?.count || 0,
      requests: rows.map((row) => ({ ...row, awaiting_me: STAGE_ROLES[row.request_stage]?.includes(role) || false }))
    });
  } catch (error) {
    log.error('Initiative requests list error', { error: error.message });
    return res.status(500).json({ success: false, error: 'تعذر تحميل الطلبات' });
  }
});

const publicEvent = (event) => ({
  id: event.id,
  action: event.action,
  from_stage: event.from_stage,
  to_stage: event.to_stage,
  actor_name: event.actor_name,
  actor_role: event.actor_role,
  reason: event.reason,
  created_at: event.created_at,
  attachment: event.attachment_path
    ? {
      kind: event.attachment_kind,
      name: event.attachment_name,
      type: event.attachment_type,
      size: event.attachment_size,
      url: getSignedUrl(event.attachment_path)
    }
    : null
});

const allowedActions = (stage, role) => (
  STAGE_ROLES[stage]?.includes(role)
    ? Object.entries(REQUEST_ACTIONS).filter(([, rule]) => rule.from === stage).map(([name]) => name)
    : []
);

// DETAIL ----------------------------------------------------------------------
router.get('/:id', authenticateToken, requestActor, idRequired, async (req, res) => {
  try {
    const { role } = req.requestActor;
    const found = await query(
      `SELECT ${REQUEST_COLUMNS}, i.description_ar, i.start_date, i.end_date
         FROM initiatives i
        WHERE i.id = $1 AND i.request_stage = ANY($2::text[])`,
      [req.params.id, VISIBLE_STAGES[role]]
    );
    const request = found.rows[0];
    if (!request) {
      return res.status(404).json({ success: false, error: 'الطلب غير موجود' });
    }

    const [events, contributors] = await Promise.all([
      query(
        `SELECT * FROM initiative_request_events
          WHERE initiative_id = $1
          ORDER BY created_at, id`,
        [request.id]
      ),
      // Approved contributions only; a reversed gateway payment is not income.
      query(
        `SELECT d.id, d.amount,
                COALESCE(d.payment_date::timestamptz, d.approval_date, d.created_at) AS contributed_at,
                m.full_name, m.membership_number
           FROM initiative_donations d
           LEFT JOIN members m ON m.id = d.member_id
          WHERE d.initiative_id = $1
            AND LOWER(BTRIM(COALESCE(d.status, ''))) IN ('approved', 'completed', 'confirmed')
            AND NOT EXISTS (
              SELECT 1 FROM initiative_donation_reversals r WHERE r.donation_id = d.id)
          ORDER BY contributed_at, d.id`,
        [request.id]
      )
    ]);

    const rows = contributors.rows.map((row) => ({ ...row, amount: Number(row.amount) }));
    return res.json({
      success: true,
      role,
      request: {
        ...request,
        target_amount: request.target_amount === null ? null : Number(request.target_amount),
        current_amount: Number(request.current_amount || 0)
      },
      allowed_actions: allowedActions(request.request_stage, role),
      events: events.rows.map(publicEvent),
      contributors: rows,
      contributors_total: Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100) / 100
    });
  } catch (error) {
    log.error('Initiative request detail error', { error: error.message });
    return res.status(500).json({ success: false, error: 'تعذر تحميل الطلب' });
  }
});

// ACTION ----------------------------------------------------------------------
// multipart/form-data: action, reason?, attachment_kind?, attachment (file)?
router.post(
  '/:id/actions',
  authenticateToken,
  requestActor,
  idRequired,
  upload.single('attachment'),
  async (req, res) => {
    const actor = req.requestActor;
    const rule = REQUEST_ACTIONS[String(req.body?.action || '')];
    if (!rule) {
      return res.status(400).json({ success: false, error: 'الإجراء غير معروف' });
    }
    if (!STAGE_ROLES[rule.from].includes(actor.role)) {
      return res.status(403).json({ success: false, error: 'هذا الإجراء ليس من صلاحيتك' });
    }

    const reason = cleanReason(req.body?.reason);
    if (rule.reason && (reason.length < 5 || reason.length > 500)) {
      return res.status(400).json({
        success: false,
        code: 'REQUEST_REASON_REQUIRED',
        error: 'اكتب سبب الرفض أو الإعادة بوضوح (من 5 إلى 500 حرف)'
      });
    }

    let attachmentKind = null;
    if (rule.attachment) {
      attachmentKind = rule.attachment.length === 1
        ? rule.attachment[0]
        : String(req.body?.attachment_kind || '');
      if (!rule.attachment.includes(attachmentKind) || !ATTACHMENT_KINDS.includes(attachmentKind)) {
        return res.status(400).json({ success: false, error: 'حدّد نوع المستند المرفق' });
      }
      if (!req.file) {
        return res.status(400).json({
          success: false,
          code: 'REQUEST_ATTACHMENT_REQUIRED',
          error: attachmentKind === 'disbursement_letter'
            ? 'إرفاق خطاب الصرف إلزامي'
            : 'إرفاق سند الصرف أو إيصال التحويل إلزامي'
        });
      }
      if (!ATTACHMENT_MIME_TYPES.has(req.file.mimetype)) {
        return res.status(400).json({ success: false, error: 'المرفق يجب أن يكون PDF أو صورة' });
      }
    }

    let client;
    let transactionOpen = false;
    let savedFilePath = null;
    const fail = async (status, body) => {
      if (client && transactionOpen) {
        await client.query('ROLLBACK');
        transactionOpen = false;
      }
      return res.status(status).json({ success: false, ...body });
    };

    try {
      client = await getClient();
      await client.query('BEGIN');
      transactionOpen = true;

      const locked = await client.query(
        `SELECT id, serial_number, request_stage,
                COALESCE(NULLIF(title_ar, ''), NULLIF(title_en, ''), title) AS title
           FROM initiatives
          WHERE id = $1
          FOR UPDATE`,
        [req.params.id]
      );
      const initiative = locked.rows[0];
      if (!initiative || !initiative.request_stage) {
        return fail(404, { error: 'الطلب غير موجود' });
      }
      if (initiative.request_stage !== rule.from) {
        return fail(409, {
          code: 'REQUEST_STAGE_CHANGED',
          error: 'تغيّرت مرحلة الطلب، حدّث الصفحة وحاول مجدداً'
        });
      }

      let attachment = null;
      if (rule.attachment) {
        const stored = await uploadDocumentFile(req.file, `initiative-requests/${initiative.id}`, attachmentKind);
        savedFilePath = stored.path;
        attachment = {
          path: stored.path,
          name: String(req.file.originalname || '').slice(0, 200),
          type: req.file.mimetype,
          size: req.file.size
        };
      }

      const inserted = await client.query(
        `INSERT INTO initiative_request_events
           (initiative_id, action, from_stage, to_stage, actor_id, actor_role, actor_name, reason,
            attachment_kind, attachment_path, attachment_name, attachment_type, attachment_size)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING *`,
        [initiative.id, rule.event, rule.from, rule.to, actor.id, actor.role, actor.name || null,
          rule.reason ? reason : (reason || null),
          attachment ? attachmentKind : null, attachment?.path ?? null, attachment?.name ?? null,
          attachment?.type ?? null, attachment?.size ?? null]
      );
      await client.query(
        'UPDATE initiatives SET request_stage = $2, request_stage_at = NOW() WHERE id = $1',
        [initiative.id, rule.to]
      );
      await client.query('COMMIT');
      transactionOpen = false;
      savedFilePath = null;

      const event = inserted.rows[0];
      log.info('Initiative request moved', {
        initiativeId: initiative.id,
        serial: initiative.serial_number,
        action: rule.event,
        from: rule.from,
        to: rule.to,
        actorId: actor.id
      });

      if (STAGE_ROLES[rule.to].length) {
        alertStaff({
          roles: STAGE_ROLES[rule.to],
          title: STAGE_ALERTS[rule.to] || 'تحديث على طلب مبادرة',
          body: `الطلب رقم ${initiative.serial_number} — ${initiative.title}${rule.reason ? ` — السبب: ${reason}` : ''}`,
          eventType: 'initiative_request',
          relatedId: initiative.id,
          relatedType: 'initiative',
          idempotencyKey: `initiative-request:${event.id}`
        });
      }

      return res.json({
        success: true,
        message: 'تم تنفيذ الإجراء',
        request_stage: rule.to,
        event: publicEvent(event)
      });
    } catch (error) {
      if (client && transactionOpen) {
        try { await client.query('ROLLBACK'); } catch { /* original error stays authoritative */ }
      }
      if (savedFilePath) {
        try { await deleteDocumentFile(savedFilePath); } catch { /* orphan file is harmless */ }
      }
      log.error('Initiative request action error', { error: error.message, code: error.code });
      return res.status(error.code === '23514' ? 409 : 500).json({
        success: false,
        error: 'تعذر تنفيذ الإجراء، يرجى المحاولة مرة أخرى'
      });
    } finally {
      client?.release();
    }
  }
);

export default router;
