// Member-facing Tayseer status notices. Each notice is a member inbox row
// (the notifications trigger queues the WhatsApp copy) plus a best-effort push.
// Idempotent per request + event (+ optional suffix such as an installment id),
// and never throws into the business flow: call it after the transaction commits.
import { persistIdempotentMemberNotification, sendPushNotification } from './notificationService.js';
import { log } from '../utils/logger.js';

const ref = (request) => (request?.request_number ? ` رقم ${request.request_number}` : '');

export const TAYSEER_MEMBER_NOTICES = Object.freeze({
  received: (r) => ({
    title: 'تم استلام طلب تيسير',
    body: `استلمنا طلب تيسير${ref(r)} وسيُراجع من اللجنة المختصة، وسنبلغك بأي تحديث.`,
    priority: 'normal',
  }),
  in_review: (r) => ({
    title: 'طلب تيسير قيد المراجعة',
    body: `بدأت مراجعة طلب تيسير${ref(r)}، وسنبلغك بالنتيجة.`,
    priority: 'normal',
  }),
  needs_supplement: (r) => ({
    title: 'طلب تيسير يحتاج استكمال',
    body: `يحتاج طلب تيسير${ref(r)} إلى استكمال بيانات أو مستندات. افتح الطلب في التطبيق لمعرفة المطلوب.`,
    priority: 'high',
  }),
  approved: (r) => ({
    title: 'تم اعتماد طلب تيسير',
    body: `تم اعتماد طلب تيسير${ref(r)}، وجارٍ العمل على شراء السلعة. سنبلغك عند جاهزية العقد.`,
    priority: 'high',
  }),
  rejected: (r) => ({
    title: 'لم يتم اعتماد طلب تيسير',
    body: `نعتذر، لم يتم اعتماد طلب تيسير${ref(r)}. يمكنك الاطلاع على التفاصيل في التطبيق.`,
    priority: 'high',
  }),
  contract_ready: (r) => ({
    title: 'عقد تيسير جاهز للقبول',
    body: `عقد طلب تيسير${ref(r)} جاهز. افتح التطبيق لمراجعته وقبوله.`,
    priority: 'high',
  }),
  installment_collected: (r) => ({
    title: 'تم تحصيل قسط تيسير',
    body: `تم تسجيل تحصيل قسط من أقساط طلب تيسير${ref(r)}. شكرًا لالتزامك.`,
    priority: 'normal',
  }),
  cancelled: (r) => ({
    title: 'تم إلغاء طلب تيسير',
    body: `تم إلغاء طلب تيسير${ref(r)}. للاستفسار تواصل مع إدارة الصندوق.`,
    priority: 'normal',
  }),
  defaulted: (r) => ({
    title: 'تنبيه: تعثر سداد تيسير',
    body: `تجاوز سداد طلب تيسير${ref(r)} مدة التأخر المحددة. يرجى التواصل مع إدارة الصندوق لتسوية المبلغ.`,
    priority: 'high',
  }),
});

/** Staff transition target status -> member notice key (null = no member notice). */
export const TAYSEER_STATUS_NOTICE = Object.freeze({
  submitted: 'received',
  in_review: 'in_review',
  needs_information: 'needs_supplement',
  approved: 'approved',
  rejected: 'rejected',
  awaiting_contract: 'contract_ready',
  cancelled: 'cancelled',
  defaulted: 'defaulted',
});

/**
 * @param {{query: Function}} db pool or client (not inside a transaction that must not abort)
 * @param {{id: string, member_id: string, request_number?: number}} request
 * @param {string} eventKey one of TAYSEER_MEMBER_NOTICES
 * @param {{suffix?: string}} [options] makes repeatable events unique (e.g. installment id)
 */
export async function notifyTayseerMember(db, request, eventKey, { suffix = null } = {}) {
  try {
    const build = Object.hasOwn(TAYSEER_MEMBER_NOTICES, eventKey) ? TAYSEER_MEMBER_NOTICES[eventKey] : null;
    if (!build || !db?.query || !request?.id || !request?.member_id) {
      return { notified: false, reason: 'invalid_notice' };
    }
    const { title, body, priority } = build(request);
    const type = `tayseer_${eventKey}`;
    const idempotencyKey = ['tayseer', request.id, eventKey, suffix].filter(Boolean).join(':');
    const data = { type, request_id: String(request.id), event: eventKey };
    const { created } = await persistIdempotentMemberNotification(request.member_id, {
      title, body, type, priority,
      relatedId: request.id, relatedType: 'tayseer_request', actionUrl: `/tayseer/${request.id}`, data,
    }, { client: db, idempotencyKey });
    if (created) {
      try {
        await sendPushNotification(request.member_id, { title, body }, {
          ...data, related_id: String(request.id), related_type: 'tayseer_request',
        });
      } catch { /* push is best-effort */ }
    }
    return { notified: created === true };
  } catch (error) {
    log.warn('Tayseer member notice failed', { event: eventKey, code: error.code || 'NOTIFY_FAILED' });
    return { notified: false, reason: 'error' };
  }
}
