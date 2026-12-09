/**
 * Initiative gateway session creator (member-only, fail-closed, protocol v2).
 *
 * This is backlog slice PAYBE-02..05: a single focused service that PREPARES one
 * canonical Moyasar protocol-v2 initiative contribution intent in the local
 * `payments` table. It never contacts Moyasar. The same module also owns the
 * protocol-v2 arm boundary and the atomic provider-capture settlement so the
 * initiative -> payment lock order and the exact payment<->donation identity are
 * enforced in one place. Reconciliation refunds/reversals and notification
 * delivery remain separate lifecycle slices.
 *
 * Every financial identity is server-owned: the payer and beneficiary are always
 * the authenticated JWT member, the provider is always Moyasar, the currency is
 * always SAR and the amount authority is the exact positive integer `amount_minor`
 * (never a floating-point client `amount`). The manual bank-transfer contribution
 * path (`initiativesController.addContribution`, which writes `initiative_donations`)
 * is a different table and is intentionally left untouched.
 *
 * Fail-closed gates, in order, BEFORE any row is written:
 *   1. protocol must be exactly 2,
 *   2. the initiative feature flag + shared iOS gateway enablement + the D02
 *      additive schema + the shared operational gateway readiness must all be
 *      ready (composed via the readiness probe -> rollout contract),
 *   3. the global Moyasar checkout prerequisites must hold — settlement currency
 *      exactly SAR, a configured webhook secret, and periodic reconciliation
 *      enabled — mirroring the subscription controller so a new intent is never
 *      prepared when settlement/confirmation cannot be resolved safely,
 *   4. the server checkout identity must resolve to exactly moyasar/SAR,
 *   5. `amount_minor` must be an exact positive safe integer.
 * Only then is a transaction opened. The lock order is ALWAYS initiative -> open
 * payment, and only the canonical `initiatives` table is payable (never the legacy
 * `activities` table). At most one open protocol-v2 intent may exist per
 * (payer, initiative). A brand-new intent, and reuse of a merely prepared one,
 * must satisfy the current mutable initiative state (active/not expired/within
 * bounds); a genuinely ARMED intent (provider submission already started) is
 * reused even after the initiative closes or its bounds change, so submitted money
 * is never stranded. Any incompatible open intent is a deterministic 409, and the
 * D02 unique-race is resolved deterministically.
 */

import { randomUUID } from 'node:crypto';
import { config } from '../config/env.js';
import { query, getClient } from './database.js';
import { log } from '../utils/logger.js';
import {
  getMoyasarPublicCheckoutConfig,
  sanitizeMoyasarPaymentEvidence,
} from './moyasarService.js';
import { getInitiativeGatewayOperationalReadiness } from './initiativeGatewayReadiness.js';
import { getInitiativeGatewayReadiness } from './rolloutReadiness.js';
import {
  enqueueInitiativeContributorAnnouncement,
  enqueueInitiativeSettlementNotification,
} from './notificationOutboxService.js';

export const GATEWAY_PROTOCOL_VERSION = 2;
const GATEWAY_PREPARED_STATUS = 'prepared_v2';
const GATEWAY_SUBMITTED_STATUS = 'submission_started';
const INITIATIVE_CATEGORY = 'initiative';
const MOYASAR_PROVIDER = 'moyasar';
const SAR_CURRENCY = 'SAR';
// Only these open lifecycle states may be reused. `prepared_v2` is a freshly
// prepared intent; `submission_started` is one the client already began (but did
// not settle). Neither is mutated by this slice.
const OPEN_PAYMENT_STATUSES = Object.freeze(['pending', 'pending_verification']);
const PERMITTED_OPEN_GATEWAY_STATES = Object.freeze([GATEWAY_PREPARED_STATUS, 'submission_started']);
// The D02 partial-unique index that guarantees one open intent per (payer, initiative).
const OPEN_INTENT_UNIQUE_CONSTRAINT = 'uq_initiative_one_open_gateway_intent_per_payer';
// Preserve the current manual contribution defaults ONLY when a stored bound is
// null/absent. A stored bound (including 0) is authoritative.
const DEFAULT_MIN_CONTRIBUTION_MAJOR = 50;
const DEFAULT_MAX_CONTRIBUTION_MAJOR = 50_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DETERMINISTIC_CREDIT_FAILURE_CODES = new Set([
  '23502',
  '23503',
  '23505',
  '23514',
  '22P02',
  '22003',
  'INITIATIVE_DONATION_EVIDENCE_MISMATCH',
]);

// Neutral, server-owned description stored on the intent. No Apple Pay legal
// button classification and no donation/nonprofit claim is implied.
const NEUTRAL_DESCRIPTION_AR = 'مساهمة في مبادرة عائلية';

export const INITIATIVE_GATEWAY_CODES = Object.freeze({
  PROTOCOL_UPGRADE_REQUIRED: 'PAYMENT_PROTOCOL_UPGRADE_REQUIRED',
  INVALID_AMOUNT: 'INVALID_GATEWAY_AMOUNT',
  GATEWAY_DISABLED: 'PAYMENT_GATEWAY_DISABLED',
  INITIATIVE_NOT_FOUND: 'INITIATIVE_NOT_FOUND',
  INITIATIVE_NOT_ACTIVE: 'INITIATIVE_NOT_ACTIVE',
  INITIATIVE_EXPIRED: 'INITIATIVE_EXPIRED',
  AMOUNT_BELOW_MIN: 'CONTRIBUTION_AMOUNT_BELOW_MIN',
  AMOUNT_ABOVE_MAX: 'CONTRIBUTION_AMOUNT_ABOVE_MAX',
  MEMBER_NOT_FOUND: 'MEMBER_NOT_FOUND',
  INTENT_IN_PROGRESS: 'PAYMENT_INTENT_IN_PROGRESS',
  PAYMENT_NOT_FOUND: 'INITIATIVE_GATEWAY_PAYMENT_NOT_FOUND',
  PAYMENT_IDENTITY_MISMATCH: 'INITIATIVE_GATEWAY_PAYMENT_IDENTITY_MISMATCH',
  PAYMENT_NOT_PREPARED: 'PAYMENT_SESSION_NOT_PREPARED',
  SUBMISSION_NOT_STARTED: 'GATEWAY_SUBMISSION_NOT_STARTED',
  PROVIDER_CAPTURE_INVALID: 'INITIATIVE_PROVIDER_CAPTURE_INVALID',
  DONATION_EVIDENCE_MISMATCH: 'INITIATIVE_DONATION_EVIDENCE_MISMATCH',
});

function serviceError(message, code, statusCode) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function moneyCents(value) {
  return Math.round(Number(value) * 100);
}

// An integer number of minor units divided by 100 is always exact to two decimal
// places; `toFixed(2)` gives pg an unambiguous NUMERIC literal with no float drift.
function minorToMajorString(amountMinor) {
  return (amountMinor / 100).toFixed(2);
}

function isExactPositiveSafeInteger(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function boundMajorOrDefault(value, fallbackMajor) {
  if (value === null || value === undefined || value === '') {
    return fallbackMajor;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallbackMajor;
}

function generateReference() {
  const stamp = Date.now().toString(36).toUpperCase();
  const random = randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  return `INIT-${stamp}-${random}`;
}

async function safeRollback(client) {
  try {
    await client.query('ROLLBACK');
  } catch (rollbackError) {
    log.warn('[initiative-gateway] rollback failed', { error: rollbackError.message });
  }
}

/**
 * Compose the initiative-specific operational readiness probe with the pure
 * rollout contract. Fails closed: a thrown/empty probe is treated as all-false
 * evidence, and reading readiness never enables or mutates any flag.
 */
async function assertInitiativeGatewayReady(getOperationalReadiness, evaluateRolloutReadiness) {
  let operational;
  try {
    operational = await getOperationalReadiness();
  } catch {
    operational = null;
  }
  const evidence = operational && typeof operational === 'object' && operational.evidence
    ? operational.evidence
    : { initiativeSchemaReady: false, gatewayOperationalReady: false };
  const rollout = evaluateRolloutReadiness(evidence);
  if (!rollout || rollout.ready !== true) {
    throw serviceError(
      rollout?.message || 'بوابة الدفع للمبادرات غير جاهزة حالياً',
      rollout?.code || 'INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED',
      503,
    );
  }
}

/**
 * Resolve the server-owned gateway identity from the public checkout helper and
 * assert it is exactly moyasar/SAR. This is the ONLY source of provider/currency;
 * a client can never influence it.
 */
function resolveServerGatewayIdentity(getCheckoutConfig) {
  const checkout = getCheckoutConfig() || {};
  const provider = String(checkout.provider || '').trim().toLowerCase();
  const currency = String(checkout.currency || '').trim().toUpperCase();
  if (provider !== MOYASAR_PROVIDER || currency !== SAR_CURRENCY) {
    throw serviceError(
      'بوابة الدفع الإلكتروني غير مفعلة حالياً',
      INITIATIVE_GATEWAY_CODES.GATEWAY_DISABLED,
      503,
    );
  }
  return { provider, currency, publishableKey: checkout.publishableKey };
}

/**
 * Assert the global Moyasar checkout prerequisites that the initiative readiness
 * composition does not cover: settlement currency exactly SAR, a configured
 * webhook secret, and periodic reconciliation enabled. These mirror the
 * subscription controller's fail-closed checks (and reuse the same stable codes)
 * so a new initiative intent can never be prepared when settlement/confirmation
 * cannot be resolved safely. Read-only: it never mutates config and never places
 * a secret value into the thrown error.
 */
function assertGlobalCheckoutPrerequisites(getGatewayConfig) {
  const gateway = getGatewayConfig() || {};
  if (String(gateway.currency || '').trim().toUpperCase() !== SAR_CURRENCY) {
    throw serviceError('عملة بوابة الدفع غير مدعومة', 'PAYMENT_GATEWAY_CURRENCY_UNSUPPORTED', 503);
  }
  if (!String(gateway.moyasar?.webhookSecret || '').trim()) {
    throw serviceError(
      'إعدادات تأكيد الدفع الإلكتروني غير مكتملة',
      'PAYMENT_GATEWAY_WEBHOOK_NOT_CONFIGURED',
      503,
    );
  }
  if (gateway.reconciliationEnabled !== true) {
    throw serviceError(
      'خدمة المصالحة المالية الدورية غير مفعلة',
      'PAYMENT_GATEWAY_RECONCILIATION_DISABLED',
      503,
    );
  }
}

/**
 * True only when an existing open row is an EXACTLY compatible protocol-v2
 * initiative intent for this member+initiative+amount. Any financial-identity
 * difference makes it non-reusable (the caller then returns 409).
 */
function isExactlyCompatibleOpenIntent(row, ctx) {
  if (!row) {
    return false;
  }
  const provider = String(row.gateway_provider || '').trim().toLowerCase();
  const currency = String(row.gateway_currency || '').trim().toUpperCase();
  const localId = row.id === null || row.id === undefined ? '' : String(row.id).trim();
  const gatewayId = row.gateway_payment_id === null || row.gateway_payment_id === undefined
    ? ''
    : String(row.gateway_payment_id).trim();

  return String(row.category) === INITIATIVE_CATEGORY
    && (row.financing_plan_id === null || row.financing_plan_id === undefined)
    && String(row.payer_id) === String(ctx.memberId)
    && String(row.beneficiary_id) === String(ctx.memberId)
    && String(row.initiative_id) === String(ctx.initiativeId)
    && provider === MOYASAR_PROVIDER
    && currency === SAR_CURRENCY
    && Number(row.gateway_amount_minor) === ctx.amountMinor
    && moneyCents(row.amount) === ctx.amountMinor
    && Number(row.gateway_protocol_version) === GATEWAY_PROTOCOL_VERSION
    && UUID_PATTERN.test(localId)
    && gatewayId !== '' && gatewayId === localId
    && OPEN_PAYMENT_STATUSES.includes(String(row.status))
    && PERMITTED_OPEN_GATEWAY_STATES.includes(String(row.gateway_status));
}

const INTENT_IN_PROGRESS_MESSAGE =
  'توجد عملية دفع معلقة لهذه المبادرة؛ أكملها أو ألغها قبل بدء عملية أخرى';

/**
 * Genuinely armed: the client already marked provider submission started AND the
 * protocol-v2 schema's required `gateway_submission_started_at` evidence is present.
 * Such provider-submitted money must survive a later initiative closure or bound
 * change. A `submission_started` row WITHOUT that timestamp is inconsistent and is
 * never treated as armed (so it cannot smuggle reuse past the mutable checks).
 */
function isArmedOpenIntent(row) {
  const startedAt = row.gateway_submission_started_at;
  const hasStartedEvidence = startedAt !== null && startedAt !== undefined
    && String(startedAt).trim() !== '';
  return String(row.status) === 'pending_verification'
    && String(row.gateway_status) === 'submission_started'
    && hasStartedEvidence;
}

// A merely prepared intent has not been submitted to the provider yet, so it must
// still satisfy the current mutable initiative state before it may be reused.
function isPreparedOpenIntent(row) {
  return String(row.status) === 'pending'
    && String(row.gateway_status) === GATEWAY_PREPARED_STATUS;
}

function hasSubmissionEvidence(row) {
  return String(row?.status || '') === 'pending_verification'
    && String(row?.gateway_status || '') === GATEWAY_SUBMITTED_STATUS
    && Boolean(String(row?.gateway_submission_started_at || '').trim());
}

function assertCanonicalInitiativePayment(row, {
  paymentId,
  memberId = null,
  gatewayPaymentId,
} = {}) {
  const localId = String(row?.id || '').trim();
  const storedGatewayId = String(row?.gateway_payment_id || '').trim();
  const payerId = String(row?.payer_id || '').trim();
  const beneficiaryId = String(row?.beneficiary_id || '').trim();
  const amountMinor = Number(row?.gateway_amount_minor);
  const amountMatches = Number.isSafeInteger(amountMinor)
    && amountMinor > 0
    && moneyCents(row?.amount) === amountMinor;
  const canonical = localId === String(paymentId || '').trim()
    && storedGatewayId === String(gatewayPaymentId || '').trim()
    && storedGatewayId === localId
    && String(row?.category || '') === INITIATIVE_CATEGORY
    && Boolean(String(row?.initiative_id || '').trim())
    && (row?.financing_plan_id === null || row?.financing_plan_id === undefined)
    && String(row?.gateway_provider || '').trim().toLowerCase() === MOYASAR_PROVIDER
    && String(row?.gateway_currency || '').trim().toUpperCase() === SAR_CURRENCY
    && Number(row?.gateway_protocol_version) === GATEWAY_PROTOCOL_VERSION
    && amountMatches
    && payerId !== ''
    && beneficiaryId === payerId;
  const owned = memberId === null
    || (payerId === String(memberId).trim() && beneficiaryId === String(memberId).trim());

  if (!canonical || !owned) {
    throw serviceError(
      'هوية دفعة المبادرة غير مطابقة',
      INITIATIVE_GATEWAY_CODES.PAYMENT_IDENTITY_MISMATCH,
      409,
    );
  }
  return { amountMinor, initiativeId: String(row.initiative_id), payerId };
}

function assertExactProviderCapture(row, gatewayResponse, gatewayPaymentId) {
  const { amountMinor } = assertCanonicalInitiativePayment(row, {
    paymentId: row?.id,
    gatewayPaymentId,
  });
  const providerStatus = String(gatewayResponse?.status || '').trim().toLowerCase();
  const providerId = String(gatewayResponse?.id || '').trim();
  const providerGivenId = gatewayResponse?.given_id === null
    || gatewayResponse?.given_id === undefined
    ? null
    : String(gatewayResponse.given_id).trim();
  const providerAmount = Number(gatewayResponse?.amount);
  const providerCurrency = String(gatewayResponse?.currency || '').trim().toUpperCase();
  const exactCapturedStatus = providerStatus === 'paid'
    || (
      providerStatus === 'captured'
      && Number.isSafeInteger(Number(gatewayResponse?.captured))
      && Number(gatewayResponse.captured) === amountMinor
    );

  if (
    !exactCapturedStatus
    || providerId !== String(gatewayPaymentId)
    || (providerGivenId !== null && providerGivenId !== String(gatewayPaymentId))
    || !Number.isSafeInteger(providerAmount)
    || providerAmount !== amountMinor
    || providerCurrency !== SAR_CURRENCY
  ) {
    throw serviceError(
      'إثبات تحصيل بوابة الدفع غير مطابق لدفعة المبادرة',
      INITIATIVE_GATEWAY_CODES.PROVIDER_CAPTURE_INVALID,
      409,
    );
  }
  return { amountMinor, providerStatus };
}

function isExactGatewayDonation(donation, payment) {
  return Boolean(donation)
    && String(donation.payment_id || '') === String(payment.id)
    && String(donation.initiative_id || '') === String(payment.initiative_id)
    && String(donation.member_id || '') === String(payment.payer_id)
    && moneyCents(donation.amount) === Number(payment.gateway_amount_minor)
    && String(donation.payment_method || '').trim().toLowerCase() === MOYASAR_PROVIDER
    && String(donation.status || '').trim().toLowerCase() === 'confirmed'
    && String(donation.settlement_channel || '').trim().toLowerCase() === 'gateway'
    && (donation.receipt_document_id === null || donation.receipt_document_id === undefined)
    && (donation.approved_by === null || donation.approved_by === undefined)
    && (donation.approval_date === null || donation.approval_date === undefined);
}

/**
 * Enforce the mutable initiative preconditions (active, not expired, amount within
 * min/max) that apply to a brand-new intent and to reuse of a merely prepared one.
 * A genuinely armed intent deliberately bypasses these so submitted money is never
 * stranded by a later closure or bound change.
 */
function assertInitiativeAcceptsContribution(initiative, amountMinor, now) {
  if (String(initiative.status) !== 'active') {
    throw serviceError('المبادرة غير نشطة حالياً', INITIATIVE_GATEWAY_CODES.INITIATIVE_NOT_ACTIVE, 409);
  }
  if (initiative.end_date && new Date(initiative.end_date).getTime() < now().getTime()) {
    throw serviceError(
      'انتهت فترة المساهمة في هذه المبادرة',
      INITIATIVE_GATEWAY_CODES.INITIATIVE_EXPIRED,
      409,
    );
  }
  const minMajor = boundMajorOrDefault(initiative.min_contribution, DEFAULT_MIN_CONTRIBUTION_MAJOR);
  const maxMajor = boundMajorOrDefault(initiative.max_contribution, DEFAULT_MAX_CONTRIBUTION_MAJOR);
  if (amountMinor < moneyCents(minMajor)) {
    throw serviceError(
      `الحد الأدنى للمساهمة هو ${minMajor} ريال`,
      INITIATIVE_GATEWAY_CODES.AMOUNT_BELOW_MIN,
      400,
    );
  }
  if (amountMinor > moneyCents(maxMajor)) {
    throw serviceError(
      `الحد الأقصى للمساهمة هو ${maxMajor} ريال`,
      INITIATIVE_GATEWAY_CODES.AMOUNT_ABOVE_MAX,
      400,
    );
  }
}

const OPEN_INTENT_LOOKUP_SQL = `
  SELECT *
    FROM payments
   WHERE payer_id = $1
     AND initiative_id = $2
     AND financing_plan_id IS NULL
     AND category = 'initiative'
     AND LOWER(BTRIM(gateway_provider)) = 'moyasar'
     AND gateway_protocol_version = 2
     AND status = ANY($3::text[])
   ORDER BY created_at DESC
   LIMIT 1`;

/**
 * Prepare (or reuse) one canonical protocol-v2 Moyasar initiative gateway intent
 * for the authenticated member. Dependencies are injected so the transactional
 * flow is trivially unit-testable without a database or network.
 *
 * @param {{ initiativeId: string, memberId: string, amountMinor: number, protocolVersion: * }} input
 * @param {{
 *   getClient?: Function, query?: Function,
 *   getOperationalReadiness?: Function, evaluateRolloutReadiness?: Function,
 *   getCheckoutConfig?: Function, getGatewayConfig?: Function,
 *   generateId?: Function, now?: Function,
 * }} [deps]
 * @returns {Promise<{ payment: object, initiative: object|null, reused: boolean }>}
 */
export async function createInitiativeGatewayIntent(input, deps = {}) {
  const { initiativeId, memberId, amountMinor, protocolVersion } = input || {};
  const {
    getClient: acquireClient = getClient,
    query: runQuery = query,
    getOperationalReadiness = getInitiativeGatewayOperationalReadiness,
    evaluateRolloutReadiness = getInitiativeGatewayReadiness,
    getCheckoutConfig = getMoyasarPublicCheckoutConfig,
    getGatewayConfig = () => config.paymentGateway || {},
    generateId = randomUUID,
    now = () => new Date(),
  } = deps;

  // 1. Protocol authority (defense in depth; the controller also gates this).
  if (Number(protocolVersion) !== GATEWAY_PROTOCOL_VERSION) {
    throw serviceError(
      'يلزم تحديث التطبيق قبل استخدام بوابة الدفع للمبادرات',
      INITIATIVE_GATEWAY_CODES.PROTOCOL_UPGRADE_REQUIRED,
      426,
    );
  }

  // 2. Feature isolation + readiness, all fail-closed, before any DB write.
  await assertInitiativeGatewayReady(getOperationalReadiness, evaluateRolloutReadiness);

  // 3. Server-owned provider/currency identity (never client supplied).
  const { provider, currency } = resolveServerGatewayIdentity(getCheckoutConfig);
  assertGlobalCheckoutPrerequisites(getGatewayConfig);

  // 4. Amount authority: an exact positive safe integer minor unit only.
  if (!isExactPositiveSafeInteger(amountMinor)) {
    throw serviceError(
      'قيمة المبلغ غير صالحة',
      INITIATIVE_GATEWAY_CODES.INVALID_AMOUNT,
      400,
    );
  }

  const reuseContext = { memberId, initiativeId, amountMinor };
  const amountMajor = minorToMajorString(amountMinor);
  const client = await acquireClient();
  let initiative = null;
  try {
    await client.query('BEGIN');

    // Step 2 of the contract: lock the canonical initiative row FIRST. The legacy
    // `activities` table is never probed or written — only `initiatives` are
    // payable through the gateway.
    const { rows: initiativeRows } = await client.query(
      `SELECT id, status, end_date, min_contribution, max_contribution,
              target_amount, title_ar, title_en
         FROM initiatives
        WHERE id::text = $1
        FOR UPDATE`,
      [String(initiativeId)],
    );
    initiative = initiativeRows[0] || null;
    if (!initiative) {
      throw serviceError('المبادرة غير موجودة', INITIATIVE_GATEWAY_CODES.INITIATIVE_NOT_FOUND, 404);
    }

    // The authenticated member must exist in `members`. Authentication alone
    // permits a member JWT whose row is missing, so this is the fail-closed gate.
    const { rows: memberRows } = await client.query(
      'SELECT id FROM members WHERE id = $1',
      [memberId],
    );
    if (!memberRows.length) {
      throw serviceError(
        'حساب العضو غير مرتبط بسجل أعضاء صالح',
        INITIATIVE_GATEWAY_CODES.MEMBER_NOT_FOUND,
        403,
      );
    }

    // Step 5: lock/search the single open intent within the D02 partial-unique
    // scope (initiative -> payment lock order preserved).
    const { rows: openRows } = await client.query(
      `${OPEN_INTENT_LOOKUP_SQL}
   FOR UPDATE`,
      [memberId, String(initiativeId), OPEN_PAYMENT_STATUSES],
    );
    const openIntent = openRows[0] || null;
    if (openIntent) {
      if (!isExactlyCompatibleOpenIntent(openIntent, reuseContext)) {
        throw serviceError(
          INTENT_IN_PROGRESS_MESSAGE,
          INITIATIVE_GATEWAY_CODES.INTENT_IN_PROGRESS,
          409,
        );
      }
      if (isArmedOpenIntent(openIntent)) {
        await client.query('COMMIT');
        return { payment: openIntent, initiative, reused: true };
      }
      if (isPreparedOpenIntent(openIntent)) {
        assertInitiativeAcceptsContribution(initiative, amountMinor, now);
        await client.query('COMMIT');
        return { payment: openIntent, initiative, reused: true };
      }
      throw serviceError(
        INTENT_IN_PROGRESS_MESSAGE,
        INITIATIVE_GATEWAY_CODES.INTENT_IN_PROGRESS,
        409,
      );
    }

    // Mutable initiative state gates a new or merely prepared intent. Once the
    // exact intent is armed above, later initiative changes cannot strand money.
    // target_amount remains a soft goal and is not reserved or capped here.
    assertInitiativeAcceptsContribution(initiative, amountMinor, now);

    // Step 7: insert exactly one canonical prepared protocol-v2 row. Moyasar's
    // given_id equals the local payment UUID. No submitted/abandoned timestamps.
    const paymentId = generateId();
    const nowDate = now();
    const createdAtIso = nowDate.toISOString();
    const gatewayIdentity = {
      provider: MOYASAR_PROVIDER,
      gateway_payment_id: paymentId,
      initiative_id: String(initiativeId),
      protocol_version: GATEWAY_PROTOCOL_VERSION,
    };
    const { rows: insertedRows } = await client.query(
      `INSERT INTO payments (
         id, payer_id, beneficiary_id, amount, payment_date,
         payment_method, category, status, reference_number, notes,
         initiative_id, financing_plan_id,
         gateway_provider, gateway_payment_id, gateway_status,
         gateway_amount_minor, gateway_currency, gateway_response,
         gateway_protocol_version, gateway_submission_started_at,
         gateway_abandoned_at, created_at, updated_at
       ) VALUES (
         $1::uuid, $2, $2, $3, $4,
         'moyasar', 'initiative', 'pending', $5, $6,
         $7, NULL,
         $8, $1::text, 'prepared_v2',
         $9, $10, $11::jsonb,
         $12, NULL,
         NULL, $13, $13
       ) RETURNING *`,
      [
        paymentId,
        memberId,
        amountMajor,
        createdAtIso.slice(0, 10),
        generateReference(),
        NEUTRAL_DESCRIPTION_AR,
        String(initiativeId),
        provider,
        amountMinor,
        currency,
        JSON.stringify(gatewayIdentity),
        GATEWAY_PROTOCOL_VERSION,
        createdAtIso,
      ],
    );

    await client.query('COMMIT');
    return { payment: insertedRows[0], initiative, reused: false };
  } catch (error) {
    await safeRollback(client);

    // Step 9: resolve the D02 unique-race deterministically. Reload the committed
    // winner and reuse it ONLY if it is exactly compatible; otherwise 409. Never
    // expose the raw constraint/SQL detail.
    if (error?.code === '23505' && error?.constraint === OPEN_INTENT_UNIQUE_CONSTRAINT) {
      let winner = null;
      try {
        const { rows } = await runQuery(OPEN_INTENT_LOOKUP_SQL, [
          memberId,
          String(initiativeId),
          OPEN_PAYMENT_STATUSES,
        ]);
        winner = rows[0] || null;
      } catch (lookupError) {
        log.warn('[initiative-gateway] unique-race winner lookup failed', {
          error: lookupError.message,
        });
      }
      if (isExactlyCompatibleOpenIntent(winner, reuseContext)) {
        return { payment: winner, initiative, reused: true };
      }
      throw serviceError(
        INTENT_IN_PROGRESS_MESSAGE,
        INITIATIVE_GATEWAY_CODES.INTENT_IN_PROGRESS,
        409,
      );
    }

    throw error;
  } finally {
    client.release();
  }
}

/**
 * Atomically arm one exact prepared initiative intent immediately before the
 * iOS client submits it to Moyasar. New-checkout/readiness switches are checked
 * here, but never by settlement of money that may already have been submitted.
 */
export async function armInitiativeGatewayIntent(input, deps = {}) {
  const { paymentId, memberId, gatewayPaymentId, protocolVersion } = input || {};
  const {
    getClient: acquireClient = getClient,
    query: runQuery = query,
    getOperationalReadiness = getInitiativeGatewayOperationalReadiness,
    evaluateRolloutReadiness = getInitiativeGatewayReadiness,
    getCheckoutConfig = getMoyasarPublicCheckoutConfig,
    getGatewayConfig = () => config.paymentGateway || {},
    now = () => new Date(),
  } = deps;

  if (Number(protocolVersion) !== GATEWAY_PROTOCOL_VERSION) {
    throw serviceError(
      'يلزم تحديث التطبيق قبل استخدام بوابة الدفع للمبادرات',
      INITIATIVE_GATEWAY_CODES.PROTOCOL_UPGRADE_REQUIRED,
      426,
    );
  }
  if (!String(paymentId || '').trim() || !String(memberId || '').trim()) {
    throw serviceError(
      'هوية دفعة المبادرة غير مكتملة',
      INITIATIVE_GATEWAY_CODES.PAYMENT_IDENTITY_MISMATCH,
      409,
    );
  }
  if (
    !String(gatewayPaymentId || '').trim()
    || String(gatewayPaymentId).trim() !== String(paymentId).trim()
  ) {
    throw serviceError(
      'رقم عملية الدفع غير مطابق',
      INITIATIVE_GATEWAY_CODES.PAYMENT_IDENTITY_MISMATCH,
      409,
    );
  }

  await assertInitiativeGatewayReady(getOperationalReadiness, evaluateRolloutReadiness);
  resolveServerGatewayIdentity(getCheckoutConfig);
  assertGlobalCheckoutPrerequisites(getGatewayConfig);

  // Resolve only the immutable initiative pointer before opening the transaction,
  // then acquire row locks in the canonical initiative -> payment order.
  const { rows: pointerRows } = await runQuery(
    `SELECT initiative_id
       FROM payments
      WHERE id = $1
        AND category = 'initiative'
        AND initiative_id IS NOT NULL
        AND financing_plan_id IS NULL
        AND LOWER(BTRIM(gateway_provider)) = 'moyasar'
      LIMIT 1`,
    [paymentId],
  );
  const initiativeId = pointerRows[0]?.initiative_id;
  if (!initiativeId) {
    throw serviceError(
      'لم يتم العثور على دفعة المبادرة',
      INITIATIVE_GATEWAY_CODES.PAYMENT_NOT_FOUND,
      404,
    );
  }

  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    const { rows: initiativeRows } = await client.query(
      `SELECT id, status, end_date, min_contribution, max_contribution
         FROM initiatives
        WHERE id = $1
        FOR UPDATE`,
      [initiativeId],
    );
    const initiative = initiativeRows[0] || null;
    if (!initiative) {
      throw serviceError(
        'المبادرة غير موجودة',
        INITIATIVE_GATEWAY_CODES.INITIATIVE_NOT_FOUND,
        404,
      );
    }

    const { rows: paymentRows } = await client.query(
      'SELECT * FROM payments WHERE id = $1 FOR UPDATE',
      [paymentId],
    );
    let payment = paymentRows[0] || null;
    if (!payment) {
      throw serviceError(
        'لم يتم العثور على دفعة المبادرة',
        INITIATIVE_GATEWAY_CODES.PAYMENT_NOT_FOUND,
        404,
      );
    }
    const { amountMinor, initiativeId: lockedInitiativeId } = assertCanonicalInitiativePayment(
      payment,
      { paymentId, memberId, gatewayPaymentId },
    );
    if (lockedInitiativeId !== String(initiative.id)) {
      throw serviceError(
        'هوية مبادرة الدفعة غير مطابقة',
        INITIATIVE_GATEWAY_CODES.PAYMENT_IDENTITY_MISMATCH,
        409,
      );
    }

    if (hasSubmissionEvidence(payment)) {
      await client.query('COMMIT');
      return { payment, initiative, idempotentReplay: true };
    }
    if (!isPreparedOpenIntent(payment) || payment.gateway_submission_started_at) {
      throw serviceError(
        'جلسة الدفع لم تعد متاحة لبدء الإرسال',
        INITIATIVE_GATEWAY_CODES.PAYMENT_NOT_PREPARED,
        409,
      );
    }

    // Last safe mutable boundary. After this succeeds, later initiative closure
    // must not prevent provider-authoritative settlement of already-submitted money.
    assertInitiativeAcceptsContribution(initiative, amountMinor, now);
    const { rows: updatedRows } = await client.query(
      `UPDATE payments
          SET status = 'pending_verification',
              gateway_status = $1,
              gateway_submission_started_at = COALESCE(gateway_submission_started_at, NOW()),
              gateway_failure_reason = NULL,
              updated_at = NOW()
        WHERE id = $2
          AND gateway_payment_id = $3
          AND gateway_protocol_version = $4
          AND status = 'pending'
          AND gateway_status = $5
          AND gateway_submission_started_at IS NULL
        RETURNING *`,
      [
        GATEWAY_SUBMITTED_STATUS,
        paymentId,
        gatewayPaymentId,
        GATEWAY_PROTOCOL_VERSION,
        GATEWAY_PREPARED_STATUS,
      ],
    );
    payment = updatedRows[0] || null;
    if (!payment || !hasSubmissionEvidence(payment)) {
      throw serviceError(
        'جلسة الدفع لم تعد متاحة لبدء الإرسال',
        INITIATIVE_GATEWAY_CODES.PAYMENT_NOT_PREPARED,
        409,
      );
    }

    await client.query('COMMIT');
    return { payment, initiative, idempotentReplay: false };
  } catch (error) {
    await safeRollback(client);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Persist one exact authoritative Moyasar capture as a paid payment and one
 * confirmed gateway initiative donation in the SAME transaction. The D02
 * deferred bijection triggers then provide a final commit-time proof.
 */
export async function settleInitiativeGatewayPayment(input, deps = {}) {
  const {
    paymentId,
    gatewayPaymentId,
    gatewayProvider = MOYASAR_PROVIDER,
    gatewayResponse,
    evidenceSource = 'provider_api',
  } = input || {};
  const {
    getClient: acquireClient = getClient,
    query: runQuery = query,
    generateId = randomUUID,
    sanitizeEvidence = sanitizeMoyasarPaymentEvidence,
    enqueueSettlementNotification = enqueueInitiativeSettlementNotification,
    enqueueContributorAnnouncement = enqueueInitiativeContributorAnnouncement,
  } = deps;

  const announceContributor = async (payment, donation) => {
    try {
      await enqueueContributorAnnouncement({ payment, donation, evidenceSource });
    } catch (error) {
      // The payment and donation are already committed. Notification delivery
      // must never make a successful capture look failed to the caller.
      log.error('[initiative-gateway] contributor announcement enqueue failed', {
        paymentId: payment.id,
        errorCode: error?.code || null,
      });
    }
  };

  if (
    String(gatewayProvider || '').trim().toLowerCase() !== MOYASAR_PROVIDER
    || !String(paymentId || '').trim()
    || String(gatewayPaymentId || '').trim() !== String(paymentId || '').trim()
  ) {
    throw serviceError(
      'هوية بوابة الدفع للمبادرة غير مطابقة',
      INITIATIVE_GATEWAY_CODES.PAYMENT_IDENTITY_MISMATCH,
      409,
    );
  }

  const { rows: pointerRows } = await runQuery(
    `SELECT initiative_id
       FROM payments
      WHERE id = $1
        AND category = 'initiative'
        AND initiative_id IS NOT NULL
        AND financing_plan_id IS NULL
        AND LOWER(BTRIM(gateway_provider)) = 'moyasar'
      LIMIT 1`,
    [paymentId],
  );
  const initiativeId = pointerRows[0]?.initiative_id;
  if (!initiativeId) {
    throw serviceError(
      'لم يتم العثور على دفعة المبادرة',
      INITIATIVE_GATEWAY_CODES.PAYMENT_NOT_FOUND,
      404,
    );
  }

  const client = await acquireClient();
  let verifiedOpenCapture = null;
  try {
    await client.query('BEGIN');
    const { rows: initiativeRows } = await client.query(
      'SELECT id FROM initiatives WHERE id = $1 FOR UPDATE',
      [initiativeId],
    );
    if (!initiativeRows[0]) {
      throw serviceError(
        'المبادرة غير موجودة',
        INITIATIVE_GATEWAY_CODES.INITIATIVE_NOT_FOUND,
        404,
      );
    }

    const { rows: paymentRows } = await client.query(
      'SELECT * FROM payments WHERE id = $1 FOR UPDATE',
      [paymentId],
    );
    let payment = paymentRows[0] || null;
    if (!payment) {
      throw serviceError(
        'لم يتم العثور على دفعة المبادرة',
        INITIATIVE_GATEWAY_CODES.PAYMENT_NOT_FOUND,
        404,
      );
    }
    const { amountMinor, initiativeId: lockedInitiativeId } = assertCanonicalInitiativePayment(
      payment,
      { paymentId, gatewayPaymentId },
    );
    if (lockedInitiativeId !== String(initiativeRows[0].id)) {
      throw serviceError(
        'هوية مبادرة الدفعة غير مطابقة',
        INITIATIVE_GATEWAY_CODES.PAYMENT_IDENTITY_MISMATCH,
        409,
      );
    }
    const { providerStatus } = assertExactProviderCapture(
      payment,
      gatewayResponse,
      gatewayPaymentId,
    );
    const canonicalEvidence = sanitizeEvidence(gatewayResponse || {});

    const { rows: donationRows } = await client.query(
      'SELECT * FROM initiative_donations WHERE payment_id = $1 LIMIT 1',
      [paymentId],
    );
    const existingDonation = donationRows[0] || null;
    if (payment.status === 'paid') {
      if (!isExactGatewayDonation(existingDonation, payment)) {
        throw serviceError(
          'سجل مساهمة المبادرة لا يطابق الدفعة المؤكدة',
          INITIATIVE_GATEWAY_CODES.DONATION_EVIDENCE_MISMATCH,
          409,
        );
      }
      await enqueueSettlementNotification(client, {
        payment,
        donation: existingDonation,
        evidenceSource,
      });
      await client.query('COMMIT');
      await announceContributor(payment, existingDonation);
      return { payment, donation: existingDonation, idempotentReplay: true };
    }
    if (existingDonation) {
      throw serviceError(
        'يوجد سجل مساهمة غير متوافق مع حالة الدفعة',
        INITIATIVE_GATEWAY_CODES.DONATION_EVIDENCE_MISMATCH,
        409,
      );
    }
    if (!OPEN_PAYMENT_STATUSES.includes(String(payment.status)) || !hasSubmissionEvidence(payment)) {
      throw serviceError(
        'لم يبدأ إرسال جلسة الدفع إلى البوابة',
        INITIATIVE_GATEWAY_CODES.SUBMISSION_NOT_STARTED,
        409,
      );
    }
    verifiedOpenCapture = {
      paymentId: payment.id,
      providerStatus,
      canonicalEvidence,
      processedAt: gatewayResponse?.captured_at
        || gatewayResponse?.created_at
        || gatewayResponse?.updated_at
        || null,
    };

    const { rows: updatedRows } = await client.query(
      `UPDATE payments
          SET status = 'paid',
              payment_method = 'moyasar',
              gateway_status = $1,
              gateway_response = $2::jsonb,
              gateway_verified_at = NOW(),
              gateway_failure_reason = NULL,
              processed_at = COALESCE(processed_at, $3::timestamptz, NOW()),
              updated_at = NOW()
        WHERE id = $4
          AND status = $5
          AND gateway_status = $6
          AND gateway_submission_started_at IS NOT NULL
        RETURNING *`,
      [
        providerStatus,
        JSON.stringify(canonicalEvidence),
        verifiedOpenCapture.processedAt,
        paymentId,
        payment.status,
        GATEWAY_SUBMITTED_STATUS,
      ],
    );
    payment = updatedRows[0] || null;
    if (!payment) {
      throw serviceError(
        'تعذر تثبيت حالة دفعة المبادرة',
        INITIATIVE_GATEWAY_CODES.PAYMENT_NOT_PREPARED,
        409,
      );
    }

    const donationId = generateId();
    const { rows: insertedRows } = await client.query(
      `INSERT INTO initiative_donations (
         id, initiative_id, member_id, amount, payment_method, status,
         payment_id, settlement_channel, receipt_url,
         receipt_document_id, approved_by, approval_date,
         rejection_reason, rejected_by_id, rejected_at, created_at
       ) VALUES (
         $1::uuid, $2, $3, $4, 'moyasar', 'confirmed',
         $5, 'gateway', NULL,
         NULL, NULL, NULL,
         NULL, NULL, NULL, NOW()
       ) RETURNING *`,
      [
        donationId,
        payment.initiative_id,
        payment.payer_id,
        minorToMajorString(amountMinor),
        payment.id,
      ],
    );
    const donation = insertedRows[0] || null;
    if (!isExactGatewayDonation(donation, payment)) {
      throw serviceError(
        'تعذر إثبات مساهمة المبادرة المرتبطة بالدفعة',
        INITIATIVE_GATEWAY_CODES.DONATION_EVIDENCE_MISMATCH,
        409,
      );
    }

    await enqueueSettlementNotification(client, {
      payment,
      donation,
      evidenceSource,
    });

    await client.query('COMMIT');
    await announceContributor(payment, donation);
    return { payment, donation, idempotentReplay: false };
  } catch (error) {
    await safeRollback(client);
    if (
      verifiedOpenCapture
      && DETERMINISTIC_CREDIT_FAILURE_CODES.has(String(error?.code || ''))
    ) {
      try {
        // The provider has already captured exact money, but a deterministic
        // local invariant prevented the atomic donation credit. Preserve the
        // charge as an explicit refund obligation; never retry it as a fresh
        // checkout and never invent a donation outside the failed transaction.
        const { rows: quarantinedRows } = await runQuery(
          `UPDATE payments
              SET status = 'pending_refund',
                  payment_method = 'moyasar',
                  gateway_status = $1,
                  gateway_response = $2::jsonb,
                  gateway_verified_at = NOW(),
                  gateway_failure_reason = 'INITIATIVE_CAPTURE_UNCREDITED',
                  processed_at = COALESCE(processed_at, $3::timestamptz, NOW()),
                  updated_at = NOW()
            WHERE id = $4
              AND category = 'initiative'
              AND initiative_id IS NOT NULL
              AND financing_plan_id IS NULL
              AND gateway_provider = 'moyasar'
              AND status = ANY($5::text[])
              AND gateway_status = $6
              AND gateway_submission_started_at IS NOT NULL
            RETURNING *`,
          [
            verifiedOpenCapture.providerStatus,
            JSON.stringify(verifiedOpenCapture.canonicalEvidence),
            verifiedOpenCapture.processedAt,
            verifiedOpenCapture.paymentId,
            OPEN_PAYMENT_STATUSES,
            GATEWAY_SUBMITTED_STATUS,
          ],
        );
        if (quarantinedRows[0]) {
          log.error('[initiative-gateway] exact capture could not be credited; refund required', {
            paymentId: verifiedOpenCapture.paymentId,
            failureCode: error.code,
          });
          return {
            payment: quarantinedRows[0],
            donation: null,
            idempotentReplay: false,
            captureUncredited: true,
          };
        }
      } catch (quarantineError) {
        log.error('[initiative-gateway] failed to persist capture refund obligation', {
          paymentId: verifiedOpenCapture.paymentId,
          failureCode: error.code,
          quarantineCode: quarantineError?.code || null,
        });
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export default {
  GATEWAY_PROTOCOL_VERSION,
  INITIATIVE_GATEWAY_CODES,
  createInitiativeGatewayIntent,
  armInitiativeGatewayIntent,
  settleInitiativeGatewayPayment,
};
