import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { query } from '../services/database.js';
import {
  OTP_PURPOSE,
  getChallengeStoreReadiness,
  issueChallenge,
  normalizeToE164,
  recordChallengeDelivery,
  verifyChallenge,
} from '../services/otpChallengeService.js';
import { getOtpOverSmsReadiness } from '../services/rolloutReadiness.js';
import { isSmsProviderAdapterReady, sendOtpSms } from '../services/smsProviderService.js';
import {
  consumeOtpRequestRateLimits,
  recordOtpFailureScope,
} from '../services/otpRateLimitService.js';

import { log } from '../utils/logger.js';

const GENERIC_REQUEST_MESSAGE = 'إذا كان رقم الجوال مسجلاً، فستصلك رسالة نصية برمز التحقق';
const GENERIC_VERIFY_MESSAGE = 'رمز التحقق غير صالح أو منتهي الصلاحية';
const INSTALLATION_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;

function countryForPhone(phoneE164) {
  if (phoneE164.startsWith('+966')) { return 'SA'; }
  if (phoneE164.startsWith('+965')) { return 'KW'; }
  return null;
}

function phoneVariants(phoneE164) {
  const digits = phoneE164.slice(1);
  if (digits.startsWith('966')) {
    return [digits, `0${digits.slice(3)}`];
  }
  if (digits.startsWith('965')) {
    return [digits, digits.slice(3)];
  }
  return [digits];
}

function maskedPhone(phoneE164) {
  return `${phoneE164.slice(0, 4)}••••••${phoneE164.slice(-3)}`;
}

function activeMember(member) {
  if (!member) { return false; }
  if (member.is_active === false) { return false; }
  if (String(member.membership_status || 'active').toLowerCase() !== 'active') { return false; }
  if (member.suspended_at && (!member.reactivated_at || new Date(member.reactivated_at) < new Date(member.suspended_at))) {
    return false;
  }
  return true;
}

function safeInstallationId(req) {
  const value = String(req.get?.('x-installation-id') || '').trim();
  return INSTALLATION_ID_RE.test(value) ? value : null;
}

async function defaultFindMemberByPhone(phoneE164, runQuery) {
  const { rows } = await runQuery(
    `SELECT id, phone, full_name, full_name_ar, full_name_en,
            membership_number, membership_status, is_active,
            suspended_at, reactivated_at, role,
            current_balance, balance, has_password, requires_password_change
       FROM members
      WHERE regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g') = ANY($1::text[])
      ORDER BY CASE WHEN phone = $2 THEN 0 ELSE 1 END
      LIMIT 1`,
    [phoneVariants(phoneE164), phoneE164],
  );
  return rows[0] || null;
}

async function defaultFindMemberById(memberId, runQuery) {
  const { rows } = await runQuery(
    `SELECT id, phone, full_name, full_name_ar, full_name_en,
            membership_number, membership_status, is_active,
            suspended_at, reactivated_at, role,
            current_balance, balance, has_password, requires_password_change
       FROM members
      WHERE id = $1
      LIMIT 1`,
    [memberId],
  );
  return rows[0] || null;
}

function readinessError(result) {
  const error = new Error(result?.message || 'خدمة رمز الرسائل النصية غير جاهزة');
  error.code = result?.code || 'OTP_SMS_NOT_READY';
  error.statusCode = 503;
  return error;
}

function sendControllerError(res, error) {
  if (error?.code === 'OTP_RATE_LIMITED') {
    res.set?.('Retry-After', String(error.retryAfterSeconds || 60));
    return res.status(429).json({
      success: false,
      code: 'OTP_RATE_LIMITED',
      message: 'يرجى الانتظار قبل طلب رمز جديد',
      retry_after_seconds: error.retryAfterSeconds || 60,
    });
  }
  const status = Number(error?.statusCode) || 500;
  const safeCode = status === 503 ? String(error?.code || 'OTP_SMS_NOT_READY') : 'OTP_REQUEST_FAILED';
  return res.status(status).json({
    success: false,
    code: safeCode,
    message: status === 503 ? 'خدمة رمز التحقق غير متاحة حالياً' : 'تعذر معالجة الطلب',
  });
}

export function createSmsOtpAuthHandlers(deps = {}) {
  const {
    runQuery = query,
    readChallengeReadiness = getChallengeStoreReadiness,
    evaluateReadiness = getOtpOverSmsReadiness,
    providerReady = isSmsProviderAdapterReady,
    issue = issueChallenge,
    verify = verifyChallenge,
    recordDelivery = recordChallengeDelivery,
    consumeRateLimits = consumeOtpRequestRateLimits,
    recordFailureScope = recordOtpFailureScope,
    deliverOtp = sendOtpSms,
    findMemberByPhone = (phone) => defaultFindMemberByPhone(phone, runQuery),
    findMemberById = (memberId) => defaultFindMemberById(memberId, runQuery),
    signToken = (payload) => jwt.sign(payload, config.jwt.secret, { expiresIn: config.jwt.memberTtl }),
    supportedCountries = () => config.sms?.supportedCountries || [],
  } = deps;

  const requestLoginOtp = async (req, res) => {
    try {
      const phoneE164 = normalizeToE164(req.body?.phone);
      if (!phoneE164) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_PHONE',
          message: 'رقم الجوال غير صالح',
        });
      }
      const country = countryForPhone(phoneE164);
      const countries = supportedCountries();
      if (!country || !Array.isArray(countries) || !countries.includes(country)) {
        return res.status(400).json({
          success: false,
          code: 'SMS_COUNTRY_NOT_SUPPORTED',
          message: 'الدولة غير مدعومة لإرسال رمز التحقق حالياً',
        });
      }
      const storeReadiness = await readChallengeReadiness();
      const rollout = evaluateReadiness({
        challengeStoreReady: storeReadiness?.ready === true,
        sms: { providerAdapterReady: providerReady() === true },
      });
      if (rollout?.ready !== true) {
        throw readinessError(rollout);
      }

      const memberCandidate = await findMemberByPhone(phoneE164);
      const member = activeMember(memberCandidate) ? memberCandidate : null;
      const installationId = safeInstallationId(req);
      const ipAddress = req.ip || req.socket?.remoteAddress || 'unknown';
      await consumeRateLimits({
        phoneE164,
        ipAddress,
        memberId: member?.id || null,
        installationId,
        purpose: OTP_PURPOSE.LOGIN,
      });
      const challenge = await issue({
        purpose: OTP_PURPOSE.LOGIN,
        phone: phoneE164,
        memberId: member?.id || null,
        ttlSeconds: 5 * 60,
        maxAttempts: 5,
      });

      if (member) {
        let delivery;
        try {
          delivery = await deliverOtp({
            phoneE164: challenge.phoneE164,
            code: challenge.otp,
            purpose: OTP_PURPOSE.LOGIN,
            expiresInSeconds: 5 * 60,
          });
        } catch (error) {
          delivery = { success: false, errorCode: error?.code || 'SMS_DELIVERY_FAILED' };
        }
        await recordDelivery({
          challengeId: challenge.challengeId,
          success: delivery?.success === true,
          providerMessageId: delivery?.messageId || null,
          providerStatus: delivery?.status || (delivery?.success ? 'accepted' : 'failed'),
        });
        if (delivery?.success !== true) {
          await recordFailureScope({
            scopeKind: 'member',
            scopeValue: member.id,
            purpose: OTP_PURPOSE.LOGIN,
            eventType: 'delivery_failed',
          });
          log.warn('SMS OTP delivery failed', {
            challengeId: challenge.challengeId,
            code: String(delivery?.errorCode || 'SMS_DELIVERY_FAILED'),
          });
        }
      }

      return res.status(202).json({
        success: true,
        message: GENERIC_REQUEST_MESSAGE,
        challenge_id: challenge.challengeId,
        channel: 'sms',
        masked_phone: maskedPhone(phoneE164),
        expires_in_seconds: 5 * 60,
        resend_after_seconds: 60,
      });
    } catch (error) {
      return sendControllerError(res, error);
    }
  };

  const verifyLoginOtp = async (req, res) => {
    const phoneE164 = normalizeToE164(req.body?.phone);
    const challengeId = String(req.body?.challenge_id || '').trim();
    const code = String(req.body?.code || '').trim();
    if (!phoneE164 || !challengeId || !/^\d{6}$/.test(code)) {
      return res.status(400).json({
        success: false,
        code: 'OTP_INVALID_OR_EXPIRED',
        message: GENERIC_VERIFY_MESSAGE,
      });
    }
    try {
      const result = await verify({
        challengeId,
        code,
        expectedPurpose: OTP_PURPOSE.LOGIN,
        phone: phoneE164,
      });
      if (!result?.ok || !result.challenge?.memberId) {
        try {
          await recordFailureScope({
            scopeKind: 'ip',
            scopeValue: req.ip || req.socket?.remoteAddress || 'unknown',
            purpose: OTP_PURPOSE.LOGIN,
            eventType: 'verify_failed',
          });
        } catch {
          // Challenge attempts remain the authoritative verification limiter.
        }
        return res.status(400).json({
          success: false,
          code: 'OTP_INVALID_OR_EXPIRED',
          message: GENERIC_VERIFY_MESSAGE,
          ...(Number.isInteger(result?.remainingAttempts)
            ? { attempts_remaining: result.remainingAttempts }
            : {}),
        });
      }
      const member = await findMemberById(result.challenge.memberId);
      if (!activeMember(member)) {
        return res.status(403).json({
          success: false,
          code: 'MEMBER_NOT_ACTIVE',
          message: 'الحساب غير متاح حالياً',
        });
      }
      const role = member.role || 'member';
      const token = signToken({ id: member.id, phone: member.phone, role });
      return res.json({
        success: true,
        message: 'تم التحقق بنجاح',
        token,
        member: {
          id: member.id,
          phone: member.phone,
          full_name: member.full_name_ar || member.full_name || null,
          full_name_en: member.full_name_en || null,
          role,
          membership_number: member.membership_number || null,
          current_balance: String(member.current_balance ?? member.balance ?? 0),
        },
        requires_password_setup: member.has_password === false || member.requires_password_change === true,
      });
    } catch (error) {
      if (error?.isOtpChallengeError) {
        return res.status(400).json({
          success: false,
          code: 'OTP_INVALID_OR_EXPIRED',
          message: GENERIC_VERIFY_MESSAGE,
        });
      }
      log.error('SMS OTP verification failed', { code: String(error?.code || 'OTP_VERIFY_FAILED') });
      return res.status(500).json({
        success: false,
        code: 'OTP_VERIFY_FAILED',
        message: 'تعذر التحقق حالياً',
      });
    }
  };

  return { requestLoginOtp, verifyLoginOtp };
}

const handlers = createSmsOtpAuthHandlers();
export const requestLoginOtp = handlers.requestLoginOtp;
export const verifyLoginOtp = handlers.verifyLoginOtp;

export default { requestLoginOtp, verifyLoginOtp, createSmsOtpAuthHandlers };
