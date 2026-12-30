import { randomUUID } from 'node:crypto';
import { getClient, query } from './database.js';
import { normalizeWhatsAppPhone } from './waslatechService.js';
import * as waslatech from './waslatechService.js';
import * as hrwhats from './hrwhatsService.js';
import { log } from '../utils/logger.js';
import { WHATSAPP_CAMPAIGN_ROLES, initiativeCardApplies } from '../config/whatsappTemplates.js';

export { WHATSAPP_CAMPAIGN_ROLES };

export const whatsappQueueEnabled = () => process.env.WHATSAPP_QUEUE_ENABLED === 'true';
const LOCK_ID = 19092026;
const eventColumns = Object.freeze({
  payment_reminder: 'payment_reminders', payment_receipt: 'payment_receipts',
  subscription_payment_confirmed: 'payment_receipts', initiative_payment_confirmed: 'initiative_payment_receipts',
  event_invitation: 'event_invitations', diya_update: 'diya_updates',
  general_announcement: 'general_announcements', initiative_contributor_thanked: 'general_announcements',
  news_announcement: 'general_announcements', initiative_announcement: 'general_announcements',
  financing_installment_reminder: 'financing_updates', family_financing_status_update: 'financing_updates',
  legal_document_signature_requested: 'document_signature_requests', crisis_alert: 'crisis_alerts',
  legal_document_completed: 'document_signature_requests',
  balance_adjustment: 'payment_receipts', payment_approved: 'payment_receipts', payment_rejected: 'payment_receipts',
});
// One-off transactional notices about the member's own request: only
// enable_whatsapp=false suppresses them (no category toggle exists for them,
// and the marketing opt-out must not hide them).
const ALWAYS_ON_EVENT_TYPES = new Set([
  'member_registration_approved', 'member_registration_rejected', 'family_tree_addition_reviewed',
]);
const ALWAYS_ON_EVENT_PREFIXES = ['marriage_support'];
/** Member preference column gating an event type; null = only enable_whatsapp applies. */
export function eventPreferenceColumn(eventType) {
  const type = typeof eventType === 'string' ? eventType : '';
  if (Object.hasOwn(eventColumns, type)) { return eventColumns[type]; }
  if (type.startsWith('tayseer_')) { return 'financing_updates'; }
  if (ALWAYS_ON_EVENT_TYPES.has(type) || ALWAYS_ON_EVENT_PREFIXES.some((prefix) => type.startsWith(prefix))) { return null; }
  return 'general_announcements';
}

// Staff review alerts go to staff (who may also be members): member category
// preferences never suppress them, only enable_whatsapp=false does.
const isStaffEvent = (eventType) => typeof eventType === 'string' && eventType.startsWith('staff_');
// Small provider-agnostic gap between sends inside one batch (batch size and
// interval stay controlled by whatsapp_delivery_settings).
export function sendPacingMs(value = process.env.WHATSAPP_QUEUE_SEND_DELAY_MS) {
  const ms = value === undefined || value === '' ? 500 : Number(value);
  return Number.isFinite(ms) ? Math.min(5000, Math.max(0, Math.trunc(ms))) : 500;
}
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// Provider readiness before claiming a job. WaslaTech keeps its device-queue
// gate; HRwhats has no status endpoint, so it is ready when configured.
async function providerReady(force) {
  if (hrwhats.isSelected()) { return (await hrwhats.getDeliveryState()).ready === true; }
  if (waslatech.isSelected()) {
    const state = force ? await waslatech.getDeliveryState({ force:true }) : await waslatech.getDeliveryState();
    return state.ready && !(state.queued >= 5);
  }
  return true;
}
export function validateWhatsAppSettings({ enabled, batch_size, interval_seconds }) {
  if (typeof enabled !== 'boolean' || !Number.isInteger(batch_size) || batch_size < 1 || batch_size > 100
      || !Number.isInteger(interval_seconds) || interval_seconds < 60 || interval_seconds > 86400) {
    throw Object.assign(new Error('حدد من ١ إلى ١٠٠ رسالة وفاصلًا من ٦٠ إلى ٨٦٤٠٠ ثانية'), { statusCode: 400 });
  }
  return { enabled, batch_size, interval_seconds };
}
export async function enqueueWhatsApp({ memberId = null, phone = null, body, eventType = 'general_announcement',
  idempotencyKey = randomUUID(), campaignId = null, scheduledAt = null, createdBy = null }, executor = query) {
  if (typeof body !== 'string' || !body.trim() || body.length > 4096 || (!memberId && !phone)) {
    throw Object.assign(new Error('بيانات رسالة واتساب غير صالحة'), { statusCode: 400 });
  }
  const { rows } = await executor(`INSERT INTO whatsapp_delivery_queue
    (member_id, phone, body, event_type, idempotency_key, campaign_id, scheduled_at, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz,NOW()),$8)
    ON CONFLICT (idempotency_key) DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key RETURNING id,status`,
  [memberId, phone ? normalizeWhatsAppPhone(phone) : null, body.trim(), eventType, idempotencyKey, campaignId, scheduledAt, createdBy]);
  return { success: true, messageId: rows[0].id, status: rows[0].status, provider: 'whatsapp_queue', queued: true };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Signed card URL when the campaign id is an existing, non-archived initiative;
// null otherwise (reminders use deterministic ids, admin campaigns random ones),
// so those jobs keep the announcement template.
async function lookupInitiativeCardUrl(client, campaignId) {
  if (typeof campaignId !== 'string' || !UUID_RE.test(campaignId)) { return null; }
  try {
    const found = (await client.query('SELECT id FROM initiatives WHERE id=$1 AND archived_at IS NULL LIMIT 1', [campaignId])).rows[0];
    if (!found) { return null; }
    const { buildInitiativeCardUrl } = await import('./initiativeCardImage.js');
    return buildInitiativeCardUrl(String(found.id).toLowerCase());
  } catch {
    log.warn('[whatsapp-queue] initiative card lookup failed; using announcement template', { code: 'INITIATIVE_CARD_LOOKUP' });
    return null;
  }
}

// One session lock serializes ALL server processes, including deployments.
// Why a job ended failed or unknown, in the queue's small vocabulary, plus the
// provider's HTTP status and short message when there is one.
export function failureOf(status, result = {}) {
  if (status !== 'failed' && status !== 'unknown') { return { reason: null, detail: null }; }
  if (result.failureReason === 'no_phone') { return { reason: 'no_phone', detail: null }; }
  const parts = [];
  if (Number.isInteger(result.httpStatus)) { parts.push(`HTTP ${result.httpStatus}`); }
  if (typeof result.providerDetail === 'string' && result.providerDetail.trim()) { parts.push(result.providerDetail.trim()); }
  return {
    reason: status === 'unknown' ? 'outcome_unknown' : 'provider_rejected',
    detail: parts.join(' · ').slice(0, 200) || null,
  };
}

// A job left sending after a crash is ambiguous and never automatically resent.
export async function processWhatsAppBatch(deps = {}) {
  const client = await (deps.getClient || getClient)();
  let locked = false;
  let attempted = 0;
  try {
    const lock = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_ID]);
    locked = lock.rows[0]?.locked === true;
    if (!locked) { return { attempted: 0 }; }
    await client.query("UPDATE whatsapp_delivery_queue SET status='unknown',failure_reason='outcome_unknown',completed_at=NOW() WHERE status='sending'");
    const settings = (await client.query('SELECT *, next_batch_at <= NOW() AS due FROM whatsapp_delivery_settings WHERE id=true')).rows[0];
    if (!settings?.enabled || !settings.due) { return { attempted: 0 }; }
    if (!deps.send && !(await providerReady(false))) { return { attempted:0 }; }
    const send = deps.send || (await import('./notificationService.js')).deliverWhatsAppNotification;
    const pacingMs = sendPacingMs(deps.pacingMs);
    const wait = deps.sleep || sleep;
    let paceNext = false;
    const initiativeCards = new Map();
    for (let index = 0; index < settings.batch_size; index++) {
      // Pace before claiming the next job so nothing sits in 'sending' while waiting.
      if (paceNext && pacingMs > 0) { await wait(pacingMs); }
      paceNext = false;
      if (!deps.send && !(await providerReady(true))) { break; }
      const active = (await client.query('SELECT enabled FROM whatsapp_delivery_settings WHERE id=true')).rows[0];
      if (!active?.enabled) { break; }
      const { rows } = await client.query(`UPDATE whatsapp_delivery_queue SET status='sending',started_at=NOW()
        WHERE id=(SELECT id FROM whatsapp_delivery_queue WHERE status='pending' AND scheduled_at<=NOW()
          ORDER BY scheduled_at,created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
      const job = rows[0];
      if (!job) { break; }
      // Reserve the cooldown before the network request, also surviving a crash.
      await client.query("UPDATE whatsapp_delivery_settings SET next_batch_at=NOW()+($1::text||' seconds')::interval WHERE id=true", [settings.interval_seconds]);
      let result;
      let phone = job.phone;
      if (job.member_id) {
        const recipient = (await client.query(`SELECT m.phone,m.whatsapp_number,m.is_active,to_jsonb(p) AS preferences
          FROM members m LEFT JOIN user_notification_preferences p ON p.member_id=m.id WHERE m.id=$1`, [job.member_id])).rows[0];
        const prefs = recipient?.preferences;
        if (isStaffEvent(job.event_type)) {
          // Staff alerts carry the resolved staff phone; the linked member row is optional.
          if (prefs?.enable_whatsapp === false || (!job.phone && !recipient)) { result = { skipped: true }; }
          phone = job.phone || recipient?.whatsapp_number || recipient?.phone;
        } else {
          const eventColumn = eventPreferenceColumn(job.event_type);
          if (!recipient || recipient.is_active === false || prefs?.enable_whatsapp === false
              || (eventColumn && prefs?.[eventColumn] === false)) {
            result = { skipped: true };
          }
          phone = recipient?.whatsapp_number || recipient?.phone || job.phone;
        }
        // Honor quiet hours at delivery, not only when a campaign is scheduled.
        if (!result && prefs?.quiet_hours_enabled && prefs.quiet_hours_start && prefs.quiet_hours_end) {
          const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
          const start = prefs.quiet_hours_start.slice(0,5), end = prefs.quiet_hours_end.slice(0,5);
          const quiet = start > end ? time >= start || time < end : time >= start && time < end;
          if (quiet) {
            await client.query("UPDATE whatsapp_delivery_queue SET status='pending',started_at=NULL,scheduled_at=NOW()+interval '15 minutes' WHERE id=$1", [job.id]);
            continue;
          }
        }
      }
      // No number to send to: nothing to ask the provider, and the admin must see why.
      if (!result && !(typeof phone === 'string' && phone.trim())) {
        result = { success: false, status: 'failed', failureReason: 'no_phone' };
      }
      if (!result) {
        attempted++;
        paceNext = true;
        const sendOptions = {
          idempotencyKey: job.idempotency_key, eventType: job.event_type, campaignId: job.campaign_id || null,
        };
        // HRwhats initiative card: one lookup per campaign per batch.
        if (job.campaign_id && hrwhats.isSelected() && initiativeCardApplies(job.event_type)) {
          if (!initiativeCards.has(job.campaign_id)) {
            initiativeCards.set(job.campaign_id, await lookupInitiativeCardUrl(client, job.campaign_id));
          }
          const headerImageUrl = initiativeCards.get(job.campaign_id);
          if (headerImageUrl) { sendOptions.headerImageUrl = headerImageUrl; }
        }
        try {
          result = await send(phone, job.body, sendOptions);
        }
        catch { result = { status: 'unknown' }; }
      }
      if (result.providerHalt) {
        // The provider rejected the request outright: requeue this job and stop
        // the batch so the rest of the queue is not burned. A rejected key pauses
        // sending until an admin re-enables it; a rate limit backs off.
        await client.query("UPDATE whatsapp_delivery_queue SET status='pending',started_at=NULL,scheduled_at=NOW()+interval '10 minutes' WHERE id=$1", [job.id]);
        if (result.providerHalt === 'auth') {
          await client.query('UPDATE whatsapp_delivery_settings SET enabled=false,updated_at=NOW() WHERE id=true');
          log.error('[whatsapp-queue] provider rejected credentials; sending paused', { code: 'PROVIDER_AUTH' });
        } else {
          await client.query("UPDATE whatsapp_delivery_settings SET next_batch_at=NOW()+interval '10 minutes' WHERE id=true");
          log.warn('[whatsapp-queue] provider rate limit; backing off', { code: 'PROVIDER_RATE_LIMIT' });
        }
        break;
      }
      const status = result.skipped ? 'skipped' : result.success ? 'accepted' : result.status === 'unknown' ? 'unknown' : 'failed';
      const failure = failureOf(status, result);
      await client.query(`UPDATE whatsapp_delivery_queue SET status=$2,provider_message_id=$3,failure_reason=$4,failure_detail=$5,completed_at=NOW() WHERE id=$1`,
        [job.id, status, result.messageId || null, failure.reason, failure.detail]);
      await client.query("UPDATE whatsapp_delivery_settings SET next_batch_at=NOW()+($1::text||' seconds')::interval WHERE id=true", [settings.interval_seconds]);
    }
    return { attempted };
  } finally {
    try { if (locked) { await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]); } }
    finally { client.release(); }
  }
}
export function startWhatsAppQueueScheduler() {
  if (!whatsappQueueEnabled()) { return null; }
  let running = false;
  const timer = setInterval(async () => {
    if (running) { return; }
    running = true;
    try { await processWhatsAppBatch(); }
    catch (error) { log.error('[whatsapp-queue] worker failed', { code: error.code || 'WORKER_FAILED' }); }
    finally { running = false; }
  }, 5000);
  timer.unref?.();
  return timer;
}
