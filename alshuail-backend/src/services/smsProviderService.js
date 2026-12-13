import { getSmsTransportReadiness, isOtpOverSmsEnabled } from './rolloutReadiness.js';
import { config } from '../config/env.js';

const MOBILE_SMS_PROVIDER = 'mobile_sa';
const MOBILE_SMS_PROVIDER_ALIASES = Object.freeze(new Set([
  MOBILE_SMS_PROVIDER,
  'mobile.net.sa',
  'madarsms',
  'corbit',
]));
const DEFAULT_API_BASE_URL = 'https://app.mobile.net.sa/api/v1';
const DEFAULT_TIMEOUT_MS = 10_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 30_000;
const E164_RE = /^\+[1-9]\d{7,14}$/;
const OTP_RE = /^\d{6}$/;

const smsError = (message, code, statusCode = 503) => {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.provider = MOBILE_SMS_PROVIDER;
  return error;
};

const timeoutMs = (override) => {
  const configured = Number(override ?? config.sms?.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS);
  if (!Number.isFinite(configured)) { return DEFAULT_TIMEOUT_MS; }
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.trunc(configured)));
};

const apiBaseUrl = () => String(config.sms?.apiBaseUrl || DEFAULT_API_BASE_URL)
  .trim()
  .replace(/\/+$/, '');

const countryForPhone = (phoneE164) => {
  if (phoneE164.startsWith('+966')) { return 'SA'; }
  if (phoneE164.startsWith('+965')) { return 'KW'; }
  return null;
};

const providerCodeForStatus = (status) => {
  if (status === 401 || status === 403) { return 'SMS_PROVIDER_AUTH_FAILED'; }
  if (status === 422) { return 'SMS_PROVIDER_REJECTED'; }
  if (status === 429) { return 'SMS_PROVIDER_RATE_LIMITED'; }
  return status >= 500 ? 'SMS_PROVIDER_UNAVAILABLE' : 'SMS_PROVIDER_REJECTED';
};

const requestMobileSmsJson = async (path, options = {}, deps = {}) => {
  const apiKey = String(config.sms?.apiKey || '').trim();
  if (!apiKey) {
    throw smsError('SMS provider credential is not configured', 'SMS_PROVIDER_NOT_CONFIGURED');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs(deps.timeoutMs));
  timer.unref?.();
  try {
    const fetchImpl = deps.fetchImpl || fetch;
    const response = await fetchImpl(`${apiBaseUrl()}${path}`, {
      method: options.method || 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: controller.signal,
    });

    let payload = {};
    try {
      payload = await response.json();
    } catch {
      payload = {};
    }

    if (!response.ok) {
      throw smsError(
        'SMS provider rejected the request',
        providerCodeForStatus(response.status),
        response.status === 429 || response.status >= 500 ? 503 : 502,
      );
    }
    return payload;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw smsError('SMS provider request timed out', 'SMS_PROVIDER_TIMEOUT', 504);
    }
    if (String(error?.code || '').startsWith('SMS_PROVIDER_')) { throw error; }
    throw smsError('SMS provider is unavailable', 'SMS_PROVIDER_UNAVAILABLE', 503);
  } finally {
    clearTimeout(timer);
  }
};

const purposeLabel = (purpose) => {
  if (purpose === 'login') { return 'دخول'; }
  if (purpose === 'password_reset') { return 'تغيير كلمة المرور'; }
  if (purpose === 'document_acceptance') { return 'اعتماد المستند'; }
  return 'التحقق';
};

export function buildOtpSmsMessage({ code, purpose, expiresInSeconds }) {
  if (!OTP_RE.test(String(code || ''))) {
    throw smsError('OTP code is invalid', 'SMS_INVALID_OTP', 400);
  }
  const minutes = Math.max(1, Math.min(60, Math.ceil(Number(expiresInSeconds || 300) / 60)));
  return `رمز ${purposeLabel(purpose)} صندوق شعيل: ${code}. صالح ${minutes} دقائق. لا تشاركه.`;
}

/**
 * Adapter evidence used by the fail-closed rollout readiness gate. Returning
 * true proves that the selected provider has a concrete adapter; flags,
 * sender, country allow-list, and credentials are checked independently.
 */
export function isSmsProviderAdapterReady() {
  const provider = String(config.sms?.provider || '').trim().toLowerCase();
  return MOBILE_SMS_PROVIDER_ALIASES.has(provider);
}

export function isLoginSmsEnabled() {
  return isOtpOverSmsEnabled() && getSmsTransportReadiness({
    providerAdapterReady: isSmsProviderAdapterReady()
  }).ready;
}

export async function checkSmsBalance(deps = {}) {
  if (!isSmsProviderAdapterReady()) {
    throw smsError('SMS provider adapter is not approved', 'SMS_PROVIDER_ADAPTER_NOT_READY');
  }
  const payload = await requestMobileSmsJson('/get-balance', {}, deps);
  const balance = Number(payload?.data?.balance);
  if (String(payload?.status || '').toLowerCase() !== 'success' || !Number.isFinite(balance)) {
    throw smsError('SMS provider returned an invalid response', 'SMS_PROVIDER_INVALID_RESPONSE', 502);
  }
  return { success: true, provider: MOBILE_SMS_PROVIDER, balance };
}

export async function sendOtpSms({ phoneE164, code, purpose, expiresInSeconds }, deps = {}) {
  if (!isSmsProviderAdapterReady()) {
    throw smsError('SMS provider adapter is not approved', 'SMS_PROVIDER_ADAPTER_NOT_READY');
  }

  const phone = String(phoneE164 || '').trim();
  const country = E164_RE.test(phone) ? countryForPhone(phone) : null;
  const supportedCountries = config.sms?.supportedCountries || [];
  if (!country || !Array.isArray(supportedCountries) || !supportedCountries.includes(country)) {
    throw smsError('SMS destination is not supported', 'SMS_COUNTRY_NOT_SUPPORTED', 400);
  }

  const sender = String(config.sms?.sender || '').trim();
  if (!sender) {
    throw smsError('SMS sender is not configured', 'SMS_SENDER_NOT_CONFIGURED');
  }

  const messageBody = buildOtpSmsMessage({ code, purpose, expiresInSeconds });
  const payload = await requestMobileSmsJson('/send', {
    body: {
      number: phone.slice(1),
      senderName: sender,
      sendAtOption: 'NOW',
      messageBody,
      allow_duplicate: false,
    },
  }, deps);

  const messageId = String(payload?.data?.message?.id || '').trim();
  const status = String(payload?.data?.message?.status || 'pending').trim().toLowerCase();
  if (String(payload?.status || '').toLowerCase() !== 'success' || !messageId) {
    throw smsError('SMS provider returned an invalid response', 'SMS_PROVIDER_INVALID_RESPONSE', 502);
  }

  return {
    success: true,
    provider: MOBILE_SMS_PROVIDER,
    messageId,
    status,
  };
}

export default {
  isSmsProviderAdapterReady,
  checkSmsBalance,
  sendOtpSms,
};
