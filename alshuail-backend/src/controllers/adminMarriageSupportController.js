/**
 * Admin Marriage Support Controller
 *
 * Two audiences in one controller:
 *
 *   1. Committee chair  (marriage_committee_chair) — reviews, enters
 *      financial inputs, runs calculation, selects witnesses, generates
 *      PDF, signs (committee_chair role), and may reject.
 *
 *   2. Fund chairman  (super_admin, and — by fund-owner decision — the
 *      marriage_committee_chair) — final approval after the four
 *      signatures, then records disbursement.
 */

import { query, getClient } from '../services/database.js';
import { log } from '../utils/logger.js';
import {
  MARRIAGE_STATUS,
  SIGNER_ROLE,
  transitionStatus,
  calculateAndSnapshot,
  generatePdfAndStamp,
  recordSignature,
  dispatchStatusNotification,
} from '../services/marriageSupportService.js';
import { getStatusHistory, recordStatusChange } from '../services/statusHistoryService.js';
import { attachMarriageSignatureState } from '../services/marriageSignatureStateService.js';
import { resolveActorIdentityIds } from '../services/workflowParticipantService.js';
import {
  SELF_APPROVAL_FORBIDDEN_BODY,
  isOwnMarriageRequest,
  refuseOwnMarriageRequest,
} from '../services/marriageSelfDealingGuard.js';
import {
  FINANCING_PROGRAM,
  createRepaymentPlanInTransaction,
  defaultFirstDueDate,
  getRepaymentPlanByRequest,
  isFinancingRepaymentEnabled,
  resolveFinancingTier,
  validateInstallmentCount,
} from '../services/financingRepaymentService.js';

// ─── role helpers ─────────────────────────────────────────────────────────────

function isCommitteeChair(user) {
  return user && (user.role === 'marriage_committee_chair' || user.role === 'super_admin');
}
function isChairman(user) {
  // super_admin is the fund chairman; the marriage committee chair was also
  // granted the final approval + disbursement for this workflow.
  return Boolean(user) && (user.role === 'super_admin' || user.role === 'marriage_committee_chair');
}

/** Ids identifying the authenticated actor: linked member id first, then account id. */
async function actorIdentityIds(req) {
  if (Array.isArray(req.actorIdentityIds) && req.actorIdentityIds.length) {
    return req.actorIdentityIds;
  }
  try {
    return await resolveActorIdentityIds(req.user);
  } catch (error) {
    log.warn('[adminMarriage] actor member link lookup failed; using account id', { error: error.message });
    return req.user?.id ? [String(req.user.id)] : [];
  }
}

const CANDIDATE_MIN_QUERY = 2;
const CANDIDATE_LIMIT = 20;

/**
 * GET /api/admin/marriage-support/candidates?q=
 * Narrow member picker for witnesses / committee signer. Returns only
 * id, full_name and membership_number of active, non-deleted members.
 */
export const searchCandidates = async (req, res) => {
  try {
    const term = String(req.query?.q ?? '').trim().slice(0, 100);
    if (term.length < CANDIDATE_MIN_QUERY) {
      return res.json({ success: true, data: [] });
    }
    const escaped = term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const { rows } = await query(
      `SELECT m.id, m.full_name, m.membership_number
         FROM members m
        WHERE m.is_active = true
          AND m.deleted_at IS NULL
          AND m.status IS DISTINCT FROM 'suspended'
          AND (m.full_name ILIKE $1 ESCAPE '\\' OR m.membership_number ILIKE $1 ESCAPE '\\')
        ORDER BY m.full_name ASC
        LIMIT $2`,
      [`%${escaped}%`, CANDIDATE_LIMIT]
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      success: true,
      data: rows.map((row) => ({
        id: row.id,
        full_name: row.full_name || '',
        membership_number: row.membership_number ?? null,
      })),
    });
  } catch (err) {
    log.error('[adminMarriage] searchCandidates', { error: err.message });
    return res.status(500).json({ success: false, error: 'فشل البحث عن الأعضاء' });
  }
};

function dateOnly(value) {
  // PostgreSQL DATE is local midnight; UTC conversion can move it back a day.
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  return String(value || '').slice(0, 10);
}

async function fetchSignatures(requestId) {
  const { rows } = await query(
    `SELECT id, signer_role, signer_member_id, signer_name, signed_at, ip_address
     FROM marriage_support_signatures
     WHERE request_id = $1 ORDER BY signed_at ASC`,
    [requestId]
  );
  return rows;
}

function handleTransitionError(res, err) {
  if (['MARRIAGE_CHAIR_MEMBER_REQUIRED', 'MARRIAGE_CHAIR_CONFLICT'].includes(err.code)) {
    return res.status(409).json({ success: false, code: err.code, error: err.message });
  }
  if (err.code === 'NOT_FOUND') {
    return res.status(404).json({ success: false, error: 'الطلب غير موجود' });
  }
  if (err.code === 'ILLEGAL_TRANSITION') {
    return res.status(409).json({ success: false, code: 'ILLEGAL_TRANSITION', error: err.message });
  }
  if (err.code === 'OUT_OF_ORDER' || err.code === 'INVALID_STATE' || err.code === 'HASH_MISMATCH' || err.code === 'NO_HASH' || err.code === 'LEGAL_DOCUMENT_ACCEPTANCE_REQUIRED') {
    return res.status(409).json({ success: false, code: err.code, error: err.message });
  }
  if (Number(err.statusCode) === 503) {
    return res.status(503).json({
      success: false,
      code: err.code || 'LEGAL_DOCUMENTS_NOT_READY',
      error: 'خدمة المستندات القانونية غير متاحة حالياً',
    });
  }
  log.error('[adminMarriage] transition error', { error: err.message });
  return res.status(500).json({ success: false, error: 'فشل العملية' });
}

// ─── list / detail ─────────────────────────────────────────────────────────────

export const listRequests = async (req, res) => {
  try {
    const { status, year, search, limit = 50, offset = 0 } = req.query;
    const conditions = [];
    const params = [];
    let p = 1;

    if (status && status !== 'all') {
      conditions.push(`mr.status = $${p++}`);
      params.push(status);
    }
    if (year) {
      conditions.push(`mr.sequence_year = $${p++}`);
      params.push(Number(year));
    }
    if (search) {
      conditions.push(`(mr.sequence_number ILIKE $${p} OR mr.applicant_name ILIKE $${p} OR mr.spouse_name_ar ILIKE $${p})`);
      params.push(`%${search}%`);
      p++;
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(Number(limit), Number(offset));

    const { rows } = await query(
      `SELECT mr.id, mr.sequence_number, mr.status, mr.applicant_name, mr.spouse_name_ar,
              mr.marriage_date, mr.final_amount, mr.created_at, mr.updated_at,
              mr.member_id, mr.linked_initiative_id, mr.rejection_reason
       FROM marriage_support_requests mr
       ${where}
       ORDER BY mr.created_at DESC
       LIMIT $${p++} OFFSET $${p}`,
      params
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    log.error('[adminMarriage] listRequests', { error: err.message });
    return res.status(500).json({ success: false, error: 'فشل جلب الطلبات' });
  }
};

export const getRequest = async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM marriage_support_requests WHERE id = $1', [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'الطلب غير موجود' });
    }
    const request = rows[0];
    const signatures = await fetchSignatures(request.id);
    const history = await getStatusHistory({
      tableName: 'marriage_support_status_history',
      foreignKey: 'request_id',
      recordId: request.id,
    });
    const repaymentPlan = await getRepaymentPlanByRequest({
      programType: FINANCING_PROGRAM.MARRIAGE,
      requestId: request.id,
    });
    const state = await attachMarriageSignatureState({ ...request, signatures });
    // Lets the admin UI match assignments (stored as members.id) to a staff
    // account that signs through its explicitly linked member row.
    const currentUserMemberIds = await actorIdentityIds(req);
    return res.json({
      success: true,
      data: { ...state, history, repayment_plan: repaymentPlan, current_user_member_ids: currentUserMemberIds },
    });
  } catch (err) {
    log.error('[adminMarriage] getRequest', { error: err.message });
    return res.status(500).json({ success: false, error: 'فشل جلب الطلب' });
  }
};

// ─── committee chair actions ──────────────────────────────────────────────────

export const startCommitteeReview = async (req, res) => {
  try {
    if (!isCommitteeChair(req.user)) {
      return res.status(403).json({ success: false, error: 'مخصص لرئيس اللجنة' });
    }
    if (await refuseOwnMarriageRequest(req, res)) {return res;}
    // Assignments store members.id: a staff account is recorded under its
    // explicitly linked member so the later committee signature matches.
    const [chairMemberId] = await actorIdentityIds(req);
    const updated = await transitionStatus({
      requestId: req.params.id,
      toStatus: MARRIAGE_STATUS.UNDER_COMMITTEE_REVIEW,
      changedById: req.user.id,
      actorRole: 'marriage_committee_chair',
      note: 'بدء المراجعة',
      extraUpdates: { committee_chair_id: chairMemberId || req.user.id, reviewed_at: new Date() },
    });
    return res.json({ success: true, data: updated });
  } catch (err) {
    return handleTransitionError(res, err);
  }
};

/**
 * Link an initiative to the request. Typically called once the committee
 * chair has activated a fundraising initiative for this marriage.
 *
 * Body: { initiative_id }
 */
export const linkInitiative = async (req, res) => {
  try {
    if (!isCommitteeChair(req.user)) {
      return res.status(403).json({ success: false, error: 'مخصص لرئيس اللجنة' });
    }
    if (await refuseOwnMarriageRequest(req, res)) {return res;}
    const initiativeId = req.body?.initiative_id;
    if (!initiativeId) {
      return res.status(400).json({ success: false, code: 'MISSING_INITIATIVE_ID', error: 'معرف المبادرة مطلوب' });
    }
    const { rows } = await query(
      `UPDATE marriage_support_requests SET linked_initiative_id = $1 WHERE id = $2 RETURNING *`,
      [initiativeId, req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'الطلب غير موجود' });
    }
    // Reflect on initiatives row.
    await query(
      `UPDATE initiatives SET type = 'marriage_support', linked_marriage_request_id = $1 WHERE id = $2`,
      [req.params.id, initiativeId]
    ).catch(() => {});
    return res.json({ success: true, data: rows[0] });
  } catch (err) {
    log.error('[adminMarriage] linkInitiative', { error: err.message });
    return res.status(500).json({ success: false, error: 'فشل ربط المبادرة' });
  }
};

/**
 * Enter committee data — runs the calculation engine. Body:
 *   {
 *     contributions_sum?,                 // optional; defaults to 0 when no initiative exists
 *     previous_ananiyat_count_override?,  // optional manual override
 *     additional_support_balance?,
 *     special_ananiya_value?,
 *     witness_1_id?, witness_1_name?,     // can also be set via setWitnesses
 *     witness_2_id?, witness_2_name?
 *   }
 */
export const enterCommitteeData = async (req, res) => {
  try {
    if (!isCommitteeChair(req.user)) {
      return res.status(403).json({ success: false, error: 'مخصص لرئيس اللجنة' });
    }
    if (await refuseOwnMarriageRequest(req, res)) {return res;}
    const {
      contributions_sum = 0,
      previous_ananiyat_count_override = null,
      additional_support_balance = 0,
      special_ananiya_value = 0,
      witness_1_id, witness_1_name, witness_2_id, witness_2_name,
    } = req.body || {};

    const normalizedContributions = Number(contributions_sum || 0);
    if (!Number.isFinite(normalizedContributions) || normalizedContributions < 0) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CONTRIBUTIONS_SUM',
        error: 'مبلغ المبادرة يجب أن يكون صفراً أو مبلغاً موجباً',
      });
    }

    // First persist witness selections if provided.
    if (witness_1_id || witness_2_id) {
      await query(
        `UPDATE marriage_support_requests SET
           witness_1_id = COALESCE($1, witness_1_id),
           witness_1_name = COALESCE($2, witness_1_name),
           witness_2_id = COALESCE($3, witness_2_id),
           witness_2_name = COALESCE($4, witness_2_name)
         WHERE id = $5`,
        [witness_1_id || null, witness_1_name || null, witness_2_id || null, witness_2_name || null, req.params.id]
      );
    }

    // Run the calculation + snapshot.
    const calculated = await calculateAndSnapshot({
      requestId: req.params.id,
      contributionsSum: normalizedContributions,
      previousAnaniyatOverride: previous_ananiyat_count_override,
      additionalSupportBalance: additional_support_balance,
      specialAnaniyaValue: special_ananiya_value,
    });

    // Transition to data_entered.
    const updated = await transitionStatus({
      requestId: req.params.id,
      toStatus: MARRIAGE_STATUS.DATA_ENTERED,
      changedById: req.user.id,
      actorRole: 'marriage_committee_chair',
      note: 'تم إدخال بيانات الحساب',
    });

    return res.json({ success: true, data: { ...updated, ...calculated } });
  } catch (err) {
    return handleTransitionError(res, err);
  }
};

/**
 * Render the إقرار الدين PDF and stamp the canonical hash on the request,
 * transitioning to awaiting_signatures. The service renders and validates the
 * real PDF before committing, so a rendering failure aborts the transition.
 */
export const generatePdf = async (req, res) => {
  try {
    if (!isCommitteeChair(req.user)) {
      return res.status(403).json({ success: false, error: 'مخصص لرئيس اللجنة' });
    }
    if (await refuseOwnMarriageRequest(req, res)) {return res;}
    const updated = await generatePdfAndStamp({
      requestId: req.params.id,
      changedById: req.user.id,
      actorRole: 'marriage_committee_chair',
    });
    return res.json({ success: true, data: updated });
  } catch (err) {
    return handleTransitionError(res, err);
  }
};

/**
 * Committee chair signs as the 4th signer (after both witnesses).
 * The recordSignature service auto-transitions to signatures_complete on
 * the 4th sig.
 */
export const signCommittee = async (req, res) => {
  try {
    if (!isCommitteeChair(req.user)) {
      return res.status(403).json({ success: false, error: 'مخصص لرئيس اللجنة' });
    }
    const [signerMemberId, ...alternateSignerIds] = await actorIdentityIds(req);
    const result = await recordSignature({
      requestId: req.params.id,
      signerRole: SIGNER_ROLE.COMMITTEE_CHAIR,
      signerMemberId,
      alternateSignerIds,
      signerName: req.user.full_name_ar || 'رئيس اللجنة',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return res.json({ success: true, data: result });
  } catch (err) {
    return handleTransitionError(res, err);
  }
};

/**
 * Witness signs (witness_1 or witness_2). Body: { signer_role: 'witness_1' | 'witness_2' }
 * Witness can be ANY member with the committee_witness role assigned via the
 * multi-role system; the request's witness_*_id columns determine which slot
 * this user fills.
 */
export const signWitness = async (req, res) => {
  try {
    const role = req.body?.signer_role;
    if (![SIGNER_ROLE.WITNESS_1, SIGNER_ROLE.WITNESS_2].includes(role)) {
      return res.status(400).json({ success: false, error: 'دور التوقيع غير صالح' });
    }

    const { rows } = await query(
      'SELECT witness_1_id, witness_2_id, witness_1_name, witness_2_name FROM marriage_support_requests WHERE id = $1',
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'الطلب غير موجود' });
    }
    const r = rows[0];
    const expectedId = role === SIGNER_ROLE.WITNESS_1 ? r.witness_1_id : r.witness_2_id;
    const expectedName = role === SIGNER_ROLE.WITNESS_1 ? r.witness_1_name : r.witness_2_name;

    const identityIds = await actorIdentityIds(req);
    const matchedId = expectedId ? identityIds.find((id) => String(id) === String(expectedId)) : null;
    if (!matchedId) {
      return res.status(403).json({ success: false, error: 'لست الشاهد المختار لهذا الدور' });
    }

    const result = await recordSignature({
      requestId: req.params.id,
      signerRole: role,
      signerMemberId: matchedId,
      signerName: expectedName || req.user.full_name_ar || 'شاهد',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return res.json({ success: true, data: result });
  } catch (err) {
    return handleTransitionError(res, err);
  }
};

/**
 * Committee chair (or super_admin) rejects the request with a reason.
 * Body: { reason }
 */
export const reject = async (req, res) => {
  try {
    if (!isCommitteeChair(req.user) && !isChairman(req.user)) {
      return res.status(403).json({ success: false, error: 'غير مسموح' });
    }
    // Same rule and message as the family-financing reject.
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      return res.status(400).json({
        success: false,
        code: 'REASON_REQUIRED',
        message: 'يجب كتابة سبب واضح للرفض لا يقل عن 5 أحرف',
      });
    }
    const updated = await transitionStatus({
      requestId: req.params.id,
      toStatus: MARRIAGE_STATUS.REJECTED,
      changedById: req.user.id,
      actorRole: req.user.role,
      note: `رفض: ${reason}`,
      extraUpdates: { rejection_reason: reason, rejected_at: new Date(), rejected_by_id: req.user.id },
    });
    return res.json({ success: true, data: updated });
  } catch (err) {
    return handleTransitionError(res, err);
  }
};

// ─── chairman actions ─────────────────────────────────────────────────────────

export const chairmanApprove = async (req, res) => {
  try {
    if (!isChairman(req.user)) {
      return res.status(403).json({ success: false, error: 'مخصص لرئيس الصندوق' });
    }
    if (await refuseOwnMarriageRequest(req, res)) {return res;}
    const updated = await transitionStatus({
      requestId: req.params.id,
      toStatus: MARRIAGE_STATUS.APPROVED_BY_CHAIRMAN,
      changedById: req.user.id,
      actorRole: req.user.role,
      note: 'اعتماد رئيس الصندوق',
      extraUpdates: { chairman_id: req.user.id, chairman_approved_at: new Date(), chairman_note: req.body?.note || '' },
    });
    return res.json({ success: true, data: updated });
  } catch (err) {
    return handleTransitionError(res, err);
  }
};

/**
 * Record disbursement — completes the workflow. Body: { amount, note? }
 * Mirrors loans recordDisbursement: creates an expenses row tying the
 * payout to the fund's accounting.
 */
export const recordDisbursement = async (req, res) => {
  if (!isFinancingRepaymentEnabled()) {
    return res.status(503).json({
      success: false,
      code: 'FINANCING_REPAYMENT_DISABLED',
      error: 'صرف دعم الزواج وجدول السداد غير مفعلين حالياً'
    });
  }
  let client;
  try {
    if (!isChairman(req.user)) {
      return res.status(403).json({ success: false, error: 'مخصص لرئيس الصندوق' });
    }
    const amount = Number(req.body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', error: 'المبلغ غير صالح' });
    }

    const installmentCount = validateInstallmentCount(req.body?.installment_count, 12);
    const firstDueDate = req.body?.first_due_date === null || req.body?.first_due_date === undefined
      ? defaultFirstDueDate()
      : req.body.first_due_date;
    client = await getClient();
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM marriage_support_requests WHERE id = $1 FOR UPDATE',
      [req.params.id]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, error: 'الطلب غير موجود' });
    }
    const request = rows[0];
    if (await isOwnMarriageRequest(req, request)) {
      await client.query('ROLLBACK');
      return res.status(403).json(SELF_APPROVAL_FORBIDDEN_BODY);
    }
    if (request.status === MARRIAGE_STATUS.COMPLETED) {
      const existingPlan = await getRepaymentPlanByRequest({
        programType: FINANCING_PROGRAM.MARRIAGE,
        requestId: request.id,
        client,
      });
      if (!existingPlan) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          code: 'LEGACY_COMPLETED_REQUEST_NO_PLAN',
          error: 'هذا طلب تاريخي مكتمل ولا يمكن إنشاء جدول سداد له تلقائياً'
        });
      }
      const replayMismatch = !Number.isFinite(Number(request.disbursed_amount))
        || Math.abs(Number(request.disbursed_amount) - amount) > 0.009
        || (
          req.body?.installment_count !== null
          && req.body?.installment_count !== undefined
          && Number(existingPlan.installment_count) !== installmentCount
        )
        || (
          req.body?.first_due_date !== null
          && req.body?.first_due_date !== undefined
          && dateOnly(existingPlan.first_due_date) !== String(firstDueDate)
        );
      if (replayMismatch) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          success: false,
          code: 'DISBURSEMENT_REPLAY_MISMATCH',
          error: 'بيانات إعادة الطلب لا تطابق عملية الصرف المسجلة'
        });
      }
      await client.query('COMMIT');
      return res.json({
        success: true,
        idempotent_replay: true,
        data: { ...request, repayment_plan: existingPlan },
        expense_id: request.disbursement_expense_id,
        repayment_plan: existingPlan,
      });
    }
    if (request.status !== MARRIAGE_STATUS.APPROVED_BY_CHAIRMAN) {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, code: 'ILLEGAL_TRANSITION', error: 'الطلب غير جاهز للصرف' });
    }
    if (
      req.body?.installment_count === null
      || req.body?.installment_count === undefined
      || req.body?.first_due_date === null
      || req.body?.first_due_date === undefined
    ) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        code: 'SCHEDULE_SELECTION_REQUIRED',
        error: 'يجب تحديد عدد الأقساط وتاريخ أول قسط صراحةً'
      });
    }
    const tier = resolveFinancingTier(amount, null, { requireExact: true });
    if (Number(request.final_amount) > 0 && amount > Number(request.final_amount)) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        code: 'AMOUNT_EXCEEDS_APPROVED_SUPPORT',
        error: 'مبلغ الصرف يتجاوز مبلغ دعم الزواج المعتمد'
      });
    }

    const expenseDate = new Date();
    const { HijriDateManager } = await import('../utils/hijriDateUtils.js');
    let hijriData;
    try {
      hijriData = HijriDateManager.convertToHijri(expenseDate);
    } catch (_e) {
      hijriData = { hijri_date_string: '', hijri_year: null, hijri_month: null, hijri_day: null, hijri_month_name: '' };
    }

    const titleAr = `دعم زواج - ${request.sequence_number}`;
    const titleEn = `Marriage support - ${request.sequence_number}`;
    const descriptionAr = `صرف دعم زواج للعضو ${request.applicant_name} (طلب ${request.sequence_number})`;
    const notesText = `صرف تلقائي من نظام دعم الزواج. رقم الطلب: ${request.sequence_number}`;

    const { rows: expRows } = await client.query(
      `INSERT INTO expenses (
           expense_category, title_ar, title_en, description_ar, amount, currency,
           expense_date, paid_to, payment_method, notes,
           approval_required, status, created_by,
           hijri_date_string, hijri_year, hijri_month, hijri_day, hijri_month_name,
           approved_by, approved_at, approval_notes
         ) VALUES (
           'marriage_support', $1, $2, $3, $4, 'SAR', $5, $6, 'bank_transfer', $7,
           false, 'paid', $8,
           $9, $10, $11, $12, $13,
           $8, $14, 'صرف تلقائي بعد اكتمال إجراءات دعم الزواج'
         ) RETURNING id`,
      [
        titleAr, titleEn, descriptionAr, amount,
        expenseDate.toISOString().split('T')[0],
        request.applicant_name || '', notesText,
        req.user.id,
        hijriData.hijri_date_string || '',
        hijriData.hijri_year || null,
        hijriData.hijri_month || null,
        hijriData.hijri_day || null,
        hijriData.hijri_month_name || '',
        new Date().toISOString(),
      ]
    );
    const expenseId = expRows[0]?.id || null;

    const plan = await createRepaymentPlanInTransaction({
      client,
      programType: FINANCING_PROGRAM.MARRIAGE,
      requestId: request.id,
      memberId: request.member_id,
      principalAmount: tier.principal,
      feeAmount: tier.fee,
      installmentCount,
      firstDueDate,
      createdById: req.user.id,
    });

    const { rows: updatedRows } = await client.query(
      `UPDATE marriage_support_requests
       SET status = $1, disbursed_at = NOW(), disbursed_amount = $2,
           disbursed_by_id = $3, disbursement_expense_id = $4
       WHERE id = $5 AND status = $6
       RETURNING *`,
      [
        MARRIAGE_STATUS.COMPLETED,
        amount,
        req.user.id,
        expenseId,
        request.id,
        MARRIAGE_STATUS.APPROVED_BY_CHAIRMAN,
      ]
    );
    if (!updatedRows.length) {
      throw Object.assign(new Error('تغيرت حالة الطلب أثناء الصرف'), { code: 'ILLEGAL_TRANSITION' });
    }
    const updated = updatedRows[0];
    await recordStatusChange({
      tableName: 'marriage_support_status_history',
      foreignKey: 'request_id',
      recordId: request.id,
      fromStatus: request.status,
      toStatus: MARRIAGE_STATUS.COMPLETED,
      changedById: req.user.id,
      note: req.body?.note || 'تم صرف الدعم وتفعيل جدول الأقساط',
      client,
    });
    const repaymentPlan = await getRepaymentPlanByRequest({
      programType: FINANCING_PROGRAM.MARRIAGE,
      requestId: request.id,
      client,
    });
    await client.query('COMMIT');
    await dispatchStatusNotification(updated, MARRIAGE_STATUS.COMPLETED);
    return res.json({
      success: true,
      data: { ...updated, repayment_plan: repaymentPlan },
      expense_id: expenseId,
      repayment_plan: repaymentPlan || plan,
    });
  } catch (err) {
    try { await client?.query('ROLLBACK'); } catch (_rollbackError) { /* no-op */ }
    if ([
      'INVALID_FINANCING_TIER',
      'INVALID_INSTALLMENT_COUNT',
      'INVALID_FIRST_DUE_DATE',
      'FIRST_DUE_DATE_IN_PAST',
    ].includes(err?.code)) {
      return res.status(400).json({ success: false, code: err.code, error: err.message });
    }
    if (err?.code === 'REPAYMENT_PLAN_CONFLICT') {
      return res.status(409).json({ success: false, code: err.code, error: err.message });
    }
    return handleTransitionError(res, err);
  } finally {
    client?.release();
  }
};
