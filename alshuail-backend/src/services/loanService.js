/**
 * Loan Service — business logic for refundable loan requests (طلب سلفة مستردة)
 *
 * Centralises the state machine, eligibility logic, and CRUD around
 * loan_requests so the controllers stay thin and the rules don't drift.
 *
 * State machine (see migration 20260427_loan_request_system.sql):
 *
 *   submitted ─► under_fund_review ─► approved_by_fund ─► forwarded_to_brouj
 *                                  └► rejected                 │
 *                                                              ▼
 *                                                       brouj_processing
 *                                                              │ (Najiz upload)
 *                                                              ▼
 *                                                       najiz_uploaded
 *                                                              │ (fee receipt)
 *                                                              ▼
 *                                                        fee_collected
 *                                                              │ (fund disburses)
 *                                                              ▼
 *                                                  ready_for_disbursement → completed
 *
 *   At any point while still on the member side: cancelled
 */

import crypto from 'node:crypto';
import { query, getClient } from './database.js';
import { config } from '../config/env.js';
import { log } from '../utils/logger.js';
import { allocateSequence } from './sequenceGenerator.js';
import { recordStatusChange } from './statusHistoryService.js';
import { createMemberNotification } from './notificationService.js';
import { alertStaff, FINANCE_REVIEWER_ROLES } from './staffAlertService.js';
import {
  DEFAULT_FINANCING_TIERS,
  normalizeFinancingTiers,
  resolveFinancingTier,
} from './financingRepaymentService.js';
import {
  FAMILY_FINANCING_POLICY_VERSION,
  FAMILY_FINANCING_TERMS_AR,
  FAMILY_FINANCING_TERMS_VERSION,
} from './familyFinancingPolicy.js';
import {
  checkSubscriptionsPaid,
  checkProfileComplete,
  runAll,
} from './eligibilityChecker.js';
import {
  LEGAL_SUBJECT_TYPE,
  createInstanceFromApprovedTemplate,
  getMemberDocument,
} from './legalDocumentService.js';
import { amountToArabicWords } from '../utils/arabicAmountWords.js';

// ─── constants ────────────────────────────────────────────────────────────────
export const LOAN_STATUS = Object.freeze({
  DRAFT:                  'draft',
  SUBMITTED:              'submitted',
  UNDER_FUND_REVIEW:      'under_fund_review',
  APPROVED_BY_FUND:       'approved_by_fund',
  FORWARDED_TO_BROUJ:     'forwarded_to_brouj',
  BROUJ_PROCESSING:       'brouj_processing',
  NAJIZ_UPLOADED:         'najiz_uploaded',
  FEE_COLLECTED:          'fee_collected',
  READY_FOR_DISBURSEMENT: 'ready_for_disbursement',
  COMPLETED:              'completed',
  REJECTED:               'rejected',
  CANCELLED:              'cancelled',
});

/**
 * Allowed forward transitions. Reverse / sideways edits are not permitted —
 * once a request is rejected/cancelled it stays there.
 */
const ALLOWED_TRANSITIONS = {
  [LOAN_STATUS.SUBMITTED]:              [LOAN_STATUS.UNDER_FUND_REVIEW, LOAN_STATUS.CANCELLED, LOAN_STATUS.REJECTED],
  [LOAN_STATUS.UNDER_FUND_REVIEW]:      [LOAN_STATUS.APPROVED_BY_FUND, LOAN_STATUS.REJECTED, LOAN_STATUS.CANCELLED],
  [LOAN_STATUS.APPROVED_BY_FUND]:       [LOAN_STATUS.FORWARDED_TO_BROUJ, LOAN_STATUS.REJECTED],
  [LOAN_STATUS.FORWARDED_TO_BROUJ]:     [LOAN_STATUS.BROUJ_PROCESSING, LOAN_STATUS.REJECTED],
  [LOAN_STATUS.BROUJ_PROCESSING]:       [LOAN_STATUS.NAJIZ_UPLOADED, LOAN_STATUS.REJECTED],
  [LOAN_STATUS.NAJIZ_UPLOADED]:         [LOAN_STATUS.READY_FOR_DISBURSEMENT, LOAN_STATUS.FEE_COLLECTED, LOAN_STATUS.REJECTED],
  [LOAN_STATUS.FEE_COLLECTED]:          [LOAN_STATUS.READY_FOR_DISBURSEMENT, LOAN_STATUS.REJECTED],
  [LOAN_STATUS.READY_FOR_DISBURSEMENT]: [LOAN_STATUS.COMPLETED, LOAN_STATUS.REJECTED],
  [LOAN_STATUS.COMPLETED]:              [],
  [LOAN_STATUS.REJECTED]:               [],
  [LOAN_STATUS.CANCELLED]:              [],
};

// ─── notifications ────────────────────────────────────────────────────────────

/**
 * Push-notification template per status. Statuses NOT in this map are silent —
 * actions the member performed themselves (`cancelled`). `brouj_processing`
 * is the institution's explicit approval, so the member is told about it.
 *
 * Sent fire-and-forget AFTER the transition COMMIT — failures are logged but
 * never roll back the status change.
 */
const STATUS_NOTIFICATIONS = {
  [LOAN_STATUS.UNDER_FUND_REVIEW]: {
    title: 'جاري مراجعة طلب تمويل السلع',
    body: (loan) => `تم استلام طلب تمويل السلع رقم ${loan.sequence_number} وجاري مراجعته من الصندوق.`,
  },
  [LOAN_STATUS.APPROVED_BY_FUND]: {
    title: 'تمت الموافقة المبدئية',
    body: (loan) => `تمت الموافقة على طلب تمويل السلع رقم ${loan.sequence_number}. سيتم تحويل الطلب للمؤسسة لاستكمال الإجراءات.`,
  },
  [LOAN_STATUS.FORWARDED_TO_BROUJ]: {
    title: 'تم تحويل الطلب للمؤسسة',
    body: (loan) => `تم تحويل طلب تمويل السلع رقم ${loan.sequence_number} لمؤسسة بروز الريادة لاستكمال الإجراءات عبر منصة ناجز.`,
  },
  [LOAN_STATUS.BROUJ_PROCESSING]: {
    title: 'وافقت المؤسسة على طلبك',
    body: (loan) => `وافقت مؤسسة بروز الريادة على طلب تمويل السلع رقم ${loan.sequence_number} وبدأت استكمال الإجراءات.`,
  },
  [LOAN_STATUS.NAJIZ_UPLOADED]: {
    title: 'تم تجهيز إقرار ناجز',
    body: (loan) => `تم رفع إقرار الدين من ناجز للطلب رقم ${loan.sequence_number}. طلبك جاهز للمرحلة النهائية.`,
  },
  [LOAN_STATUS.FEE_COLLECTED]: {
    title: 'تم استكمال المعالجة',
    body: (loan) => `تم استكمال معالجة الطلب رقم ${loan.sequence_number}. سيتم الصرف قريباً.`,
  },
  [LOAN_STATUS.READY_FOR_DISBURSEMENT]: {
    title: 'جاهز للصرف',
    body: (loan) => `طلب تمويل السلع رقم ${loan.sequence_number} جاهز للصرف من الصندوق.`,
  },
  [LOAN_STATUS.COMPLETED]: {
    title: 'تم صرف تمويل السلعة',
    body: (loan) => `تم صرف تمويل السلعة للطلب رقم ${loan.sequence_number} وتفعيل جدول الأقساط.`,
  },
  [LOAN_STATUS.REJECTED]: {
    title: 'تم رفض طلب تمويل السلع',
    body: (loan) => {
      const reason = loan.rejection_reason ? ` السبب: ${loan.rejection_reason}.` : '';
      return `تم رفض طلب تمويل السلع رقم ${loan.sequence_number}.${reason} للاستفسار يرجى التواصل مع إدارة الصندوق.`;
    },
  },
};

/**
 * Fire-and-forget push dispatch. Looks up the template for `toStatus` and
 * sends a push to the loan's member. Internal try/catch — never throws.
 *
 * The `data` payload is what iOS / the Flutter app reads on tap to deep-link
 * straight to the loan detail screen.
 */
export async function dispatchStatusNotification(loan, toStatus) {
  const template = STATUS_NOTIFICATIONS[toStatus];
  if (!template) {return;}
  try {
    await createMemberNotification(loan.member_id, {
      title: template.title,
      body: typeof template.body === 'function' ? template.body(loan) : template.body,
      type: 'family_financing_status_update',
      relatedId: loan.id,
      relatedType: 'family_financing',
      actionUrl: '/requests',
      data: {
        loan_id: String(loan.id),
        sequence_number: String(loan.sequence_number || ''),
        status: String(toStatus),
      },
    });
  } catch (err) {
    log.warn('[loanService] status notification failed (non-fatal)', {
      error: err.message,
      loanId: loan.id,
      toStatus,
    });
  }
}

/**
 * After a new request commits: confirm receipt to the member (inbox + push,
 * WhatsApp through the queue trigger) and alert finance reviewers on
 * WhatsApp. Fire-and-forget; never affects the created request.
 */
function notifyLoanSubmitted(loan) {
  const sequence = loan.sequence_number || '';
  Promise.resolve().then(() => createMemberNotification(loan.member_id, {
    title: 'تم استلام طلب تمويل السلع',
    body: `تم استلام طلب تمويل السلع رقم ${sequence} وسيتم إشعارك عند مراجعته من الصندوق.`,
    type: 'family_financing_status_update',
    relatedId: loan.id,
    relatedType: 'family_financing',
    actionUrl: '/requests',
    data: {
      loan_id: String(loan.id),
      sequence_number: String(sequence),
      status: String(loan.status || LOAN_STATUS.SUBMITTED),
    },
  })).catch((err) => {
    log.warn('[loanService] submission notification failed (non-fatal)', { error: err.message, loanId: loan.id });
  });
  const total = Number(loan.total_repayment_amount ?? loan.loan_amount);
  alertStaff({
    roles: FINANCE_REVIEWER_ROLES,
    title: 'طلب تمويل سلع جديد بانتظار المراجعة',
    body: [
      `رقم الطلب: ${sequence}`,
      loan.applicant_name ? `مقدم الطلب: ${loan.applicant_name}` : null,
      Number.isFinite(total) ? `إجمالي التمويل: ${total} ريال` : null,
    ].filter(Boolean).join(' - '),
    eventType: 'family_financing_review',
    relatedId: loan.id,
    relatedType: 'family_financing',
    idempotencyKey: `family_financing:${loan.id}:submitted`,
    excludeMemberIds: [loan.member_id],
  });
}

// ─── settings ─────────────────────────────────────────────────────────────────

/**
 * Read the single-row loan_settings table. All callers should use this so
 * tunables flow through one place. Returns sensible fallbacks if the row
 * hasn't been initialised yet (e.g. fresh dev DB).
 */
export async function getLoanSettings() {
  const { rows } = await query('SELECT * FROM loan_settings WHERE id = 1');
  if (rows.length === 0) {
    return {
      admin_fee_rate: 0,
      min_loan_amount: 1000,
      max_loan_amount: 10000,
      max_dbr: 0.50,
      allowed_employment_types: 'government',
      financing_tiers: DEFAULT_FINANCING_TIERS,
      default_installment_count: 10,
      max_installment_count: 12,
      enabled: true,
    };
  }
  return rows[0];
}

// ─── eligibility ──────────────────────────────────────────────────────────────

/**
 * Public eligibility check used by the iOS app BEFORE the user starts the form.
 * Returns the exact reason the user is/isn't allowed to apply.
 */
export async function checkLoanEligibility(memberId) {
  const settings = await getLoanSettings();

  if (!settings.enabled) {
    return {
      ok: false,
      code: 'LOAN_DISABLED',
      message: 'خدمة تمويل السلع غير متاحة حالياً',
      message_en: 'Family financing is currently disabled',
    };
  }

  const result = await runAll([
    () => checkSubscriptionsPaid(memberId),
    () => checkProfileComplete(memberId, ['full_name_ar', 'national_id', 'phone']),
  ]);

  if (!result.ok) {return result.failedCheck;}

  return {
    ok: true,
    code: 'ELIGIBLE',
    message: 'يمكنك التقديم على تمويل السلع',
    message_en: 'You can apply for family financing',
    settings: {
      min_loan_amount: Number(settings.min_loan_amount),
      max_loan_amount: Number(settings.max_loan_amount),
      admin_fee_rate: 0,
      max_dbr: Number(settings.max_dbr),
      allowed_employment_types: String(settings.allowed_employment_types || 'government').split(','),
      financing_tiers: normalizeFinancingTiers(settings.financing_tiers),
      default_installment_count: Number(settings.default_installment_count || 10),
      max_installment_count: Number(settings.max_installment_count || 12),
      legal_document_required: config.legalDocuments.enabled,
      // New native iOS builds use the versioned server document. Keep the
      // legacy terms only while the legal-document rollout is disabled so old
      // installed clients can be retired without a sudden crash.
      terms_version: config.legalDocuments.enabled ? null : FAMILY_FINANCING_TERMS_VERSION,
      terms_text_ar: config.legalDocuments.enabled ? null : FAMILY_FINANCING_TERMS_AR,
    },
  };
}

function requestedItemAmountFromPayload(payload) {
  return Number(payload.requested_item_amount ?? payload.loan_amount);
}

function applicantNameFromPayload(payload) {
  return String(
    payload.applicant_name
    ?? payload.applicantName
    ?? payload.full_name
    ?? payload.name
    ?? ''
  )
    .trim()
    .replace(/\s+/g, ' ');
}


// ─── validation ───────────────────────────────────────────────────────────────

/**
 * Validates the *content* of a submitted request body against current
 * settings. Returns null on success or { code, message, message_en } on
 * failure. Always called server-side regardless of what the client did.
 */
export async function validateRequestPayload(payload, { preparingLegalDocument = false } = {}) {
  const settings = await getLoanSettings();

  const requiredFields = [
    'national_id',
    'date_of_birth',
    'employment_type',
    'monthly_salary',
    'monthly_obligations',
    ...(config.legalDocuments.enabled && !preparingLegalDocument
      ? ['legal_document_instance_id']
      : ['terms_accepted']),
  ];
  for (const f of requiredFields) {
    const v = payload[f];
    const isEmpty = v === undefined || v === null || v === '';
    if (isEmpty) {
      return {
        code: 'MISSING_FIELD',
        message: `حقل مطلوب: ${f}`,
        message_en: `Missing required field: ${f}`,
      };
    }
  }

  if ((!config.legalDocuments.enabled || preparingLegalDocument)
      && payload.terms_accepted !== true && payload.terms_accepted !== 'true') {
    return {
      code: 'TERMS_NOT_ACCEPTED',
      message: 'يجب الموافقة على التعهد والإقرار',
      message_en: 'You must accept the terms',
    };
  }

  // New mobile flow sends the applicant name typed exactly as shown on the
  // national ID. Keep a fallback for older app versions until the iOS update is
  // fully distributed.
  const hasApplicantNameField = ['applicant_name', 'applicantName', 'full_name', 'name']
    .some((key) => Object.prototype.hasOwnProperty.call(payload, key));
  const applicantName = applicantNameFromPayload(payload);
  if (hasApplicantNameField && (applicantName.length < 2 || applicantName.length > 150)) {
    return {
      code: 'INVALID_APPLICANT_NAME',
      message: 'يرجى إدخال الاسم حسب ما هو مدون بالهوية الوطنية',
      message_en: 'Applicant name must match the national ID record',
    };
  }

  // employment type must be in the allowed list (currently 'government' only)
  const allowedTypes = String(settings.allowed_employment_types || 'government').split(',');
  if (!allowedTypes.includes(String(payload.employment_type))) {
    return {
      code: 'EMPLOYMENT_TYPE_NOT_ALLOWED',
      message: 'هذه الخدمة متاحة للموظفين الحكوميين فقط',
      message_en: 'Service is available to government employees only',
    };
  }

  const salary = Number(payload.monthly_salary);
  const obligations = Number(payload.monthly_obligations);
  const requestedItemAmount = requestedItemAmountFromPayload(payload);

  if (!Number.isFinite(salary) || salary <= 0) {
    return { code: 'INVALID_SALARY', message: 'الراتب الشهري غير صالح', message_en: 'Invalid salary' };
  }
  if (!Number.isFinite(obligations) || obligations < 0) {
    return { code: 'INVALID_OBLIGATIONS', message: 'الالتزامات غير صالحة', message_en: 'Invalid obligations' };
  }
  if (!Number.isFinite(requestedItemAmount)) {
    return { code: 'INVALID_AMOUNT', message: 'مبلغ السلعة غير صالح', message_en: 'Invalid item amount' };
  }

  if (requestedItemAmount < Number(settings.min_loan_amount) || requestedItemAmount > Number(settings.max_loan_amount)) {
    return {
      code: 'AMOUNT_OUT_OF_RANGE',
      message: `يجب أن يتراوح مبلغ السلعة بين ${settings.min_loan_amount} و ${settings.max_loan_amount} ريال`,
      message_en: `Item amount must be between ${settings.min_loan_amount} and ${settings.max_loan_amount} SAR`,
    };
  }

  try {
    resolveFinancingTier(requestedItemAmount, settings.financing_tiers, { requireExact: true });
  } catch (error) {
    return {
      code: error.code || 'INVALID_FINANCING_TIER',
      message: error.message,
      message_en: 'Choose an approved financing tier: 3,000, 6,000, or 10,000 SAR',
    };
  }

  // Debt-burden ratio: obligations as a fraction of GROSS salary.
  if (obligations / salary > Number(settings.max_dbr)) {
    return {
      code: 'DBR_EXCEEDED',
      message: `الالتزامات تتجاوز ${Math.round(Number(settings.max_dbr) * 100)}% من الراتب`,
      message_en: `Obligations exceed ${Math.round(Number(settings.max_dbr) * 100)}% of salary`,
    };
  }

  return null;
}

export async function prepareLoanLegalDeclaration({ memberId, payload }) {
  const validation = await validateRequestPayload(
    { ...payload, terms_accepted: true },
    { preparingLegalDocument: true },
  );
  if (validation) {
    throw Object.assign(new Error(validation.message), {
      code: validation.code,
      statusCode: 400,
      validation,
    });
  }
  const settings = await getLoanSettings();
  const requestedItemAmount = requestedItemAmountFromPayload(payload);
  const tier = resolveFinancingTier(
    requestedItemAmount,
    settings.financing_tiers,
    { requireExact: true },
  );
  const { rows } = await query(
    `SELECT id, COALESCE(NULLIF(full_name_ar, ''), NULLIF(full_name, ''), full_name_en) AS applicant_name,
            national_id, date_of_birth
       FROM members
      WHERE id = $1 AND COALESCE(is_active, true) = true`,
    [memberId],
  );
  const member = rows[0];
  if (!member) {
    throw Object.assign(new Error('Member not found'), { code: 'MEMBER_NOT_FOUND', statusCode: 404 });
  }
  const plannedRequestId = crypto.randomUUID();
  const created = await createInstanceFromApprovedTemplate({
    templateKey: 'family_financing_declaration',
    subjectType: LEGAL_SUBJECT_TYPE.LOAN_REQUEST,
    subjectId: plannedRequestId,
    amount: tier.total,
    currency: 'SAR',
    amountWordsAr: amountToArabicWords(tier.total),
    payloadSnapshot: {
      applicant: {
        name: applicantNameFromPayload(payload) || member.applicant_name,
        national_id: String(payload.national_id || member.national_id || ''),
        date_of_birth: String(payload.date_of_birth || member.date_of_birth || ''),
      },
      financing: {
        employment_type: String(payload.employment_type),
        monthly_salary: Number(payload.monthly_salary).toFixed(2),
        monthly_obligations: Number(payload.monthly_obligations).toFixed(2),
        principal: Number(tier.principal).toFixed(2),
        fee: Number(tier.fee).toFixed(2),
        total: Number(tier.total).toFixed(2),
        policy_version: FAMILY_FINANCING_POLICY_VERSION,
      },
    },
    participants: [{ memberId, role: 'beneficiary', signingOrder: 1 }],
  });
  const document = await getMemberDocument(created.instance.id, memberId);
  return {
    planned_request_id: plannedRequestId,
    legal_document: document,
    created: created.created,
  };
}

async function validateCompletedFinancingDeclaration(client, { memberId, instanceId, payload }) {
  const { rows } = await client.query(
    `SELECT i.id, i.subject_id, i.template_version, i.document_hash,
            i.payload_snapshot, i.amount, i.status,
            a.receipt_number, a.accepted_at
       FROM legal_document_instances i
       JOIN legal_document_participants p
         ON p.instance_id = i.id AND p.member_id = $2 AND p.role = 'beneficiary'
       JOIN legal_document_acceptances a
         ON a.participant_id = p.id AND a.instance_id = i.id
      WHERE i.id = $1
        AND i.template_key = 'family_financing_declaration'
        AND i.subject_type = 'loan_request'
        AND i.status = 'completed'
      FOR SHARE OF i, p, a`,
    [instanceId, memberId],
  );
  const evidence = rows[0];
  if (!evidence) {
    const error = new Error('A completed financing declaration is required');
    error.code = 'FINANCING_DECLARATION_REQUIRED';
    error.statusCode = 409;
    throw error;
  }
  const snapshot = evidence.payload_snapshot?.data || evidence.payload_snapshot || {};
  const applicant = snapshot.applicant || {};
  const financing = snapshot.financing || {};
  const matches = String(applicant.national_id || '') === String(payload.national_id || '')
    && String(applicant.date_of_birth || '').slice(0, 10) === String(payload.date_of_birth || '').slice(0, 10)
    && String(financing.employment_type || '') === String(payload.employment_type || '')
    && Number(financing.monthly_salary) === Number(payload.monthly_salary)
    && Number(financing.monthly_obligations) === Number(payload.monthly_obligations)
    && Number(financing.principal) === requestedItemAmountFromPayload(payload);
  if (!matches) {
    const error = new Error('Financing request data changed after declaration acceptance');
    error.code = 'FINANCING_DECLARATION_PAYLOAD_MISMATCH';
    error.statusCode = 409;
    throw error;
  }
  return evidence;
}

// ─── creation ─────────────────────────────────────────────────────────────────

/**
 * Insert a new loan_requests row + its initial status_history entry inside a
 * transaction. The caller separately attaches uploaded documents.
 *
 * @returns {Promise<Object>} the inserted loan_requests row
 */
export async function createLoanRequest({ memberId, payload, documents = [] }) {
  const settings = await getLoanSettings();
  const client = await getClient();

  try {
    await client.query('BEGIN');

    let legalEvidence = null;
    if (config.legalDocuments.enabled) {
      legalEvidence = await validateCompletedFinancingDeclaration(client, {
        memberId,
        instanceId: payload.legal_document_instance_id,
        payload,
      });
    }
    const requestId = legalEvidence?.subject_id || crypto.randomUUID();

    const seq = await allocateSequence({
      tableName: 'loan_requests',
      yearColumn: 'sequence_year',
      sequenceColumn: 'sequence_in_year',
      client,
    });

    // Prefer the name typed by the applicant as written on the national ID.
    // Fall back to the member profile only for older mobile builds that do not
    // send applicant_name yet.
    let applicantName = applicantNameFromPayload(payload);
    if (!applicantName) {
      const { rows: memberRows } = await client.query(
        'SELECT full_name_ar, full_name FROM members WHERE id = $1',
        [memberId]
      );
      const m = memberRows[0] || {};
      applicantName = (m.full_name_ar || m.full_name || '').trim();
    }
    const requestedItemAmount = requestedItemAmountFromPayload(payload);
    const tier = resolveFinancingTier(requestedItemAmount, settings.financing_tiers, { requireExact: true });
    const feeRate = tier.fee / tier.principal;

    const insert = await client.query(
      `INSERT INTO loan_requests (
         id, sequence_number, sequence_year, sequence_in_year,
         member_id,
         applicant_name, national_id, date_of_birth,
         employment_type,
         monthly_salary, monthly_obligations, requested_item_amount, loan_amount,
         admin_fee_rate, item_price_multiplier,
         financing_fee_amount, total_repayment_amount, financing_terms_snapshot,
         terms_accepted_at, legal_document_instance_id, legal_acceptance_receipt_number,
         status
       ) VALUES (
         $1, $2, $3, $4,
         $5,
         $6, $7, $8,
         $9,
         $10, $11, $12, $13,
         $14, $15,
         $16, $17, $18,
         $19, $20, $21,
         $22
       )
       RETURNING *`,
      [
        requestId, seq.formatted, seq.year, seq.sequenceInYear,
        memberId,
        applicantName, String(payload.national_id), payload.date_of_birth,
        String(payload.employment_type),
        Number(payload.monthly_salary), Number(payload.monthly_obligations), requestedItemAmount, tier.principal,
        feeRate, 1,
        tier.fee, tier.total, JSON.stringify(legalEvidence ? {
          policy_version: FAMILY_FINANCING_POLICY_VERSION,
          legal_document_instance_id: payload.legal_document_instance_id,
          legal_document_template_version: legalEvidence.template_version,
          legal_document_hash: legalEvidence.document_hash,
          principal: tier.principal,
          fee: tier.fee,
          total: tier.total,
          default_installment_count: Number(settings.default_installment_count || 10),
          max_installment_count: Number(settings.max_installment_count || 12),
        } : {
          policy_version: FAMILY_FINANCING_POLICY_VERSION,
          terms_version: FAMILY_FINANCING_TERMS_VERSION,
          terms_text_ar: FAMILY_FINANCING_TERMS_AR,
          principal: tier.principal,
          fee: tier.fee,
          total: tier.total,
          default_installment_count: Number(settings.default_installment_count || 10),
          max_installment_count: Number(settings.max_installment_count || 12),
        }),
        legalEvidence?.accepted_at || new Date(),
        legalEvidence ? payload.legal_document_instance_id : null,
        legalEvidence?.receipt_number || null,
        LOAN_STATUS.SUBMITTED,
      ]
    );
    const created = insert.rows[0];

    const allowedDocumentTypes = new Set([
      'id_copy',
      'salary_certificate',
      'financial_statement',
    ]);
    for (const document of documents) {
      if (!allowedDocumentTypes.has(document.document_type)) {
        const error = new Error('Unsupported loan document type');
        error.code = 'INVALID_LOAN_DOCUMENT_TYPE';
        error.statusCode = 400;
        throw error;
      }
      await client.query(
        `INSERT INTO loan_request_documents (
           loan_request_id, document_type, file_path, file_size,
           file_type, original_name, uploaded_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          created.id,
          document.document_type,
          document.file_path,
          document.file_size,
          document.file_type,
          document.original_name,
          memberId,
        ],
      );
    }

    await recordStatusChange({
      tableName: 'loan_request_status_history',
      foreignKey: 'loan_request_id',
      recordId: created.id,
      fromStatus: null,
      toStatus: LOAN_STATUS.SUBMITTED,
      changedById: memberId,
      note: 'تم إنشاء الطلب',
      client,
    });

    await client.query('COMMIT');
    notifyLoanSubmitted(created);
    return created;
  } catch (err) {
    await client.query('ROLLBACK');
    log.error('[loanService] createLoanRequest rollback', { error: err.message });
    throw err;
  } finally {
    client.release();
  }
}

// ─── transition ───────────────────────────────────────────────────────────────

/**
 * Move a request from one status to another, validating the transition is
 * allowed and writing the audit row. Pass `extraUpdates` to set additional
 * columns in the same UPDATE (e.g. reviewed_by_fund_id).
 *
 * @returns {Promise<Object>} updated loan_requests row
 */
export async function transitionStatus({
  loanId,
  toStatus,
  changedById,
  note,
  extraUpdates = {},
  allowedFrom = null,
}) {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const { rows: current } = await client.query(
      'SELECT id, status FROM loan_requests WHERE id = $1 FOR UPDATE',
      [loanId]
    );
    if (current.length === 0) {
      const e = new Error('Loan request not found');
      e.code = 'NOT_FOUND';
      throw e;
    }
    const fromStatus = current[0].status;

    const allowed = ALLOWED_TRANSITIONS[fromStatus] || [];
    // `allowedFrom` lets a caller narrow the state machine further for its
    // own audience (e.g. the institution may only decide on forwarded requests).
    const fromPermitted = !Array.isArray(allowedFrom) || allowedFrom.includes(fromStatus);
    if (!allowed.includes(toStatus) || !fromPermitted) {
      const e = new Error(`Illegal transition ${fromStatus} → ${toStatus}`);
      e.code = 'ILLEGAL_TRANSITION';
      throw e;
    }

    // Build dynamic UPDATE: set status + any extras.
    const fields = ['status = $1'];
    const params = [toStatus];
    let p = 2;
    for (const [k, v] of Object.entries(extraUpdates)) {
      fields.push(`${k} = $${p++}`);
      params.push(v);
    }
    params.push(loanId);

    const { rows: updated } = await client.query(
      `UPDATE loan_requests SET ${fields.join(', ')} WHERE id = $${p} RETURNING *`,
      params
    );

    await recordStatusChange({
      tableName: 'loan_request_status_history',
      foreignKey: 'loan_request_id',
      recordId: loanId,
      fromStatus,
      toStatus,
      changedById,
      note,
      client,
    });

    await client.query('COMMIT');

    // Push notification to the borrower — AFTER commit so we never notify on
    // a transition that ended up rolling back. dispatchStatusNotification has
    // its own try/catch so failures here never bubble up.
    await dispatchStatusNotification(updated[0], toStatus);

    return updated[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export default {
  LOAN_STATUS,
  getLoanSettings,
  checkLoanEligibility,
  validateRequestPayload,
  prepareLoanLegalDeclaration,
  createLoanRequest,
  transitionStatus,
  dispatchStatusNotification,
};
