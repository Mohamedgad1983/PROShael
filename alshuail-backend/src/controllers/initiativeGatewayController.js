/**
 * Initiative gateway session controller (member-only, protocol v2).
 *
 * Thin HTTP edge for `initiativeGatewayService.createInitiativeGatewayIntent`. It
 * enforces the member-only contract, rejects any attempt to override the payer /
 * beneficiary / member identity, validates the protocol and amount shape, then
 * returns ONLY client-safe fields. It never contacts Moyasar, never returns a
 * secret key or a raw database/provider payload, and does not implement arm,
 * verify, settlement, refund, reversal or notifications (later slices).
 */

import { log } from '../utils/logger.js';
import { getMoyasarPublicCheckoutConfig } from '../services/moyasarService.js';
import {
  GATEWAY_PROTOCOL_VERSION,
  createInitiativeGatewayIntent,
} from '../services/initiativeGatewayService.js';

// Every spelling a client might use to try to pay/benefit on behalf of another
// member. Presence of ANY of these as an own body property (even a null value)
// is rejected — the identity is always the authenticated JWT member.
const FORBIDDEN_IDENTITY_KEYS = Object.freeze([
  'payer_id',
  'payerId',
  'member_id',
  'memberId',
  'beneficiary_id',
  'beneficiaryId',
]);

// Stable machine code -> HTTP status. Anything not listed is an unexpected error
// and is mapped to a sanitized 500 without surfacing its detail.
const ERROR_STATUS_BY_CODE = Object.freeze({
  PAYMENT_PROTOCOL_UPGRADE_REQUIRED: 426,
  INVALID_GATEWAY_AMOUNT: 400,
  IDENTITY_OVERRIDE_FORBIDDEN: 400,
  CONTRIBUTION_AMOUNT_BELOW_MIN: 400,
  CONTRIBUTION_AMOUNT_ABOVE_MAX: 400,
  MEMBER_NOT_FOUND: 403,
  INITIATIVE_NOT_FOUND: 404,
  INITIATIVE_NOT_ACTIVE: 409,
  INITIATIVE_EXPIRED: 409,
  PAYMENT_INTENT_IN_PROGRESS: 409,
  INITIATIVE_GATEWAY_DISABLED: 503,
  PAYMENT_GATEWAY_DISABLED: 503,
  PAYMENT_GATEWAY_CURRENCY_UNSUPPORTED: 503,
  PAYMENT_GATEWAY_WEBHOOK_NOT_CONFIGURED: 503,
  PAYMENT_GATEWAY_RECONCILIATION_DISABLED: 503,
  INITIATIVE_GATEWAY_SCHEMA_NOT_READY: 503,
  INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED: 503,
});

/**
 * Enforce EXACTLY `req.user.role === 'member'`. The shared role helpers admit
 * super_admin (and would let an admin through), so this dedicated guard is
 * required for a strictly member-only financial action.
 */
export const requireExactMember = (req, res, next) => {
  if (!req.user || req.user.role !== 'member') {
    return res.status(403).json({
      success: false,
      code: 'MEMBER_ONLY',
      error: 'هذا الإجراء متاح لأعضاء الصندوق فقط',
    });
  }
  return next();
};

function handleError(res, error) {
  const status = ERROR_STATUS_BY_CODE[error?.code];
  if (!status) {
    log.error('[initiative-gateway] session creation failed', {
      code: error?.code,
      error: error?.message,
    });
    return res.status(500).json({
      success: false,
      error: 'تعذر بدء عملية الدفع للمبادرة الآن، يرجى المحاولة مرة أخرى',
    });
  }
  const payload = { success: false, code: error.code, error: error.message };
  if (error.code === 'PAYMENT_PROTOCOL_UPGRADE_REQUIRED') {
    payload.required_protocol_version = GATEWAY_PROTOCOL_VERSION;
  }
  return res.status(status).json(payload);
}

/**
 * POST /api/initiatives/:initiativeId/gateway-session
 * Prepare (or reuse) a member's protocol-v2 Moyasar initiative intent.
 */
export const createInitiativeGatewaySession = async (req, res) => {
  try {
    const body = req.body || {};

    // Reject (never silently ignore) any client-supplied identity override.
    const overrideKey = FORBIDDEN_IDENTITY_KEYS.find((key) =>
      Object.prototype.hasOwnProperty.call(body, key));
    if (overrideKey) {
      return res.status(400).json({
        success: false,
        code: 'IDENTITY_OVERRIDE_FORBIDDEN',
        error: 'لا يمكن تحديد هوية الدافع أو المستفيد يدوياً',
      });
    }

    // Protocol authority: exactly v2, otherwise instruct the client to upgrade.
    if (Number(body.protocol_version) !== GATEWAY_PROTOCOL_VERSION) {
      return res.status(426).json({
        success: false,
        code: 'PAYMENT_PROTOCOL_UPGRADE_REQUIRED',
        error: 'يلزم تحديث التطبيق قبل استخدام بوابة الدفع للمبادرات',
        required_protocol_version: GATEWAY_PROTOCOL_VERSION,
      });
    }

    // Amount authority: an exact positive safe integer minor unit. A float, a
    // string, zero or a negative is rejected before any work is done.
    const amountMinor = body.amount_minor;
    if (typeof amountMinor !== 'number' || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_GATEWAY_AMOUNT',
        error: 'قيمة المبلغ غير صالحة',
      });
    }

    const { payment, reused } = await createInitiativeGatewayIntent({
      initiativeId: req.params.initiativeId,
      memberId: req.user.id,
      amountMinor,
      protocolVersion: body.protocol_version,
    });

    const checkout = getMoyasarPublicCheckoutConfig();
    return res.status(reused ? 200 : 201).json({
      success: true,
      data: {
        payment_id: payment.id,
        gateway_session_id: payment.gateway_payment_id,
        provider: checkout.provider,
        publishable_key: checkout.publishableKey,
        amount_minor: Number(payment.gateway_amount_minor),
        currency: payment.gateway_currency || checkout.currency,
        status: payment.status,
        protocol_version: GATEWAY_PROTOCOL_VERSION,
        reused,
        checkout_url: null,
        description: 'Al-Shuail family initiative contribution',
        description_ar: 'مساهمة في مبادرة عائلية',
      },
    });
  } catch (error) {
    return handleError(res, error);
  }
};

export default {
  requireExactMember,
  createInitiativeGatewaySession,
};
