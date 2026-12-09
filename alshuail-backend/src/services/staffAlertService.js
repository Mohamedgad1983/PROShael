/**
 * Staff review alerts on WhatsApp.
 *
 * Business code calls notifyStaff() AFTER its transaction commits, without
 * awaiting it (fire-and-forget). Each recipient gets one row in
 * whatsapp_delivery_queue with event_type 'staff_<eventType>', which the queue
 * worker delivers with the staff template. This function never throws.
 */
import { query } from './database.js';
import { enqueueWhatsApp, whatsappQueueEnabled } from './whatsappQueueService.js';
import { normalizeWhatsAppPhone } from './waslatechService.js';
import { log } from '../utils/logger.js';

export const FINANCE_REVIEWER_ROLES = Object.freeze(['super_admin', 'financial_manager']);

const MAX_TITLE = 200;
const MAX_BODY = 1500;

function normalizePhone(value) {
  if (typeof value !== 'string' || !value.trim()) { return null; }
  try { return normalizeWhatsAppPhone(value); } catch { return null; }
}

function clip(value, max) {
  const text = String(value ?? '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// Optional columns are read through to_jsonb() so an older schema without
// users.roles / users.member_id / members.user_id / whatsapp_number still works.
function recipientsSql(withTayseer) {
  const tayseerUsers = withTayseer
    ? 'OR u.id::text IN (SELECT ts.user_id FROM tayseer_staff ts WHERE ts.role = ANY($2::text[]))'
    : '';
  const tayseerMembers = withTayseer
    ? 'OR m.id::text IN (SELECT ts.user_id FROM tayseer_staff ts WHERE ts.role = ANY($2::text[]))'
    : '';
  const memberPhone = (alias) => `COALESCE(NULLIF(BTRIM(to_jsonb(${alias})->>'whatsapp_number'), ''),
                                          NULLIF(BTRIM(to_jsonb(${alias})->>'phone'), ''))`;
  const memberActive = (alias) => `COALESCE((to_jsonb(${alias})->>'is_active')::boolean, true)
                                   AND to_jsonb(${alias})->>'deleted_at' IS NULL`;
  return `
    SELECT u.id::text AS user_id,
           NULLIF(BTRIM(to_jsonb(u)->>'phone'), '') AS user_phone,
           lm.id AS member_id,
           lm.phone AS member_phone
      FROM users u
      LEFT JOIN LATERAL (
        SELECT m.id::text AS id, ${memberPhone('m')} AS phone
          FROM members m
         WHERE (m.id::text = to_jsonb(u)->>'member_id' OR to_jsonb(m)->>'user_id' = u.id::text)
           AND ${memberActive('m')}
         ORDER BY (m.id::text = to_jsonb(u)->>'member_id') DESC
         LIMIT 1
      ) lm ON true
     WHERE COALESCE((to_jsonb(u)->>'is_active')::boolean, true)
       AND (to_jsonb(u)->>'role' = ANY($1::text[])
            OR COALESCE(to_jsonb(u)->'roles' ?| $1::text[], false)
            ${tayseerUsers})
    UNION ALL
    SELECT NULL, NULL, m.id::text, ${memberPhone('m')}
      FROM members m
     WHERE ${memberActive('m')}
       AND (to_jsonb(m)->>'role' = ANY($1::text[]) ${tayseerMembers})`;
}

/**
 * Pick the number a recipient is reached on. users.phone wins. The linked
 * member id is always attached so the worker applies that member's
 * enable_whatsapp and quiet hours; for staff_ jobs the worker still delivers
 * to job.phone (the resolved staff number).
 */
function resolveRecipient(row) {
  const userPhone = normalizePhone(row.user_phone);
  const memberPhone = normalizePhone(row.member_phone);
  const phone = userPhone || memberPhone;
  if (!phone) { return null; }
  const linkedMemberId = row.member_id ? String(row.member_id) : null;
  return { phone, memberId: linkedMemberId, userId: row.user_id ? String(row.user_id) : null, linkedMemberId };
}

async function excludedPhones(memberIds, executor) {
  if (!memberIds.length) { return new Set(); }
  const { rows } = await executor(
    `SELECT to_jsonb(m)->>'phone' AS phone, to_jsonb(m)->>'whatsapp_number' AS whatsapp_number
       FROM members m WHERE m.id::text = ANY($1::text[])`,
    [memberIds]
  );
  const phones = new Set();
  for (const row of rows) {
    for (const value of [row.phone, row.whatsapp_number]) {
      const phone = normalizePhone(value);
      if (phone) { phones.add(phone); }
    }
  }
  return phones;
}

/**
 * Queue a WhatsApp review alert for every active staff member holding one of
 * `roles` (or one of `tayseerStaffRoles` in tayseer_staff).
 *
 * `excludeMemberIds` and the optional async `isExcluded({ userId, memberId })`
 * keep a staff member from being alerted about their own request.
 *
 * @returns {Promise<{queued:number, skipped:number, failed:number, recipients:number, disabled?:boolean}>}
 */
export async function notifyStaff({
  roles = FINANCE_REVIEWER_ROLES,
  tayseerStaffRoles = [],
  title,
  body,
  eventType,
  relatedId = null,
  relatedType = null,
  idempotencyKey,
  excludeMemberIds = [],
  isExcluded = null,
} = {}, executor = query) {
  const result = { queued: 0, skipped: 0, failed: 0, recipients: 0 };
  try {
    if (!whatsappQueueEnabled()) { return { ...result, disabled: true }; }
    const cleanTitle = clip(title, MAX_TITLE);
    const cleanBody = clip(body, MAX_BODY);
    const roleList = [...new Set((roles || []).map(String).filter(Boolean))];
    const tayseerRoles = [...new Set((tayseerStaffRoles || []).map(String).filter(Boolean))];
    if (!cleanTitle || !eventType || !idempotencyKey || (!roleList.length && !tayseerRoles.length)) {
      log.warn('[staffAlert] invalid alert skipped', { eventType: eventType || null });
      return result;
    }

    const params = tayseerRoles.length ? [roleList, tayseerRoles] : [roleList];
    const { rows } = await executor(recipientsSql(tayseerRoles.length > 0), params);
    const excludedIds = new Set((excludeMemberIds || []).filter(Boolean).map(String));
    const blockedPhones = await excludedPhones([...excludedIds], executor);
    const message = cleanBody ? `${cleanTitle}\n${cleanBody}` : cleanTitle;
    const seen = new Set();

    for (const row of rows) {
      const recipient = resolveRecipient(row);
      if (!recipient) { result.skipped++; continue; }
      if (seen.has(recipient.phone)) { continue; }
      seen.add(recipient.phone);
      if ((recipient.linkedMemberId && excludedIds.has(recipient.linkedMemberId)) || blockedPhones.has(recipient.phone)) {
        result.skipped++;
        continue;
      }
      if (isExcluded) {
        let excluded = true;
        try {
          excluded = await isExcluded({ userId: recipient.userId, memberId: recipient.linkedMemberId });
        } catch (error) {
          // Unknown ownership: do not alert rather than risk a self-review alert.
          log.warn('[staffAlert] exclusion check failed', { eventType, error: error.message });
        }
        if (excluded) { result.skipped++; continue; }
      }
      result.recipients++;
      try {
        await enqueueWhatsApp({
          phone: recipient.phone,
          memberId: recipient.memberId,
          body: message,
          eventType: `staff_${eventType}`,
          idempotencyKey: `staff:${idempotencyKey}:${recipient.phone}`,
        }, executor);
        result.queued++;
      } catch (error) {
        result.failed++;
        log.warn('[staffAlert] enqueue failed', { eventType, relatedType, relatedId, error: error.message });
      }
    }
  } catch (error) {
    log.warn('[staffAlert] staff alert failed', { eventType, relatedType, relatedId, error: error.message });
  }
  return result;
}

/** Fire-and-forget wrapper for business code: never awaited, never throws. */
export function alertStaff(options, executor) {
  Promise.resolve()
    .then(() => notifyStaff(options, executor))
    .catch((error) => log.warn('[staffAlert] dispatch failed', { error: error?.message }));
}

export default { notifyStaff, alertStaff, FINANCE_REVIEWER_ROLES };
