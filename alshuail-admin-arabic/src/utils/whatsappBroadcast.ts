// Helpers for the optional WhatsApp copy of news / initiative broadcasts.
// The backend may report WhatsApp results in a few shapes; read them defensively.

export const WHATSAPP_BROADCAST_LABEL = 'إرسال على واتساب أيضًا (رسالة تسويقية مدفوعة)';
export const WHATSAPP_BROADCAST_HINT =
  'يُرسل عبر قالب إعلان معتمد من Meta، ويُحتسب كرسالة تسويقية مدفوعة لكل عضو. تُراعى تفضيلات الأعضاء وساعات الهدوء.';

// Must match WHATSAPP_CAMPAIGN_ROLES in the backend (src/config/whatsappTemplates.js).
export const WHATSAPP_BROADCAST_ROLES: readonly string[] = ['super_admin', 'financial_manager'];

/**
 * WhatsApp controls stay hidden until the HRwhats backend is live. Set
 * REACT_APP_ENABLE_WHATSAPP=true in the production build on go-live day.
 */
export const WHATSAPP_UI_ENABLED = process.env.REACT_APP_ENABLE_WHATSAPP === 'true';

/** UI hint only; the backend enforces the same role list. */
export function canSendWhatsAppBroadcast(): boolean {
  if (!WHATSAPP_UI_ENABLED) return false;
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('user') : null;
    const role = stored ? (JSON.parse(stored) as { role?: unknown }).role : null;
    return typeof role === 'string' && WHATSAPP_BROADCAST_ROLES.includes(role);
  } catch {
    return false;
  }
}

const WHATSAPP_SKIP_REASONS_AR: Record<string, string> = {
  whatsapp_queue_disabled: 'طابور واتساب غير مفعّل على الخادم',
  forbidden_role: 'إرسال واتساب الجماعي متاح للمشرف العام والمدير المالي فقط',
  broadcast_failed: 'تعذر تنفيذ الإرسال الجماعي',
};

const INBOX_SKIP_REASONS_AR: Record<string, string> = {
  whatsapp_skip_migration_missing: 'لم تُنشأ إشعارات الأعضاء داخل التطبيق: يلزم تطبيق ترحيل قاعدة البيانات 20261210',
  broadcast_failed: 'تعذر إنشاء إشعارات الأعضاء داخل التطبيق',
};

/** Arabic note when the member inbox fan-out was skipped (empty string otherwise). */
export function formatInboxSkippedReason(data: unknown): string {
  const root = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const reason = root.inbox_skipped_reason;
  if (typeof reason !== 'string' || !reason) return '';
  return INBOX_SKIP_REASONS_AR[reason] || `لم تُنشأ إشعارات الأعضاء داخل التطبيق (${reason})`;
}

export type WhatsAppBroadcastResult = {
  requested: boolean;
  queued: number | null;
  skipped: number | null;
  campaignId: string | null;
  error: string | null;
};

const toCount = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
};

const firstCount = (source: Record<string, unknown> | undefined, keys: string[]): number | null => {
  if (!source) return null;
  for (const key of keys) {
    const value = toCount(source[key]);
    if (value !== null) return value;
  }
  return null;
};

export function readWhatsAppBroadcastResult(data: unknown, requested: boolean): WhatsAppBroadcastResult {
  const root = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const nested = root.whatsapp && typeof root.whatsapp === 'object'
    ? (root.whatsapp as Record<string, unknown>)
    : undefined;
  const queued = firstCount(nested, ['queued', 'enqueued', 'count', 'recipient_count', 'total'])
    ?? firstCount(root, ['whatsapp_queued', 'whatsapp_enqueued', 'whatsapp_count']);
  const skipped = firstCount(nested, ['skipped', 'skipped_count', 'failed'])
    ?? firstCount(root, ['whatsapp_skipped', 'whatsapp_failed']);
  const campaignSource = nested?.campaign_id ?? root.whatsapp_campaign_id;
  const reason = nested?.skipped_reason ?? root.whatsapp_skipped_reason;
  const reasonText = typeof reason === 'string' && reason
    ? (WHATSAPP_SKIP_REASONS_AR[reason] || reason)
    : undefined;
  const errorSource = nested?.error ?? nested?.message_ar ?? root.whatsapp_error ?? reasonText;
  return {
    requested,
    queued,
    skipped,
    campaignId: typeof campaignSource === 'string' ? campaignSource : null,
    error: typeof errorSource === 'string' ? errorSource : null,
  };
}

export function formatWhatsAppBroadcastSummary(result: WhatsAppBroadcastResult): string {
  if (!result.requested) return '';
  if (result.error) return `واتساب: لم تُرسل الرسائل (${result.error})`;
  if (result.queued === null) return 'واتساب: طُلب الإرسال، تابع الحالة من صفحة رسائل واتساب.';
  const skipped = result.skipped ? ` · تعذر إضافتها: ${result.skipped}` : '';
  return `واتساب: أُضيفت ${result.queued} رسالة إلى طابور الإرسال${skipped}`;
}
