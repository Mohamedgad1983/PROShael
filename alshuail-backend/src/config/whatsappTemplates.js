// Meta-approved WhatsApp templates used by the HRwhats provider.
// Business-initiated WhatsApp must use an approved template, so every queued
// event maps to one of three Arabic templates with exactly two body variables:
// {{1}} = title, {{2}} = details. Template names are overridable by env so the
// owner can rename them in Meta without a code change.
//
// Proposed Arabic bodies (submit to Meta as written):
//   update (UTILITY):
//     "السلام عليكم،\nلديك تحديث جديد من صندوق عائلة شعيل:\n*{{1}}*\n{{2}}\nللتفاصيل افتح تطبيق الصندوق."
//   announcement (MARKETING):
//     "السلام عليكم،\nإعلان من صندوق عائلة شعيل:\n*{{1}}*\n{{2}}\nللمزيد افتح تطبيق الصندوق."
//   staff (UTILITY):
//     "تنبيه لفريق صندوق عائلة شعيل:\n*{{1}}*\n{{2}}\nيرجى المراجعة من لوحة التحكم."
//
// Optional initiative card template (feature OFF unless HRWHATS_TEMPLATE_INITIATIVE
// is set, e.g. HRWHATS_TEMPLATE_INITIATIVE=alshuail_initiative). Create it in
// HRwhats/Meta exactly as:
//   name: alshuail_initiative   category: MARKETING   language: ar
//   header: IMAGE (sample: any 1200x628 PNG; at send time the header link is the
//           signed card https://api.alshailfund.com/i/card/<initiativeId>.<sig>.png)
//   body:
//     "السلام عليكم،\nمبادرة جديدة من صندوق عائلة شعيل:\n*{{1}}*\n{{2}}\nللمساهمة حمّل تطبيق الصندوق، أو اضغط «قائمة»."
//   buttons (static, defined in the template, no send-time parameters):
//     URL          "تحميل التطبيق"  https://apps.apple.com/app/id6757306315
//     QUICK_REPLY  "قائمة"
// Used only for 'initiative_announcement' jobs whose campaign_id is the id of an
// existing (non-archived) initiative; reminder broadcasts (deterministic
// campaign ids) and admin campaigns fall back to the announcement template.

export const WHATSAPP_TEMPLATE_DEFAULTS = Object.freeze({
  update: Object.freeze({ env: 'HRWHATS_TEMPLATE_UPDATE', name: 'alshuail_update', category: 'UTILITY' }),
  announcement: Object.freeze({ env: 'HRWHATS_TEMPLATE_ANNOUNCEMENT', name: 'alshuail_announcement', category: 'MARKETING' }),
  staff: Object.freeze({ env: 'HRWHATS_TEMPLATE_STAFF', name: 'alshuail_staff_alert', category: 'UTILITY' }),
});

// Broadcasts the admin explicitly chose to send on WhatsApp, plus invitations
// (promotional by Meta's definition, so they must not ride the UTILITY template).
export const ANNOUNCEMENT_EVENT_TYPES = Object.freeze([
  'general_announcement',
  'news_announcement',
  'initiative_announcement',
  'initiative_contributor_thanked',
  'event_invitation',
]);

// Roles allowed to queue paid WhatsApp campaigns/broadcasts to many members
// (admin campaigns page, news and initiative "send on WhatsApp too").
export const WHATSAPP_CAMPAIGN_ROLES = Object.freeze(['super_admin', 'financial_manager']);

export const STAFF_EVENT_PREFIX = 'staff_';
export const TITLE_MAX_LENGTH = 60;
// Meta caps the rendered body at 1024 characters. The longest fixed template
// text is 83 characters (update), so 60 + 850 + 83 stays under the limit.
export const DETAILS_MAX_LENGTH = 850;
const DEFAULT_TITLE = 'إشعار';
const EMPTY_PARAMETER = '—';
const ELLIPSIS = '…';

const envName = (variable, fallback) => {
  const value = typeof process.env[variable] === 'string' ? process.env[variable].trim() : '';
  return value || fallback;
};

export function isStaffEventType(eventType) {
  return typeof eventType === 'string' && eventType.startsWith(STAFF_EVENT_PREFIX);
}

// Admin campaigns carry free text to many members, so they always use the
// MARKETING template whatever event_type the admin picked.
export function getTemplateKey(eventType, { campaign = false } = {}) {
  if (isStaffEventType(eventType)) { return 'staff'; }
  if (campaign || ANNOUNCEMENT_EVENT_TYPES.includes(eventType)) { return 'announcement'; }
  return 'update';
}

export const INITIATIVE_TEMPLATE_ENV = 'HRWHATS_TEMPLATE_INITIATIVE';
export const INITIATIVE_CARD_EVENT_TYPE = 'initiative_announcement';

/** Configured initiative card template name, or null when the feature is off. */
export function initiativeTemplateName() {
  const value = typeof process.env[INITIATIVE_TEMPLATE_ENV] === 'string' ? process.env[INITIATIVE_TEMPLATE_ENV].trim() : '';
  return value || null;
}

/** True when this event type may be sent with the initiative card template. */
export function initiativeCardApplies(eventType) {
  return eventType === INITIATIVE_CARD_EVENT_TYPE && initiativeTemplateName() !== null;
}

// options.headerImage = true only when the caller resolved a card image for an
// existing initiative; otherwise the usual template applies unchanged.
export function resolveWhatsAppTemplate(eventType, options = {}) {
  if (options.headerImage === true && initiativeCardApplies(eventType)) {
    return {
      key: 'initiative',
      name: initiativeTemplateName(),
      language: envName('HRWHATS_TEMPLATE_LANG', 'ar'),
    };
  }
  const key = getTemplateKey(eventType, options);
  const definition = WHATSAPP_TEMPLATE_DEFAULTS[key];
  return {
    key,
    name: envName(definition.env, definition.name),
    language: envName('HRWHATS_TEMPLATE_LANG', 'ar'),
  };
}

// Meta rejects parameters containing newlines, tabs, more than four
// consecutive spaces, or empty text.
export function sanitizeTemplateParameter(value, maxLength) {
  let text = typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
  text = text
    .replace(/\r\n?|\n/g, ' - ')
    .replace(/[\t\v\f\u00a0\u2028\u2029]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/(?:\s*-\s*){2,}/g, ' - ')
    .trim()
    .replace(/^-\s*/, '')
    .replace(/\s*-$/, '')
    .trim();
  if (!text) { return EMPTY_PARAMETER; }
  const chars = Array.from(text);
  if (chars.length <= maxLength) { return text; }
  let cut = chars.slice(0, maxLength - 1).join('');
  const lastSpace = cut.lastIndexOf(' ');
  // Prefer a word boundary unless it would discard most of the text.
  if (lastSpace >= Math.floor(maxLength / 2)) { cut = cut.slice(0, lastSpace); }
  cut = cut.replace(/[\s-]+$/, '');
  return cut ? `${cut}${ELLIPSIS}` : EMPTY_PARAMETER;
}

// Queued bodies are "title\nmessage" (see enqueue_notification_whatsapp).
export function buildTemplateParameters(body) {
  const text = typeof body === 'string' ? body.replace(/\r\n?/g, '\n') : '';
  const newline = text.indexOf('\n');
  const title = newline === -1 ? DEFAULT_TITLE : text.slice(0, newline);
  const details = newline === -1 ? text : text.slice(newline + 1);
  return [
    sanitizeTemplateParameter(title, TITLE_MAX_LENGTH),
    sanitizeTemplateParameter(details, DETAILS_MAX_LENGTH),
  ];
}
