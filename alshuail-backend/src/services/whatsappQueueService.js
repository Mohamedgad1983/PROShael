import { randomUUID } from 'node:crypto';
import { getClient, query } from './database.js';
import { normalizeWhatsAppPhone } from './waslatechService.js';
import * as waslatech from './waslatechService.js';
import { log } from '../utils/logger.js';

export const whatsappQueueEnabled = () => process.env.WHATSAPP_QUEUE_ENABLED === 'true';
const LOCK_ID = 19092026;
const eventColumns = Object.freeze({
  payment_reminder: 'payment_reminders', payment_receipt: 'payment_receipts',
  subscription_payment_confirmed: 'payment_receipts', initiative_payment_confirmed: 'initiative_payment_receipts',
  event_invitation: 'event_invitations', diya_update: 'diya_updates',
  general_announcement: 'general_announcements', initiative_contributor_thanked: 'general_announcements',
  financing_installment_reminder: 'financing_updates', family_financing_status_update: 'financing_updates',
  legal_document_signature_requested: 'document_signature_requests', crisis_alert: 'crisis_alerts',
});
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

// One session lock serializes ALL server processes, including deployments.
// A job left sending after a crash is ambiguous and never automatically resent.
export async function processWhatsAppBatch(deps = {}) {
  const client = await (deps.getClient || getClient)();
  let locked = false;
  let attempted = 0;
  try {
    const lock = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_ID]);
    locked = lock.rows[0]?.locked === true;
    if (!locked) { return { attempted: 0 }; }
    await client.query("UPDATE whatsapp_delivery_queue SET status='unknown',completed_at=NOW() WHERE status='sending'");
    const settings = (await client.query('SELECT *, next_batch_at <= NOW() AS due FROM whatsapp_delivery_settings WHERE id=true')).rows[0];
    if (!settings?.enabled || !settings.due) { return { attempted: 0 }; }
    if (!deps.send && waslatech.isSelected()) {
      const state = await waslatech.getDeliveryState();
      if (!state.ready || state.queued >= 5) { return { attempted:0 }; }
    }
    const send = deps.send || (await import('./notificationService.js')).deliverWhatsAppNotification;
    for (let index = 0; index < settings.batch_size; index++) {
      if (!deps.send && waslatech.isSelected()) {
        const state = await waslatech.getDeliveryState({ force:true });
        if (!state.ready || state.queued >= 5) { break; }
      }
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
        const eventColumn = eventColumns[job.event_type] || 'general_announcements';
        if (!recipient || recipient.is_active === false || prefs?.enable_whatsapp === false || prefs?.[eventColumn] === false) {
          result = { skipped: true };
        }
        phone = recipient?.whatsapp_number || recipient?.phone;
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
      if (!result) {
        attempted++;
        try { result = await send(phone, job.body, { idempotencyKey: job.idempotency_key }); }
        catch { result = { status: 'unknown' }; }
      }
      const status = result.skipped ? 'skipped' : result.success ? 'accepted' : result.status === 'unknown' ? 'unknown' : 'failed';
      await client.query(`UPDATE whatsapp_delivery_queue SET status=$2,provider_message_id=$3,completed_at=NOW() WHERE id=$1`,
        [job.id, status, result.messageId || null]);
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
