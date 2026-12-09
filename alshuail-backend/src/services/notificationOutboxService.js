import { randomUUID } from 'node:crypto';
import { getClient, query } from './database.js';
import {
  persistIdempotentMemberNotification,
  sendPushNotification,
} from './notificationService.js';
import { log } from '../utils/logger.js';
import { config } from '../config/env.js';

const OUTBOX_CHANNELS = new Set(['push', 'sms']);
const EVENT_PREFERENCE_COLUMNS = new Set([
  'initiative_payment_receipts',
  'payment_receipts',
  'general_announcements',
  'document_signature_requests',
]);
const SAFE_TEMPLATE_VARIABLE = /^[a-z][a-z0-9_]*$/;
const UNSAFE_PAYLOAD_KEYS = /(?:otp|national.?id|civil.?id|iban|account.?number|secret|token|credential|legal.?text|document.?content)/i;
const DEFAULT_WORKER_INTERVAL_MS = 30_000;
const MIN_WORKER_INTERVAL_MS = 5_000;
const MAX_WORKER_INTERVAL_MS = 15 * 60 * 1000;

let schedulerRunInFlight = false;

function outboxError(message, code, statusCode = 500) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function canonicalText(value) {
  return String(value ?? '').trim();
}

function sanitizeErrorCode(value, fallback = 'DELIVERY_FAILED') {
  const code = canonicalText(value).toUpperCase().replace(/[^A-Z0-9_.:-]/g, '_').slice(0, 100);
  return code || fallback;
}

function assertSafePayload(value, path = 'payload') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafePayload(item, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (UNSAFE_PAYLOAD_KEYS.test(key)) {
      throw outboxError(
        `Unsafe notification payload field: ${path}.${key}`,
        'UNSAFE_NOTIFICATION_PAYLOAD',
        400,
      );
    }
    assertSafePayload(child, `${path}.${key}`);
  }
}

function renderTemplate(template, variables) {
  const normalizedVariables = Object.fromEntries(
    Object.entries(variables || {}).map(([key, value]) => {
      if (!SAFE_TEMPLATE_VARIABLE.test(key)) {
        throw outboxError('Invalid notification template variable', 'INVALID_TEMPLATE_VARIABLE', 400);
      }
      return [key, canonicalText(value)];
    }),
  );
  const rendered = String(template || '').replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (_match, key) => {
    if (!Object.prototype.hasOwnProperty.call(normalizedVariables, key)) {
      throw outboxError('Notification template variable is missing', 'TEMPLATE_VARIABLE_MISSING');
    }
    return normalizedVariables[key];
  });
  if (/\{\{[^{}]+\}\}/.test(rendered)) {
    throw outboxError('Notification template contains an unsupported variable', 'TEMPLATE_VARIABLE_INVALID');
  }
  return rendered;
}

function notificationDataStrings(data) {
  return Object.fromEntries(
    Object.entries(data || {})
      .filter(([, value]) => value !== null && value !== undefined)
      .map(([key, value]) => [key, String(value)]),
  );
}

/**
 * Persist one canonical inbox event and one outbox row per enabled external
 * channel in the caller's existing transaction. Preferences only gate external
 * wake-ups; they can never suppress or delete the in-app inbox row.
 */
export async function enqueueTransactionalMemberEvent(client, {
  memberId,
  logicalEventKey,
  templateKey,
  templateVersion = 1,
  language = 'ar',
  templateVariables = {},
  preferenceColumn,
  priority = 'normal',
  relatedId = null,
  relatedType = null,
  actionUrl = null,
  data = {},
}) {
  if (!client?.query) {
    throw new TypeError('A transaction client is required');
  }
  const member = canonicalText(memberId);
  const eventKey = canonicalText(logicalEventKey);
  const key = canonicalText(templateKey);
  const locale = canonicalText(language).toLowerCase();
  if (!member || !eventKey || !key || !EVENT_PREFERENCE_COLUMNS.has(preferenceColumn)) {
    throw outboxError('Notification event identity is invalid', 'INVALID_NOTIFICATION_EVENT', 400);
  }
  if (!Number.isSafeInteger(templateVersion) || templateVersion <= 0 || !['ar', 'en'].includes(locale)) {
    throw outboxError('Notification template identity is invalid', 'INVALID_NOTIFICATION_TEMPLATE', 400);
  }
  assertSafePayload(data);

  const { rows: templateRows } = await client.query(
    `SELECT template_key, template_version, language,
            title_template, body_template, event_type
       FROM notification_message_templates
      WHERE template_key = $1
        AND template_version = $2
        AND language = $3
        AND is_active = true
        AND retired_at IS NULL
      LIMIT 1`,
    [key, templateVersion, locale],
  );
  const template = templateRows[0] || null;
  if (!template) {
    throw outboxError('Notification template is not active', 'NOTIFICATION_TEMPLATE_NOT_READY', 503);
  }
  const title = renderTemplate(template.title_template, templateVariables);
  const body = renderTemplate(template.body_template, templateVariables);
  const eventType = canonicalText(template.event_type);
  const safeData = notificationDataStrings(data);

  const inbox = await persistIdempotentMemberNotification(member, {
    title,
    body,
    type: eventType,
    priority,
    relatedId,
    relatedType,
    actionUrl,
    data: safeData,
  }, {
    client,
    idempotencyKey: eventKey,
  });

  const { rows: preferenceRows } = await client.query(
    `SELECT enable_push, enable_sms, ${preferenceColumn} AS event_enabled
       FROM user_notification_preferences
      WHERE member_id = $1
      LIMIT 1`,
    [member],
  );
  const preferences = preferenceRows[0] || {
    enable_push: true,
    enable_sms: false,
    event_enabled: true,
  };
  const snapshot = Object.freeze({
    event_enabled: preferences.event_enabled === true,
    push_enabled: preferences.enable_push === true,
    sms_enabled: preferences.enable_sms === true,
  });
  const channels = snapshot.event_enabled
    ? [
        ...(snapshot.push_enabled ? ['push'] : []),
        ...(snapshot.sms_enabled ? ['sms'] : []),
      ]
    : [];
  const outboxRows = [];

  for (const channel of channels) {
    const outboxKey = `${eventKey}:${channel}:v${templateVersion}`;
    const payload = {
      title,
      body,
      data: safeData,
      related_id: relatedId,
      related_type: relatedType,
      action_url: actionUrl,
    };
    const { rows } = await client.query(
      `INSERT INTO notification_outbox (
         notification_id, member_id, channel, event_type,
         template_key, template_version, language,
         payload, preference_snapshot, status, idempotency_key
       ) VALUES (
         $1, $2, $3, $4,
         $5, $6, $7,
         $8::jsonb, $9::jsonb, 'pending', $10
       )
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id, channel, status`,
      [
        inbox.notificationId,
        member,
        channel,
        eventType,
        key,
        templateVersion,
        locale,
        JSON.stringify(payload),
        JSON.stringify(snapshot),
        outboxKey,
      ],
    );
    if (rows[0]) {
      outboxRows.push(rows[0]);
    } else {
      const { rows: existingRows } = await client.query(
        `SELECT id, channel, status, notification_id, member_id
           FROM notification_outbox
          WHERE idempotency_key = $1
          LIMIT 1`,
        [outboxKey],
      );
      const existing = existingRows[0] || null;
      if (
        !existing
        || String(existing.notification_id) !== String(inbox.notificationId)
        || String(existing.member_id) !== member
        || existing.channel !== channel
      ) {
        throw outboxError('Notification outbox idempotency conflict', 'NOTIFICATION_OUTBOX_CONFLICT', 409);
      }
      outboxRows.push(existing);
    }
  }

  return {
    notificationId: inbox.notificationId,
    inboxCreated: inbox.created,
    channels,
    outbox: outboxRows,
  };
}

export async function enqueueInitiativeSettlementNotification(client, {
  payment,
  donation,
}) {
  if (
    !payment?.id
    || !payment?.initiative_id
    || !payment?.payer_id
    || !donation?.id
    || String(donation.payment_id) !== String(payment.id)
  ) {
    throw outboxError('Initiative settlement notification identity is invalid', 'INVALID_SETTLEMENT_EVENT', 400);
  }
  const { rows } = await client.query(
    `SELECT COALESCE(NULLIF(title_ar, ''), NULLIF(title, ''), NULLIF(title_en, ''), 'المبادرة العائلية') AS title
       FROM initiatives
      WHERE id = $1
      LIMIT 1`,
    [payment.initiative_id],
  );
  const initiativeTitle = rows[0]?.title || 'المبادرة العائلية';
  const amount = Number(payment.amount);
  const formattedAmount = Number.isFinite(amount)
    ? new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 2 }).format(amount)
    : canonicalText(payment.amount);

  return enqueueTransactionalMemberEvent(client, {
    memberId: payment.payer_id,
    logicalEventKey: `initiative-payment-settled:${payment.id}`,
    templateKey: 'initiative_payment_confirmed',
    templateVersion: 1,
    language: 'ar',
    templateVariables: {
      amount: formattedAmount,
      initiative_title: initiativeTitle,
    },
    preferenceColumn: 'initiative_payment_receipts',
    priority: 'high',
    relatedId: payment.initiative_id,
    relatedType: 'initiative',
    actionUrl: '/initiatives',
    data: {
      payment_id: payment.id,
      donation_id: donation.id,
      initiative_id: payment.initiative_id,
      type: 'initiative_payment_confirmed',
    },
  });
}

/**
 * Queue a private receipt notification for the member who paid a confirmed
 * subscription. It deliberately targets payer_id only and never fans out to
 * other application members.
 */
export async function enqueueSubscriptionSettlementNotification({ payment }, deps = {}) {
  if (
    !payment?.id
    || !payment?.payer_id
    || String(payment.category || '') !== 'subscription'
    || (payment.financing_plan_id !== null && payment.financing_plan_id !== undefined)
    || String(payment.status || '') !== 'paid'
  ) {
    throw outboxError('Subscription settlement notification identity is invalid', 'INVALID_SUBSCRIPTION_SETTLEMENT_EVENT', 400);
  }

  const amount = Number(payment.amount);
  const formattedAmount = Number.isFinite(amount)
    ? new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 2 }).format(amount)
    : canonicalText(payment.amount);
  const { getClient: acquireClient = getClient } = deps;
  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    const notification = await enqueueTransactionalMemberEvent(client, {
      memberId: payment.payer_id,
      logicalEventKey: `subscription-payment-settled:${payment.id}`,
      templateKey: 'subscription_payment_confirmed',
      templateVersion: 1,
      language: 'ar',
      templateVariables: { amount: formattedAmount },
      preferenceColumn: 'payment_receipts',
      priority: 'high',
      relatedId: payment.id,
      relatedType: 'payment',
      actionUrl: '/payments',
      data: {
        payment_id: payment.id,
        type: 'subscription_payment_confirmed',
      },
    });
    await client.query('COMMIT');
    return notification;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve notification error */ }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Queue one public thank-you announcement for every member who currently has
 * an active application device. This runs after the financial transaction has
 * committed, so an announcement failure can never reverse a captured payment.
 * Per-recipient idempotency keys make provider/webhook replays harmless.
 */
export async function enqueueInitiativeContributorAnnouncement({
  payment,
  donation,
}, deps = {}) {
  if (
    !payment?.id
    || !payment?.initiative_id
    || !payment?.payer_id
    || !donation?.id
    || String(donation.payment_id) !== String(payment.id)
  ) {
    throw outboxError('Initiative contributor announcement identity is invalid', 'INVALID_CONTRIBUTOR_ANNOUNCEMENT', 400);
  }

  const { getClient: acquireClient = getClient } = deps;
  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    const { rows: identityRows } = await client.query(
      `SELECT
         COALESCE(NULLIF(BTRIM(i.title_ar), ''), NULLIF(BTRIM(i.title), ''),
                  NULLIF(BTRIM(i.title_en), ''), 'المبادرة العائلية') AS initiative_title,
         COALESCE(NULLIF(BTRIM(m.full_name_ar), ''), NULLIF(BTRIM(m.full_name), ''),
                  NULLIF(BTRIM(m.full_name_en), ''), 'أحد أفراد العائلة') AS contributor_name
       FROM initiatives i
       JOIN members m ON m.id = $2
      WHERE i.id = $1
      LIMIT 1`,
      [payment.initiative_id, payment.payer_id],
    );
    const identity = identityRows[0] || null;
    if (!identity) {
      throw outboxError('Initiative contributor announcement data was not found', 'CONTRIBUTOR_ANNOUNCEMENT_DATA_MISSING', 404);
    }

    const { rows: recipientRows } = await client.query(
      `SELECT DISTINCT member_id::text AS member_id
         FROM device_tokens
        WHERE is_active = true
          AND member_id IS NOT NULL
        ORDER BY member_id::text`,
    );
    const announcements = [];
    for (const recipient of recipientRows) {
      const memberId = canonicalText(recipient.member_id);
      if (!memberId) {continue;}
      const announcement = await enqueueTransactionalMemberEvent(client, {
        memberId,
        logicalEventKey: `initiative-contributor-thanked:${payment.id}:${memberId}`,
        templateKey: 'initiative_contributor_thanked',
        templateVersion: 1,
        language: 'ar',
        templateVariables: {
          contributor_name: identity.contributor_name,
          initiative_title: identity.initiative_title,
        },
        preferenceColumn: 'general_announcements',
        priority: 'normal',
        relatedId: payment.initiative_id,
        relatedType: 'initiative',
        actionUrl: '/initiatives',
        data: {
          initiative_id: payment.initiative_id,
          type: 'initiative_contributor_thanked',
        },
      });
      announcements.push(announcement);
    }
    await client.query('COMMIT');
    return {
      recipientCount: recipientRows.length,
      announcementCount: announcements.length,
      announcements,
    };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve announcement error */ }
    throw error;
  } finally {
    client.release();
  }
}

export async function claimNotificationOutboxJobs({
  batchSize = 25,
  leaseSeconds = 60,
  claimToken = randomUUID(),
} = {}, deps = {}) {
  const { getClient: acquireClient = getClient } = deps;
  const limit = Math.min(Math.max(Number(batchSize) || 1, 1), 100);
  const lease = Math.min(Math.max(Number(leaseSeconds) || 30, 15), 300);
  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE notification_outbox
          SET status = 'dead_letter',
              dead_lettered_at = NOW(),
              claim_token = NULL,
              claimed_at = NULL,
              lease_expires_at = NULL,
              last_error_code = COALESCE(last_error_code, 'MAX_ATTEMPTS_EXHAUSTED'),
              last_error_at = NOW(),
              updated_at = NOW()
        WHERE attempt_count >= max_attempts
          AND (
            status IN ('pending', 'failed')
            OR (status = 'processing' AND lease_expires_at <= NOW())
          )`,
    );
    const { rows } = await client.query(
      `WITH due AS (
         SELECT id
           FROM notification_outbox
          WHERE attempt_count < max_attempts
            AND (
              (status IN ('pending', 'failed') AND available_at <= NOW())
              OR (status = 'processing' AND lease_expires_at <= NOW())
            )
          ORDER BY available_at, created_at, id
          FOR UPDATE SKIP LOCKED
          LIMIT $1
       )
       UPDATE notification_outbox o
          SET status = 'processing',
              attempt_count = o.attempt_count + 1,
              claim_token = $2::uuid,
              claimed_at = NOW(),
              lease_expires_at = NOW() + ($3::text || ' seconds')::interval,
              updated_at = NOW()
         FROM due
        WHERE o.id = due.id
       RETURNING o.*`,
      [limit, claimToken, lease],
    );
    await client.query('COMMIT');
    return { claimToken, jobs: rows };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve claim error */ }
    throw error;
  } finally {
    client.release();
  }
}

async function isChannelEnabled(job, runQuery) {
  const channelColumn = job.channel === 'push' ? 'enable_push' : 'enable_sms';
  const eventColumn = job.event_type === 'initiative_payment_confirmed'
    ? 'initiative_payment_receipts'
    : job.event_type === 'subscription_payment_confirmed'
      ? 'payment_receipts'
    : job.event_type === 'initiative_contributor_thanked'
      ? 'general_announcements'
    : job.event_type === 'legal_document_signature_requested'
      ? 'document_signature_requests'
      : null;
  if (!OUTBOX_CHANNELS.has(job.channel) || !eventColumn) {
    return false;
  }
  const { rows } = await runQuery(
    `SELECT ${channelColumn} AS channel_enabled, ${eventColumn} AS event_enabled
       FROM user_notification_preferences
      WHERE member_id = $1
      LIMIT 1`,
    [job.member_id],
  );
  if (!rows[0]) {
    return job.channel === 'push';
  }
  return rows[0].channel_enabled === true && rows[0].event_enabled === true;
}

export async function finalizeNotificationOutboxJob({
  outboxId,
  claimToken,
  result,
}, deps = {}) {
  const { getClient: acquireClient = getClient } = deps;
  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT *
         FROM notification_outbox
        WHERE id = $1
          AND claim_token = $2::uuid
          AND status = 'processing'
        FOR UPDATE`,
      [outboxId, claimToken],
    );
    const job = rows[0] || null;
    if (!job) {
      throw outboxError('Notification outbox lease was lost', 'NOTIFICATION_OUTBOX_LEASE_LOST', 409);
    }
    const delivered = result?.success === true;
    const skipped = result?.skipped === true;
    const exhausted = Number(job.attempt_count) >= Number(job.max_attempts);
    const status = delivered
      ? 'delivered'
      : skipped
        ? 'skipped'
        : exhausted
          ? 'dead_letter'
          : 'failed';
    const outcome = status === 'dead_letter' ? 'dead_letter' : status;
    const provider = canonicalText(result?.provider) || null;
    const providerMessageId = canonicalText(result?.messageId) || null;
    const errorCode = delivered || skipped
      ? null
      : sanitizeErrorCode(result?.errorCode || result?.error);
    const responseCode = Number.isInteger(result?.responseCode) ? result.responseCode : null;

    await client.query(
      `INSERT INTO notification_delivery_attempts (
         outbox_id, attempt_number, channel, provider, outcome,
         provider_message_id, provider_status, error_code, response_code
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        job.id,
        job.attempt_count,
        job.channel,
        provider,
        outcome,
        providerMessageId,
        canonicalText(result?.status) || null,
        errorCode,
        responseCode,
      ],
    );
    const { rows: updatedRows } = await client.query(
      `UPDATE notification_outbox
          SET status = $1::text,
              provider = COALESCE($2, provider),
              provider_message_id = COALESCE($3, provider_message_id),
              delivered_at = CASE WHEN $1::text = 'delivered' THEN NOW() ELSE NULL END,
              dead_lettered_at = CASE WHEN $1::text = 'dead_letter' THEN NOW() ELSE NULL END,
              last_error_code = $4::text,
              last_error_at = CASE WHEN $4::text IS NULL THEN NULL ELSE NOW() END,
              available_at = CASE
                WHEN $1::text = 'failed'
                THEN NOW() + (LEAST(3600, 15 * POWER(2, LEAST(attempt_count, 8)))::text || ' seconds')::interval
                ELSE available_at
              END,
              claim_token = NULL,
              claimed_at = NULL,
              lease_expires_at = NULL,
              updated_at = NOW()
        WHERE id = $5
          AND claim_token = $6::uuid
          AND status = 'processing'
        RETURNING *`,
      [status, provider, providerMessageId, errorCode, job.id, claimToken],
    );
    if (!updatedRows[0]) {
      throw outboxError('Notification outbox lease was lost', 'NOTIFICATION_OUTBOX_LEASE_LOST', 409);
    }
    await client.query('COMMIT');
    return updatedRows[0];
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve finalization error */ }
    throw error;
  } finally {
    client.release();
  }
}

export async function processNotificationOutboxBatch(options = {}, deps = {}) {
  const {
    query: runQuery = query,
    sendPush = sendPushNotification,
    sendSms = () => ({
      success: false,
      errorCode: 'SMS_PROVIDER_ADAPTER_NOT_READY',
      provider: null,
    }),
  } = deps;
  const claimed = await claimNotificationOutboxJobs(options, deps);
  const results = [];
  for (const job of claimed.jobs) {
    let deliveryResult;
    try {
      const enabled = await isChannelEnabled(job, runQuery);
      if (!enabled) {
        deliveryResult = { success: false, skipped: true, status: 'preference_disabled' };
      } else if (job.channel === 'push') {
        deliveryResult = await sendPush(
          job.member_id,
          { title: job.payload.title, body: job.payload.body },
          job.payload.data || {},
          {
            android: { collapseKey: job.id },
            apns: { headers: { 'apns-collapse-id': job.id } },
          },
        );
      } else {
        deliveryResult = await sendSms(job.member_id, job.payload, {
          idempotencyKey: job.idempotency_key,
        });
      }
    } catch (error) {
      deliveryResult = {
        success: false,
        errorCode: sanitizeErrorCode(error?.code || error?.message),
      };
      log.warn('Notification outbox delivery failed', {
        outboxId: job.id,
        channel: job.channel,
        errorCode: deliveryResult.errorCode,
      });
    }
    const finalized = await finalizeNotificationOutboxJob({
      outboxId: job.id,
      claimToken: claimed.claimToken,
      result: deliveryResult,
    }, deps);
    results.push(finalized);
  }
  return results;
}

export function isNotificationOutboxWorkerEnabled() {
  return config.notificationOutbox?.workerEnabled === true
    && config.firebase?.enabled === true;
}

export function startNotificationOutboxScheduler() {
  if (!isNotificationOutboxWorkerEnabled()) {
    log.info('[notification-outbox] scheduler disabled');
    return { enabled: false, initial: null, interval: null };
  }

  const rawInterval = Number(config.notificationOutbox?.intervalMs);
  const intervalMs = Number.isInteger(rawInterval)
    ? Math.min(Math.max(rawInterval, MIN_WORKER_INTERVAL_MS), MAX_WORKER_INTERVAL_MS)
    : DEFAULT_WORKER_INTERVAL_MS;
  const rawBatchSize = Number(config.notificationOutbox?.batchSize);
  const batchSize = Number.isInteger(rawBatchSize)
    ? Math.min(Math.max(rawBatchSize, 1), 100)
    : 25;

  const run = async () => {
    if (schedulerRunInFlight) {
      log.warn('[notification-outbox] overlapping scheduler run skipped');
      return;
    }
    schedulerRunInFlight = true;
    try {
      const results = await processNotificationOutboxBatch({ batchSize });
      if (results.length > 0) {
        log.info('[notification-outbox] delivery batch completed', { count: results.length });
      }
    } catch (error) {
      log.error('[notification-outbox] scheduler run failed', { error: error.message });
    } finally {
      schedulerRunInFlight = false;
    }
  };

  const initial = setTimeout(run, Math.min(intervalMs, 15_000));
  const interval = setInterval(run, intervalMs);
  initial.unref?.();
  interval.unref?.();
  return { enabled: true, initial, interval };
}

export default {
  enqueueTransactionalMemberEvent,
  enqueueInitiativeSettlementNotification,
  enqueueSubscriptionSettlementNotification,
  enqueueInitiativeContributorAnnouncement,
  claimNotificationOutboxJobs,
  finalizeNotificationOutboxJob,
  processNotificationOutboxBatch,
  isNotificationOutboxWorkerEnabled,
  startNotificationOutboxScheduler,
};
