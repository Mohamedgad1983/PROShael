// HRwhats (Swiftchats-based Meta WhatsApp Cloud API provider).
// Selected with WHATSAPP_NOTIFICATION_PROVIDER=hrwhats. The token lives in the
// server environment only and is never logged. Business-initiated messages
// always use a Meta-approved template (see src/config/whatsappTemplates.js).
// Provider payloads contain phone numbers and message text, so only HTTP status
// codes are ever logged or surfaced.
import * as waslatech from './waslatechService.js';
import { buildTemplateParameters, resolveWhatsAppTemplate } from '../config/whatsappTemplates.js';
import { log } from '../utils/logger.js';

const PROVIDER = 'hrwhats';
const DEFAULT_BASE_URL = 'https://app.hrwhats.com/api';
const REQUEST_TIMEOUT_MS = 30000;
const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 422]);

// Same normalisation as env.js validation, so 'HRwhats ' selects HRwhats too.
export function isSelected() {
  return String(process.env.WHATSAPP_NOTIFICATION_PROVIDER || '').trim().toLowerCase() === PROVIDER;
}

const token = () => (typeof process.env.HRWHATS_API_TOKEN === 'string' ? process.env.HRWHATS_API_TOKEN.trim() : '');

// Only https base URLs are accepted so the bearer token is never sent in clear text.
function baseUrl() {
  const raw = (process.env.HRWHATS_API_BASE_URL || '').trim() || DEFAULT_BASE_URL;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) { return null; }
    return url.toString().replace(/\/+$/, '');
  } catch { return null; }
}

// No documented status endpoint: readiness is configuration only, no network call.
export function getDeliveryState() {
  if (!token()) { return Promise.resolve({ ready: false, code: 'NOT_CONFIGURED', provider: PROVIDER }); }
  if (!baseUrl()) { return Promise.resolve({ ready: false, code: 'INVALID_BASE_URL', provider: PROVIDER }); }
  return Promise.resolve({ ready: true, code: 'CONFIGURED', provider: PROVIDER });
}

function toE164(phone) {
  return `+${waslatech.normalizeWhatsAppPhone(phone)}`;
}

const nonEmptyString = (value) => (typeof value === 'string' && value.length > 0 ? value : null);

// Meta's response is nested differently depending on the HRwhats endpoint version.
export function extractMessageId(data) {
  return nonEmptyString(data?.data?.data?.messages?.[0]?.id)
    || nonEmptyString(data?.data?.messages?.[0]?.id)
    || nonEmptyString(data?.messages?.[0]?.id)
    || nonEmptyString(data?.data?.data?.chat?.wam_id)
    || nonEmptyString(data?.data?.chat?.wam_id)
    || null;
}

const failure = (error, status) => ({ success: false, error, status, provider: PROVIDER });

// The provider's own short explanation of a rejection, safe to store: no long
// digit runs (phone numbers, ids) and never more than a line.
export function providerDetail(data) {
  const raw = [data?.error?.message, data?.message, data?.error, data?.errors?.[0]?.message]
    .find(value => typeof value === 'string' && value.trim());
  if (!raw) { return null; }
  return raw.replace(/\s+/g, ' ').replace(/\d{6,}/g, '***').trim().slice(0, 140) || null;
}

async function post(path, payload, options) {
  const authToken = token();
  const base = baseUrl();
  if (!authToken || !base) { return failure('HRwhats is not configured', 'failed'); }
  const fetchImpl = options.fetchImpl || fetch;
  try {
    const response = await fetchImpl(`${base}${path}`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = await response.json().catch(() => null);
    const messageId = response.ok ? extractMessageId(data) : null;
    if (messageId) {
      return { success: true, messageId, status: 'accepted', provider: PROVIDER };
    }
    const status = response.ok ? 'unknown'
      : NON_RETRYABLE_STATUSES.has(response.status) ? 'failed'
        : response.status === 429 || response.status === 408 || response.status >= 500 ? 'unknown'
          : 'failed';
    log.warn('[hrwhats] message not accepted', { httpStatus: response.status, outcome: status });
    const result = failure(`HRwhats request failed (HTTP ${response.status})`, status);
    result.httpStatus = response.status;
    result.providerDetail = providerDetail(data);
    // 401/403: the key is wrong or revoked; 429: rate limited. The request was
    // rejected, so nothing was sent and the job can safely go back to the queue.
    if (response.status === 401 || response.status === 403) { result.providerHalt = 'auth'; }
    else if (response.status === 429) { result.providerHalt = 'rate_limited'; }
    return result;
  } catch {
    // Never automatically retry an ambiguous POST; it may already be accepted.
    log.warn('[hrwhats] delivery outcome unknown', { code: 'REQUEST_FAILED' });
    return failure('HRwhats delivery outcome unknown; check the provider before retrying', 'unknown');
  }
}

// Header image links must be plain https URLs (no credentials, no fragments).
export function isValidHeaderImageUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) { return false; }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && Boolean(url.hostname);
  } catch { return false; }
}

export async function sendTemplateMessage(phone, {
  name, language = 'ar', parameters = [], headerImageUrl = null,
} = {}, options = {}) {
  let to;
  try { to = toE164(phone); }
  catch { return failure('Invalid phone number', 'failed'); }
  if (typeof name !== 'string' || !/^[a-z0-9_]{1,512}$/.test(name)) {
    return failure('Invalid template name', 'failed');
  }
  if (typeof language !== 'string' || !/^[A-Za-z]{2,3}(_[A-Za-z]{2,4})?$/.test(language)) {
    return failure('Invalid template language', 'failed');
  }
  if (!Array.isArray(parameters) || parameters.some((value) => typeof value !== 'string' || !value)) {
    return failure('Invalid template parameters', 'failed');
  }
  if (headerImageUrl !== null && headerImageUrl !== undefined && !isValidHeaderImageUrl(headerImageUrl)) {
    return failure('Invalid template header image', 'failed');
  }
  const template = { name, language: { code: language } };
  const components = [];
  if (headerImageUrl) {
    // Meta Cloud API format, passed through by HRwhats. The URL is never logged.
    components.push({ type: 'header', parameters: [{ type: 'image', image: { link: headerImageUrl } }] });
  }
  if (parameters.length > 0) {
    components.push({ type: 'body', parameters: parameters.map((text) => ({ type: 'text', text })) });
  }
  if (components.length > 0) { template.components = components; }
  const result = await post('/send/template', { phone: to, template }, options);
  return result;
}

// Free text only works inside the 24h customer-service window; not used by the queue.
export async function sendSessionTextMessage(phone, text, options = {}) {
  let to;
  try { to = toE164(phone); }
  catch { return failure('Invalid phone number', 'failed'); }
  if (typeof text !== 'string' || !text.trim()) { return failure('Message text is required', 'failed'); }
  const result = await post('/send', { phone: to, message: text }, options);
  return result;
}

// Queue path: options.eventType selects the approved template; the queued body
// ("title\ndetails") becomes the two template variables. options.headerImageUrl
// (initiative card) switches initiative jobs to the image-header template when
// HRWHATS_TEMPLATE_INITIATIVE is configured; otherwise it is ignored.
export async function sendWhatsAppMessage(phone, text, options = {}) {
  if (typeof text !== 'string' || !text.trim()) { return failure('Message text is required', 'failed'); }
  const headerImage = typeof options.headerImageUrl === 'string' && options.headerImageUrl.length > 0;
  const template = resolveWhatsAppTemplate(options.eventType, { campaign: Boolean(options.campaignId), headerImage });
  const result = await sendTemplateMessage(phone, {
    name: template.name,
    language: template.language,
    parameters: buildTemplateParameters(text),
    ...(template.key === 'initiative' ? { headerImageUrl: options.headerImageUrl } : {}),
  }, options);
  return result;
}
