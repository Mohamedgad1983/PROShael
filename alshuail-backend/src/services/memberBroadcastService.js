// Member broadcasts (news / initiatives).
//
// Inbox rows go to every targeted active member with metadata {"whatsapp":"skip"}
// so the notifications trigger never turns a broadcast into a marketing
// WhatsApp message on its own. WhatsApp is sent only when the admin explicitly
// asks for it, as an idempotent campaign through the delivery queue.
import { createHash } from 'node:crypto';
import { query } from './database.js';
import { log } from '../utils/logger.js';
import { WHATSAPP_CAMPAIGN_ROLES } from '../config/whatsappTemplates.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const WHATSAPP_SUMMARY_LIMIT = 300;

/** Stable UUID (v5 layout) derived from a name; the same post always maps to the same campaign. */
export function deterministicUuid(name) {
  const hex = createHash('sha256').update(String(name)).digest('hex').slice(0, 32).split('');
  hex[12] = '5';
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function campaignIdFor(id, name) {
  return UUID.test(String(id || '')) ? String(id).toLowerCase() : deterministicUuid(name);
}

/** Plain short text: strips tags, collapses whitespace, caps the length on a word. */
export function shortSummary(text, limit = WHATSAPP_SUMMARY_LIMIT) {
  const plain = String(text || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
  if (plain.length <= limit) { return plain; }
  const cut = plain.slice(0, limit - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > limit / 2 ? cut.slice(0, space) : cut).trim()}…`;
}

export function whatsappBody(title, summary) {
  const head = String(title || '').replace(/\s+/g, ' ').trim() || 'إعلان';
  const details = shortSummary(summary);
  return details ? `${head}\n${details}` : head;
}

/**
 * The inbox fan-out is only safe when the notifications trigger honours
 * metadata.whatsapp = 'skip' (migration 20261210). Without it every inbox row
 * would queue a WhatsApp message to every member.
 */
export async function broadcastInboxIsSafe(executor = query) {
  const { rows } = await executor(
    `SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'notifications_whatsapp_queue' AND NOT tgisinternal) AS has_trigger,
            EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'enqueue_notification_whatsapp'
                     AND prosrc LIKE '%''skip''%') AS honors_skip`
  );
  const state = rows[0] || {};
  return !state.has_trigger || state.honors_skip === true;
}

/**
 * @param {object} options
 * @param {string} options.keyPrefix  e.g. `news:<id>` (member id is appended)
 * @param {string[]|null} options.memberIds restrict to these members (still active only)
 */
export async function broadcastToMembers({
  keyPrefix,
  title,
  message,
  summary = message,
  type,
  notificationType,
  eventType,
  priority = 'normal',
  relatedId = null,
  relatedType = null,
  actionUrl = null,
  icon = null,
  metadata = {},
  memberIds = null,
  sendWhatsApp = false,
  campaignId = null,
  createdBy = null,
}, executor = query) {
  if (!keyPrefix || !title) { throw new TypeError('broadcast keyPrefix and title are required'); }
  const scope = Array.isArray(memberIds) ? memberIds.map(String) : null;
  const result = { inbox_created: 0, inbox_skipped_reason: null, whatsapp_requested: sendWhatsApp === true,
    whatsapp_queued: 0, whatsapp_failed: 0, whatsapp_skipped_reason: null };

  if (await broadcastInboxIsSafe(executor)) {
    const inserted = await executor(
      `INSERT INTO notifications (
         member_id, user_id, title, title_ar, message, message_ar,
         type, notification_type, priority, is_read, read,
         related_id, related_type, action_url, icon, metadata,
         status, sent_at, created_at, idempotency_key
       )
       SELECT m.id, NULL, $1, $1, $2, $2,
              $3, $4, $5, false, false,
              $6, $7, $8, $9, $10::jsonb,
              'sent', NOW(), NOW(), $11 || m.id::text
         FROM members m
        WHERE m.is_active = true AND m.membership_status = 'active'
          AND ($12::text[] IS NULL OR m.id::text = ANY($12::text[]))
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING member_id`,
      [title, message || '', type, notificationType, priority, relatedId, relatedType, actionUrl, icon,
        JSON.stringify({ ...metadata, whatsapp: 'skip' }), `${keyPrefix}:`, scope]
    );
    result.inbox_created = inserted.rows.length;
  } else {
    result.inbox_skipped_reason = 'whatsapp_skip_migration_missing';
    log.warn('[broadcast] member inbox fan-out skipped: notifications trigger does not honour whatsapp skip');
  }

  if (sendWhatsApp !== true) { return result; }
  // Loaded lazily so inbox-only broadcasts do not depend on the WhatsApp provider stack.
  const { enqueueWhatsApp, whatsappQueueEnabled } = await import('./whatsappQueueService.js');
  if (!whatsappQueueEnabled()) {
    result.whatsapp_skipped_reason = 'whatsapp_queue_disabled';
    return result;
  }
  const { rows: recipients } = await executor(
    `SELECT m.id FROM members m
      WHERE m.is_active = true AND m.membership_status = 'active'
        AND ($1::text[] IS NULL OR m.id::text = ANY($1::text[]))
      ORDER BY m.id`,
    [scope]
  );
  const body = whatsappBody(title, summary);
  for (const recipient of recipients) {
    try {
      await enqueueWhatsApp({
        memberId: recipient.id, body, eventType, campaignId, createdBy,
        idempotencyKey: `${keyPrefix}:${recipient.id}`,
      }, executor);
      result.whatsapp_queued++;
    } catch (error) {
      result.whatsapp_failed++;
      log.warn('[broadcast] could not queue WhatsApp message', { code: error.code || 'ENQUEUE_FAILED' });
    }
  }
  return result;
}

export const canSendWhatsAppCampaign = (role) => WHATSAPP_CAMPAIGN_ROLES.includes(String(role || ''));

/**
 * Route wrapper: never throws (a failed fan-out must not block the existing
 * push broadcast) and only queues WhatsApp for roles allowed to send paid
 * campaigns; other roles still get the inbox fan-out.
 */
export async function broadcastToMembersSafely(options, { requesterRole = null } = {}, executor = query) {
  const requested = options?.sendWhatsApp === true;
  const allowed = canSendWhatsAppCampaign(requesterRole);
  try {
    const result = await broadcastToMembers({ ...options, sendWhatsApp: requested && allowed }, executor);
    if (requested && !allowed) {
      result.whatsapp_requested = true;
      result.whatsapp_skipped_reason = 'forbidden_role';
    }
    return result;
  } catch (error) {
    log.warn('[broadcast] member broadcast failed', { code: error.code || 'BROADCAST_FAILED' });
    return { inbox_created: 0, inbox_skipped_reason: 'broadcast_failed', whatsapp_requested: requested,
      whatsapp_queued: 0, whatsapp_failed: 0, whatsapp_skipped_reason: requested ? 'broadcast_failed' : null };
  }
}
