import { randomUUID } from 'node:crypto';
import { getClient, query } from './database.js';
import { sanitizeMoyasarPaymentEvidence } from './moyasarService.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVIDENCE_SOURCES = new Set(['webhook', 'reconciliation', 'provider_api']);
const TERMINAL_EVIDENCE = Object.freeze({
  refunded: Object.freeze({
    reversalKind: 'refund',
    paymentStatus: 'refunded',
    failureReason: 'INITIATIVE_PROVIDER_FULL_REFUND',
  }),
  voided: Object.freeze({
    reversalKind: 'void',
    paymentStatus: 'cancelled',
    failureReason: 'INITIATIVE_PROVIDER_FULL_VOID',
  }),
});

function reversalError(message, code, statusCode = 409) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function canonicalText(value) {
  return String(value || '').trim();
}

function canonicalLower(value) {
  return canonicalText(value).toLowerCase();
}

function canonicalUpper(value) {
  return canonicalText(value).toUpperCase();
}

function moneyCents(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) : Number.NaN;
}

function normalizeTerminalEvidence({ gatewayPaymentId, gatewayResponse, sanitizeEvidence }) {
  if (!gatewayResponse || typeof gatewayResponse !== 'object' || Array.isArray(gatewayResponse)) {
    throw reversalError(
      'نتيجة مزود الدفع الموثقة مطلوبة لعكس مساهمة المبادرة',
      'INITIATIVE_REVERSAL_EVIDENCE_REQUIRED',
    );
  }
  const providerResponse = sanitizeEvidence(gatewayResponse);
  const gatewayId = canonicalText(gatewayPaymentId);
  const responseId = canonicalText(providerResponse.id);
  const responseGivenId = providerResponse.given_id === null
    || providerResponse.given_id === undefined
    ? null
    : canonicalText(providerResponse.given_id);
  const providerStatus = canonicalLower(providerResponse.status);
  const terminal = TERMINAL_EVIDENCE[providerStatus];
  const amountMinor = Number(providerResponse.amount);
  const currency = canonicalUpper(providerResponse.currency);

  if (!gatewayId || responseId !== gatewayId || (responseGivenId !== null && responseGivenId !== gatewayId)) {
    throw reversalError(
      'هوية نتيجة مزود الدفع لا تطابق دفعة المبادرة',
      'INITIATIVE_REVERSAL_IDENTITY_MISMATCH',
    );
  }
  if (!terminal) {
    throw reversalError(
      'عكس مساهمة المبادرة يتطلب حالة refunded أو voided موثقة',
      'INITIATIVE_REVERSAL_NOT_TERMINAL',
    );
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || currency !== 'SAR') {
    throw reversalError(
      'مبلغ أو عملة دليل عكس مساهمة المبادرة غير صالح',
      'INITIATIVE_REVERSAL_EVIDENCE_INVALID',
    );
  }
  if (
    providerStatus === 'refunded'
    && (
      !Number.isSafeInteger(Number(providerResponse.refunded))
      || Number(providerResponse.refunded) !== amountMinor
      || !canonicalText(providerResponse.refunded_at)
    )
  ) {
    const error = reversalError(
      'الاسترداد الجزئي أو غير المؤرخ يتطلب مراجعة مالية',
      'INITIATIVE_PARTIAL_REFUND_REQUIRES_REVIEW',
    );
    error.reviewRequired = true;
    error.reviewReason = 'gateway_financial_exception';
    throw error;
  }
  if (
    providerStatus === 'voided'
    && (
      !Number.isSafeInteger(Number(providerResponse.captured))
      || Number(providerResponse.captured) !== amountMinor
      || !canonicalText(providerResponse.voided_at)
    )
  ) {
    const error = reversalError(
      'دليل الإلغاء لا يثبت عكس المبلغ المحصل بالكامل',
      'INITIATIVE_VOID_EVIDENCE_INVALID',
    );
    error.reviewRequired = true;
    error.reviewReason = 'gateway_financial_exception';
    throw error;
  }

  return {
    gatewayId,
    providerStatus,
    amountMinor,
    currency,
    providerResponse,
    ...terminal,
  };
}

function assertPaymentIdentity(payment, provider, evidence) {
  const expectedMinor = Number(payment?.gateway_amount_minor ?? moneyCents(payment?.amount));
  if (
    canonicalLower(payment?.gateway_provider) !== provider
    || canonicalText(payment?.gateway_payment_id) !== evidence.gatewayId
    || String(payment?.category || '') !== 'initiative'
    || !payment?.initiative_id
    || payment?.financing_plan_id !== null
    || String(payment?.payer_id || '') !== String(payment?.beneficiary_id || '')
    || evidence.amountMinor !== expectedMinor
    || evidence.amountMinor !== moneyCents(payment?.amount)
    || canonicalUpper(payment?.gateway_currency) !== evidence.currency
  ) {
    throw reversalError(
      'دليل العكس لا يطابق هوية ومبلغ وعملة دفعة المبادرة',
      'INITIATIVE_REVERSAL_PAYMENT_MISMATCH',
    );
  }
}

function isExactDonation(donation, payment, evidence) {
  return Boolean(donation)
    && String(donation.payment_id) === String(payment.id)
    && String(donation.initiative_id) === String(payment.initiative_id)
    && String(donation.member_id) === String(payment.payer_id)
    && canonicalLower(donation.settlement_channel) === 'gateway'
    && canonicalLower(donation.status) === 'confirmed'
    && canonicalLower(donation.payment_method) === 'moyasar'
    && moneyCents(donation.amount) === evidence.amountMinor;
}

function isSameReversal(reversal, payment, donation, evidence, provider) {
  return Boolean(reversal)
    && String(reversal.donation_id) === String(donation.id)
    && String(reversal.payment_id) === String(payment.id)
    && String(reversal.initiative_id) === String(payment.initiative_id)
    && String(reversal.member_id) === String(payment.payer_id)
    && canonicalLower(reversal.reversal_kind) === evidence.reversalKind
    && canonicalLower(reversal.target_payment_status) === evidence.paymentStatus
    && canonicalLower(reversal.gateway_provider) === provider
    && canonicalText(reversal.gateway_payment_id) === evidence.gatewayId
    && canonicalLower(reversal.provider_status) === evidence.providerStatus
    && Number(reversal.amount_minor) === evidence.amountMinor
    && canonicalUpper(reversal.currency) === evidence.currency;
}

async function safeRollback(client) {
  try {
    await client.query('ROLLBACK');
  } catch {
    // Preserve the original financial error.
  }
}

/**
 * Append one immutable exact-full provider reversal and move its paid initiative
 * payment to the matching terminal state in the same transaction. The original
 * donation is never edited or deleted; the D02 net-total trigger subtracts the
 * append-only reversal ledger.
 */
export async function reverseSettledInitiativePayment(input, deps = {}) {
  const {
    paymentId,
    gatewayPaymentId,
    gatewayProvider = 'moyasar',
    gatewayResponse,
    evidenceSource = 'reconciliation',
    reversedById = null,
  } = input || {};
  const {
    getClient: acquireClient = getClient,
    query: runQuery = query,
    sanitizeEvidence = sanitizeMoyasarPaymentEvidence,
    generateId = randomUUID,
  } = deps;
  const localPaymentId = canonicalText(paymentId);
  const provider = canonicalLower(gatewayProvider);
  const source = canonicalLower(evidenceSource);

  if (!UUID_PATTERN.test(localPaymentId)) {
    throw reversalError(
      'معرف دفعة المبادرة غير صالح',
      'INVALID_INITIATIVE_PAYMENT_ID',
      400,
    );
  }
  if (provider !== 'moyasar') {
    throw reversalError('مزود الدفع غير صالح', 'INVALID_GATEWAY_PROVIDER', 400);
  }
  if (!EVIDENCE_SOURCES.has(source)) {
    throw reversalError('مصدر دليل العكس غير صالح', 'INVALID_REVERSAL_EVIDENCE_SOURCE', 400);
  }
  const evidence = normalizeTerminalEvidence({
    gatewayPaymentId,
    gatewayResponse,
    sanitizeEvidence,
  });

  const { rows: pointerRows } = await runQuery(
    `SELECT initiative_id
       FROM payments
      WHERE id = $1
        AND category = 'initiative'
        AND initiative_id IS NOT NULL
        AND financing_plan_id IS NULL`,
    [localPaymentId],
  );
  const initiativeId = pointerRows[0]?.initiative_id;
  if (!initiativeId) {
    throw reversalError(
      'دفعة المبادرة غير موجودة',
      'INITIATIVE_PAYMENT_NOT_FOUND',
      404,
    );
  }

  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    const { rows: initiativeRows } = await client.query(
      'SELECT id FROM initiatives WHERE id = $1 FOR UPDATE',
      [initiativeId],
    );
    if (!initiativeRows[0]) {
      throw reversalError('المبادرة غير موجودة', 'INITIATIVE_NOT_FOUND', 404);
    }

    const { rows: paymentRows } = await client.query(
      'SELECT * FROM payments WHERE id = $1 FOR UPDATE',
      [localPaymentId],
    );
    const payment = paymentRows[0] || null;
    if (!payment) {
      throw reversalError('دفعة المبادرة غير موجودة', 'INITIATIVE_PAYMENT_NOT_FOUND', 404);
    }
    assertPaymentIdentity(payment, provider, evidence);
    if (String(payment.initiative_id) !== String(initiativeRows[0].id)) {
      throw reversalError(
        'هوية المبادرة لا تطابق الدفعة',
        'INITIATIVE_REVERSAL_PAYMENT_MISMATCH',
      );
    }

    const { rows: donationRows } = await client.query(
      'SELECT * FROM initiative_donations WHERE payment_id = $1 FOR UPDATE',
      [localPaymentId],
    );
    const donation = donationRows[0] || null;
    if (!isExactDonation(donation, payment, evidence)) {
      throw reversalError(
        'مساهمة المبادرة الأصلية لا تطابق الدفعة',
        'INITIATIVE_REVERSAL_DONATION_MISMATCH',
      );
    }

    const { rows: reversalRows } = await client.query(
      'SELECT * FROM initiative_donation_reversals WHERE payment_id = $1',
      [localPaymentId],
    );
    const existingReversal = reversalRows[0] || null;
    if (existingReversal) {
      if (
        !isSameReversal(existingReversal, payment, donation, evidence, provider)
        || payment.status !== evidence.paymentStatus
      ) {
        throw reversalError(
          'يوجد عكس مختلف لهذه الدفعة ويتطلب مراجعة مالية',
          'INITIATIVE_REVERSAL_CONFLICT',
        );
      }
      await client.query('COMMIT');
      return {
        payment,
        donation,
        reversal: existingReversal,
        idempotentReplay: true,
      };
    }

    if (payment.status !== 'paid') {
      throw reversalError(
        'يمكن عكس دفعة مبادرة مسددة فقط',
        'INITIATIVE_PAYMENT_NOT_REVERSIBLE',
      );
    }

    const verifiedAt = new Date().toISOString();
    const idempotencyKey = `initiative-payment:${localPaymentId}:provider-reversal`;
    const { rows: insertedReversalRows } = await client.query(
      `INSERT INTO initiative_donation_reversals (
         id, donation_id, payment_id, initiative_id, member_id,
         reversal_kind, target_payment_status,
         gateway_provider, gateway_payment_id, provider_status,
         amount_minor, currency, provider_response, provider_verified_at,
         evidence_source, reversed_by_id, idempotency_key
       ) VALUES (
         $1::uuid, $2, $3, $4, $5,
         $6, $7,
         $8, $9, $10,
         $11, $12, $13::jsonb, $14,
         $15, $16, $17
       ) RETURNING *`,
      [
        generateId(),
        donation.id,
        payment.id,
        payment.initiative_id,
        payment.payer_id,
        evidence.reversalKind,
        evidence.paymentStatus,
        provider,
        evidence.gatewayId,
        evidence.providerStatus,
        evidence.amountMinor,
        evidence.currency,
        JSON.stringify(evidence.providerResponse),
        verifiedAt,
        source,
        reversedById || null,
        idempotencyKey,
      ],
    );
    const reversal = insertedReversalRows[0];

    const { rows: updatedPaymentRows } = await client.query(
      `UPDATE payments
          SET status = $1,
              gateway_status = $2,
              gateway_failure_reason = $3,
              gateway_response = $4::jsonb,
              gateway_verified_at = $5,
              updated_at = NOW()
        WHERE id = $6
          AND status = 'paid'
        RETURNING *`,
      [
        evidence.paymentStatus,
        evidence.providerStatus,
        evidence.failureReason,
        JSON.stringify(evidence.providerResponse),
        verifiedAt,
        payment.id,
      ],
    );
    const updatedPayment = updatedPaymentRows[0] || null;
    if (!updatedPayment) {
      throw reversalError(
        'تعذر تثبيت الحالة النهائية لعكس دفعة المبادرة',
        'INITIATIVE_REVERSAL_PAYMENT_UPDATE_FAILED',
      );
    }

    await client.query('COMMIT');
    return {
      payment: updatedPayment,
      donation,
      reversal,
      idempotentReplay: false,
    };
  } catch (error) {
    await safeRollback(client);
    throw error;
  } finally {
    client.release();
  }
}

export default { reverseSettledInitiativePayment };
