/**
 * Rollout readiness contracts for the iOS-facing feature foundations.
 *
 * Each domain below is an INDEPENDENT, fail-closed rollout switch. A domain is
 * only "ready" when ALL of the following hold:
 *   1. its explicit flag is on,
 *   2. every real configuration prerequisite is present, and
 *   3. every runtime prerequisite that does not yet exist is proven ready via
 *      explicit boolean EVIDENCE supplied by the caller.
 *
 * The evidence object exists precisely because the downstream runtime pieces
 * (initiative schema, gateway operational probe, SMS provider adapter, OTP
 * challenge store, legal-document schema/templates) are NOT implemented in this
 * batch. Until a later batch wires a real probe that supplies `true`, evidence
 * defaults to `false`, so a flag/credential alone can never report ready.
 *
 * Evidence is BOOLEAN-ONLY and is never echoed into the result, so it cannot
 * leak a secret even if a caller mistakenly passes one — non-`true` values are
 * coerced to `false`.
 *
 * These are pure, synchronous, config-derived checks with no database or
 * network access, so they are cheap to call and trivially testable. They return
 * sanitized machine codes plus Arabic messages for controllers to surface later
 * (typically as a 503). They NEVER echo secret values (keys, tokens, senders).
 *
 * Independence guarantees enforced here:
 *  - Initiative gateway readiness only gates initiative checkout; it never
 *    changes subscription or financing readiness. It additionally requires the
 *    shared iOS Moyasar transport but can neither enable nor disable it.
 *  - OTP-over-SMS readiness depends on SMS readiness, but is a separate switch
 *    and has no bearing on password login (config.featureFlags.passwordAuthEnabled).
 *  - Legal-document readiness is independent of payments and notifications.
 */

import { config } from '../config/env.js';
import { isMoyasarEnabledForIos } from './moyasarService.js';

export const ROLLOUT_READINESS_CODES = Object.freeze({
  INITIATIVE_GATEWAY_DISABLED: 'INITIATIVE_GATEWAY_DISABLED',
  PAYMENT_GATEWAY_DISABLED: 'PAYMENT_GATEWAY_DISABLED',
  INITIATIVE_GATEWAY_SCHEMA_NOT_READY: 'INITIATIVE_GATEWAY_SCHEMA_NOT_READY',
  INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED:
    'INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED',
  SMS_TRANSPORT_DISABLED: 'SMS_TRANSPORT_DISABLED',
  SMS_PROVIDER_NOT_CONFIGURED: 'SMS_PROVIDER_NOT_CONFIGURED',
  SMS_SENDER_NOT_CONFIGURED: 'SMS_SENDER_NOT_CONFIGURED',
  SMS_COUNTRIES_NOT_CONFIGURED: 'SMS_COUNTRIES_NOT_CONFIGURED',
  SMS_CREDENTIALS_NOT_CONFIGURED: 'SMS_CREDENTIALS_NOT_CONFIGURED',
  SMS_PROVIDER_ADAPTER_NOT_READY: 'SMS_PROVIDER_ADAPTER_NOT_READY',
  OTP_SMS_DISABLED: 'OTP_SMS_DISABLED',
  OTP_SMS_TRANSPORT_NOT_READY: 'OTP_SMS_TRANSPORT_NOT_READY',
  OTP_SMS_CHALLENGE_STORE_NOT_READY: 'OTP_SMS_CHALLENGE_STORE_NOT_READY',
  LEGAL_DOCUMENTS_DISABLED: 'LEGAL_DOCUMENTS_DISABLED',
  LEGAL_DOCUMENTS_SCHEMA_NOT_READY: 'LEGAL_DOCUMENTS_SCHEMA_NOT_READY',
  LEGAL_DOCUMENTS_TEMPLATE_NOT_APPROVED: 'LEGAL_DOCUMENTS_TEMPLATE_NOT_APPROVED',
});

// Sanitized, user-safe Arabic messages. No secret values are ever interpolated
// here; these strings are static and safe to return in an API response.
const READINESS_MESSAGES = Object.freeze({
  INITIATIVE_GATEWAY_DISABLED: 'السداد الإلكتروني للمبادرات غير متاح حالياً',
  PAYMENT_GATEWAY_DISABLED: 'بوابة الدفع الإلكتروني غير مفعلة حالياً',
  INITIATIVE_GATEWAY_SCHEMA_NOT_READY: 'مخطط قاعدة بيانات المبادرات غير جاهز للسداد الإلكتروني',
  INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED:
    'لم يتم التحقق من جاهزية تشغيل بوابة الدفع للمبادرات',
  SMS_TRANSPORT_DISABLED: 'خدمة الرسائل النصية غير مفعلة حالياً',
  SMS_PROVIDER_NOT_CONFIGURED: 'مزود الرسائل النصية غير مهيأ',
  SMS_SENDER_NOT_CONFIGURED: 'اسم مرسل الرسائل النصية غير مهيأ',
  SMS_COUNTRIES_NOT_CONFIGURED: 'الدول المدعومة للرسائل النصية غير معتمدة',
  SMS_CREDENTIALS_NOT_CONFIGURED: 'بيانات اعتماد مزود الرسائل النصية غير مكتملة',
  SMS_PROVIDER_ADAPTER_NOT_READY: 'مُهايئ مزود الرسائل النصية غير جاهز',
  OTP_SMS_DISABLED: 'تسجيل الدخول برمز الرسائل النصية غير مفعل حالياً',
  OTP_SMS_TRANSPORT_NOT_READY: 'قناة الرسائل النصية غير جاهزة لإرسال رمز التحقق',
  OTP_SMS_CHALLENGE_STORE_NOT_READY: 'مخزن رموز التحقق غير جاهز',
  LEGAL_DOCUMENTS_DISABLED: 'الإقرارات الإلكترونية غير مفعلة حالياً',
  LEGAL_DOCUMENTS_SCHEMA_NOT_READY: 'مخطط قاعدة بيانات المستندات القانونية غير جاهز',
  LEGAL_DOCUMENTS_TEMPLATE_NOT_APPROVED: 'لا يوجد قالب قانوني معتمد وفعّال',
});

const readyResult = (domain, extra = {}) => Object.freeze({
  domain,
  ready: true,
  code: null,
  message: null,
  ...extra,
});

const notReadyResult = (domain, code, extra = {}) => Object.freeze({
  domain,
  ready: false,
  code,
  message: READINESS_MESSAGES[code] || null,
  ...extra,
});

const hasValue = (value) => typeof value === 'string' && value.trim().length > 0;

// Coerce arbitrary evidence input to a strict boolean. Anything that is not
// exactly `true` (missing, undefined, a string, a number, an object) is treated
// as `false`, which keeps every unproven prerequisite fail-closed and prevents
// a stray secret-bearing value from ever being trusted or echoed.
const isProven = (value) => value === true;

// --- Independent flag helpers (pure, config-derived) ---

export const isInitiativeGatewayEnabled = () => config.initiativeGateway?.enabled === true;
export const isSmsTransportEnabled = () => config.sms?.enabled === true;
export const isOtpOverSmsEnabled = () => config.otpSms?.enabled === true;
export const isLegalDocumentsEnabled = () => config.legalDocuments?.enabled === true;

// --- Readiness contracts (pure, fail-closed) ---

/**
 * Initiative gateway checkout readiness.
 *
 * Reuses the shared iOS Moyasar transport, so it additionally requires that the
 * base gateway is enabled — but it only reads that state and never mutates it,
 * so subscription and financing readiness are unaffected by this flag. Because
 * the additive initiative schema and its authoritative operational probe do not
 * exist yet, both must be proven true via evidence.
 *
 * @param {{ initiativeSchemaReady?: boolean, gatewayOperationalReady?: boolean }} [evidence]
 */
export const getInitiativeGatewayReadiness = (evidence = {}) => {
  const ev = evidence || {};
  const domain = 'initiative_gateway_checkout';
  if (!isInitiativeGatewayEnabled()) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_DISABLED);
  }
  if (!isMoyasarEnabledForIos()) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.PAYMENT_GATEWAY_DISABLED);
  }
  if (!isProven(ev.initiativeSchemaReady)) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_SCHEMA_NOT_READY);
  }
  if (!isProven(ev.gatewayOperationalReady)) {
    return notReadyResult(
      domain,
      ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED,
    );
  }
  return readyResult(domain);
};

/**
 * SMS transport readiness. Requires the explicit master switch, a named
 * provider, a configured sender, a provider credential, AND explicit evidence
 * that a real provider adapter is wired and healthy. Configuration alone is
 * never sufficient until the adapter exists.
 *
 * @param {{ providerAdapterReady?: boolean }} [evidence]
 */
export const getSmsTransportReadiness = (evidence = {}) => {
  const ev = evidence || {};
  const domain = 'sms_transport';
  const sms = config.sms || {};
  if (!isSmsTransportEnabled()) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.SMS_TRANSPORT_DISABLED);
  }
  if (!hasValue(sms.provider)) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.SMS_PROVIDER_NOT_CONFIGURED);
  }
  if (!hasValue(sms.sender)) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.SMS_SENDER_NOT_CONFIGURED);
  }
  if (!Array.isArray(sms.supportedCountries) || sms.supportedCountries.length === 0) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.SMS_COUNTRIES_NOT_CONFIGURED);
  }
  if (!hasValue(sms.apiKey)) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.SMS_CREDENTIALS_NOT_CONFIGURED);
  }
  if (!isProven(ev.providerAdapterReady)) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.SMS_PROVIDER_ADAPTER_NOT_READY);
  }
  return readyResult(domain);
};

/**
 * OTP-over-SMS readiness. Depends on SMS transport readiness (including its own
 * adapter evidence, passed via `sms`) and additionally requires explicit
 * evidence that the canonical OTP challenge store exists. It is a distinct
 * switch: toggling it has no effect on password login.
 *
 * @param {{ challengeStoreReady?: boolean, sms?: { providerAdapterReady?: boolean } }} [evidence]
 */
export const getOtpOverSmsReadiness = (evidence = {}) => {
  const ev = evidence || {};
  const domain = 'otp_over_sms';
  if (!isOtpOverSmsEnabled()) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.OTP_SMS_DISABLED);
  }
  const smsTransport = getSmsTransportReadiness(ev.sms);
  const dependencies = Object.freeze({ smsTransport });
  if (!smsTransport.ready) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.OTP_SMS_TRANSPORT_NOT_READY, {
      dependencies,
    });
  }
  if (!isProven(ev.challengeStoreReady)) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.OTP_SMS_CHALLENGE_STORE_NOT_READY, {
      dependencies,
    });
  }
  return readyResult(domain, { dependencies });
};

/**
 * Legal-document readiness. Independent of payments and notifications; gated by
 * its own flag AND explicit evidence that both the document schema and at least
 * one approved, effective template exist. The flag alone can never report ready.
 *
 * @param {{ documentSchemaReady?: boolean, approvedTemplateReady?: boolean }} [evidence]
 */
export const getLegalDocumentsReadiness = (evidence = {}) => {
  const ev = evidence || {};
  const domain = 'legal_documents';
  if (!isLegalDocumentsEnabled()) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.LEGAL_DOCUMENTS_DISABLED);
  }
  if (!isProven(ev.documentSchemaReady)) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.LEGAL_DOCUMENTS_SCHEMA_NOT_READY);
  }
  if (!isProven(ev.approvedTemplateReady)) {
    return notReadyResult(domain, ROLLOUT_READINESS_CODES.LEGAL_DOCUMENTS_TEMPLATE_NOT_APPROVED);
  }
  return readyResult(domain);
};

/**
 * Aggregate, side-effect-free snapshot of every new rollout domain. Evidence
 * defaults to nothing, so with no argument every domain is fail-closed even when
 * its flag and configuration are fully set. Future internal consumers may pass
 * per-domain boolean evidence explicitly. Evidence values are never echoed into
 * the result, so the snapshot cannot leak a secret.
 *
 * @param {{
 *   initiativeGatewayCheckout?: { initiativeSchemaReady?: boolean, gatewayOperationalReady?: boolean },
 *   smsTransport?: { providerAdapterReady?: boolean },
 *   otpOverSms?: { challengeStoreReady?: boolean },
 *   legalDocuments?: { documentSchemaReady?: boolean, approvedTemplateReady?: boolean },
 * }} [evidence]
 */
export const getRolloutReadinessSnapshot = (evidence = {}) => {
  const ev = evidence || {};
  return Object.freeze({
    checkedAt: new Date().toISOString(),
    initiativeGatewayCheckout: getInitiativeGatewayReadiness(ev.initiativeGatewayCheckout),
    smsTransport: getSmsTransportReadiness(ev.smsTransport),
    otpOverSms: getOtpOverSmsReadiness({
      challengeStoreReady: ev.otpOverSms?.challengeStoreReady,
      sms: ev.smsTransport,
    }),
    legalDocuments: getLegalDocumentsReadiness(ev.legalDocuments),
  });
};
