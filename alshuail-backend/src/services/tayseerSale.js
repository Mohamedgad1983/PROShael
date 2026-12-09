import { randomUUID } from 'node:crypto';
import { pool } from './database.js';
import { log } from '../utils/logger.js';
import { validateTayseerSchedule, tayseerRepaymentStatus } from './tayseerPolicy.js';
import { isTayseerWebUrl, validFileSignature } from './tayseerIntake.js';
import { notifyStaff } from './staffAlertService.js';
import { notifyTayseerMember } from './tayseerNotifications.js';

const states = {
  start_purchase: { from: 'approved', to: 'purchasing' },
  record_purchase: { from: 'purchasing', to: 'purchased', proof: 'purchase_invoice' },
  prepare_contract: { from: 'purchased', to: 'awaiting_contract', proof: 'sale_contract' },
  accept_contract: { from: 'awaiting_contract', to: 'awaiting_note' },
  record_note: { from: 'awaiting_note', to: 'ready', proof: 'promissory_note' },
  record_delivery: { from: 'ready', to: 'delivered', proof: 'delivery_receipt' },
  activate: { from: 'delivered', to: 'repaying' },
};

/**
 * Member ids that belong to the same person as the actor. Staff may sign in
 * with a users-table account whose id differs from their member id, so the
 * account is linked through users.member_id / members.user_id, then e-mail, then
 * the last 8 phone digits (Kuwaiti numbers have 8). A false match only hides a
 * request from that staff account or stops an action on it; it never allows one.
 */
export async function tayseerLinkedMemberIds(db, actor) {
  const id = actor?.id ? String(actor.id) : '';
  if (!id) return [];
  const digits = (expr) => `regexp_replace(COALESCE(${expr}, ''), '\\D', '', 'g')`;
  const { rows } = await db.query(
    `SELECT m.id::text AS id FROM members m WHERE m.id::text = $1
     UNION
     SELECT m.id::text FROM users u JOIN members m ON (
          to_jsonb(u)->>'member_id' = m.id::text
       OR to_jsonb(m)->>'user_id' = u.id::text
       OR (NULLIF(BTRIM(to_jsonb(u)->>'email'), '') IS NOT NULL
           AND LOWER(BTRIM(to_jsonb(u)->>'email')) = LOWER(BTRIM(to_jsonb(m)->>'email')))
       OR (LENGTH(${digits("to_jsonb(u)->>'phone'")}) >= 8
           AND RIGHT(${digits("to_jsonb(u)->>'phone'")}, 8) = RIGHT(${digits("to_jsonb(m)->>'phone'")}, 8))
     ) WHERE u.id::text = $1`, [id]
  );
  return rows.map((row) => row.id);
}

/** True when the actor is the applicant (see tayseerLinkedMemberIds). */
export async function isOwnTayseerRequest(db, memberId, actor) {
  if (!actor?.id) return false;
  if (memberId === actor.id) return true;
  return (await tayseerLinkedMemberIds(db, actor)).includes(memberId);
}

export async function updateTayseerSale({ requestId, action, actor, body, file }) {
  const step = Object.hasOwn(states, action) ? states[action] : null;
  if (!step) fail('الإجراء غير معروف.', 404);
  return withRequest(requestId, async (db, request) => {
    const isMember = action === 'accept_contract';
    const allowed = isMember
      ? request.member_id === actor.id
      : !(await isOwnTayseerRequest(db, request.member_id, actor));
    if (!allowed) fail('الإجراء غير متاح لصلاحيتك.', 403);
    if (request.status !== step.from) fail('الإجراء غير متاح في حالة الطلب الحالية.', 409);

    if (step.proof) await saveProof(db, requestId, step.proof, file);
    switch (action) {
      case 'record_purchase':
        // The contract total is built from the approved price, so the invoice must be for that same amount.
        if (amount(body.amount) !== request.purchase_amount) {
          fail('مبلغ الشراء يجب أن يطابق قيمة السلعة المعتمدة في الطلب.');
        }
        await db.query(
          `INSERT INTO tayseer_sales (request_id, supplier, purchase_date, actual_purchase_amount, supplier_url)
           VALUES ($1,$2,$3,$4,$5)`,
          [requestId, text(body.supplier), date(body.purchaseDate), amount(body.amount), optionalUrl(body.purchaseURL)]
        );
        break;
      case 'prepare_contract':
        await saveContract(db, request, body);
        break;
      case 'accept_contract': {
        if (body.accepted !== '1') fail('يجب تأكيد الموافقة على العقد والجدول.');
        const result = await db.query(
          `UPDATE tayseer_sales SET accepted_at = now()
            WHERE request_id = $1 AND contract_number IS NOT NULL AND accepted_at IS NULL`, [requestId]
        );
        if (result.rowCount !== 1) fail('العقد غير متاح للموافقة.', 409);
        break;
      }
      case 'record_note':
        await db.query('UPDATE tayseer_sales SET note_reference = $2 WHERE request_id = $1',
          [requestId, text(body.reference)]);
        break;
      case 'record_delivery':
        await db.query(
          `UPDATE tayseer_sales SET delivery_date = $2, delivery_notes = $3
            WHERE request_id = $1 AND accepted_at IS NOT NULL AND note_reference IS NOT NULL`,
          [requestId, date(body.deliveryDate), text(body.notes, false)]
        ).then(result => {
          if (result.rowCount !== 1) fail('يجب استكمال العقد وسند الأمر قبل التسليم.', 409);
        });
        break;
      default:
        break;
    }
    await writeTransition(db, request, step.to, actor);
    return { status: step.to };
  });
}

export async function recordTayseerCollection({ requestId, actor, body, file, today, settlement = false }) {
  return withRequest(requestId, async (db, request) => {
    if (await isOwnTayseerRequest(db, request.member_id, actor)) fail('الإجراء غير متاح لصلاحيتك.', 403);
    if (!['repaying', 'late', 'defaulted'].includes(request.status)) {
      fail('التحصيل متاح للعمليات القائمة بالسداد.', 409);
    }
    const installments = await loadTayseerInstallments(db, requestId);
    const installment = installments.find(item => item.number === Number(body.number));
    const paid = settlement && typeof body.amount === 'string' && body.amount.startsWith('-')
      ? -amount(body.amount.slice(1)) : amount(body.amount);
    const reason = settlement ? text(body.notes) : null;
    const paidOn = date(body.paymentDate);
    if (!installment || paid > installment.amount - installment.paid || installment.paid + paid < 0 || paidOn > today) {
      fail('تحقق من رقم القسط والمبلغ المتبقي وتاريخ السداد.');
    }

    const reference = text(body.reference);
    const { rowCount } = await db.query(
      'SELECT 1 FROM tayseer_collections WHERE request_id = $1 AND reference = $2',
      [requestId, reference]
    );
    if (rowCount) fail('تم تسجيل مرجع السداد مسبقاً.', 409);

    const fee = settlement || !body.feeAmount || /^0(?:\.0{1,2})?$/.test(body.feeAmount)
      ? 0 : amount(body.feeAmount);
    const { rows: [allocated] } = await db.query(
      `SELECT COALESCE(SUM(fee_amount), 0) AS fee,
              COALESCE(SUM(amount - fee_amount) FILTER (WHERE kind = 'payment'), 0) AS principal
         FROM tayseer_collections WHERE request_id = $1`, [requestId]
    );
    if (!settlement && (fee > paid || Number(allocated.fee) + fee > request.service_fee ||
        Number(allocated.principal) + paid - fee > request.purchase_amount)) {
      fail('وزّع مبلغ السداد بين قيمة السلعة والرسوم ضمن الرصيد المتبقي لكل منهما.');
    }
    const kind = settlement ? 'settlement' : 'payment';
    const proof = `${kind}_${randomUUID()}`;
    await saveProof(db, requestId, proof, file);
    await db.query(
      `INSERT INTO tayseer_collections (request_id, installment_number, amount, payment_date, reference, proof_kind, kind, fee_amount)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [requestId, installment.number, paid, paidOn, reference, proof, kind, fee]
    );

    installment.paid += paid;
    const status = tayseerRepaymentStatus(installments, today, request.policy_snapshot);
    const event = settlement ? `تسوية القسط ${installment.number} · ${reference} · ${reason}`
      : `تحصيل القسط ${installment.number} · ${reference}`;
    await writeTransition(db, request, status, actor, event);
    return { status, installments };
  });
}

export async function cancelTayseerRequest({ requestId, actor }) {
  return withRequest(requestId, async (db, request) => {
    if (request.member_id !== actor.id) fail('الطلب غير موجود.', 404);
    if (!['submitted', 'in_review', 'needs_information'].includes(request.status)) {
      fail('الإلغاء الذاتي متاح قبل التوصية.', 409);
    }
    await writeTransition(db, request, 'cancelled', actor);
    return { status: 'cancelled' };
  });
}

export async function supplementTayseerRequest({ requestId, actor, body, file }) {
  return withRequest(requestId, async (db, request) => {
    if (request.member_id !== actor.id) fail('الطلب غير موجود.', 404);
    if (request.status !== 'needs_information') fail('الطلب ليس بانتظار استكمال البيانات.', 409);
    const notes = text(body.notes, !file);
    if (file) await saveProof(db, requestId, `supplement_${randomUUID()}`, file);
    await writeTransition(db, request, 'submitted', actor, notes);
    return { status: 'submitted' };
  });
}

export async function recordTayseerClaim({ requestId, actor, body, file }) {
  return withRequest(requestId, async (db, request) => {
    if (await isOwnTayseerRequest(db, request.member_id, actor)) fail('الإجراء غير متاح لصلاحيتك.', 403);
    if (request.status !== 'defaulted') fail('إجراءات المطالبة متاحة للعمليات المتعثرة.', 409);
    const { action } = body;
    if (!['follow_up', 'note_filed', 'authority_evidence'].includes(action)) fail('حدد إجراء المطالبة.');
    const proof = file ? `claim_${randomUUID()}` : null;
    if (action === 'authority_evidence' && !proof) fail('أرفق إثبات الجهة المختصة.');
    if (proof) await saveProof(db, requestId, proof, file);
    const notes = text(body.notes);
    await db.query(
      `INSERT INTO tayseer_claim_actions (request_id, action, action_date, notes, proof_kind, actor_id, actor_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [requestId, action, date(body.actionDate), notes, proof, actor.id,
        actor.full_name || actor.fullName || actor.name || actor.id]
    );
    await writeTransition(db, request, request.status, actor, notes);
    return { status: request.status };
  });
}

export async function loadTayseerInstallments(db, requestId) {
  const { rows } = await db.query(
    `SELECT i.number, i.amount, i.due_date::text AS "dueDate",
            COALESCE(SUM(c.amount), 0)::int AS paid,
            MAX(c.payment_date)::text AS "lastPaidOn"
       FROM tayseer_installments i LEFT JOIN tayseer_collections c
         ON c.request_id = i.request_id AND c.installment_number = i.number
      WHERE i.request_id = $1 GROUP BY i.number, i.amount, i.due_date ORDER BY i.number`, [requestId]
  );
  return rows;
}

async function saveContract(db, request, body) {
  const contractDate = date(body.contractDate);
  const contractNumber = text(body.contractNumber);
  let installments;
  try {
    installments = JSON.parse(body.installments);
    validateTayseerSchedule({
      contractDate, installments,
      total: request.purchase_amount + request.service_fee,
      maximumMonths: request.policy_snapshot.maximumMonths,
    });
  } catch {
    fail('راجع تاريخ العقد ومبالغ الأقساط وترتيبها وإجماليها ومدتها.');
  }
  const { rowCount } = await db.query(
    `UPDATE tayseer_sales SET contract_date = $2, contract_number = $3
      WHERE request_id = $1 AND purchase_date <= $2 AND contract_number IS NULL`,
    [request.id, contractDate, contractNumber]
  );
  if (!rowCount) fail('تاريخ العقد يسبق تاريخ الشراء أو العقد مسجل مسبقاً.');
  for (const [index, installment] of installments.entries()) {
    await db.query(
      'INSERT INTO tayseer_installments (request_id, number, amount, due_date) VALUES ($1,$2,$3,$4)',
      [request.id, index + 1, installment.amount, installment.dueDate]
    );
  }
}

async function withRequest(id, action) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [request] } = await client.query('SELECT * FROM tayseer_requests WHERE id = $1 FOR UPDATE', [id]);
    if (!request) fail('الطلب غير موجود.', 404);
    const result = await action(client, request);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function saveProof(db, id, kind, file) {
  if (!file || !validFileSignature(file)) fail('أرفق مستنداً صالحاً بصيغة PDF أو صورة.');
  await db.query(
    'INSERT INTO tayseer_documents (request_id, kind, content_type, contents) VALUES ($1,$2,$3,$4)',
    [id, kind, file.mimetype, file.buffer]
  );
}

// Staff inbox alert. A savepoint keeps a failed alert from undoing the default itself.
export async function alertTayseerDefault(db, request) {
  await db.query('SAVEPOINT tayseer_default_alert');
  try {
    await db.query(
      `INSERT INTO notifications (
         user_id, title, title_ar, message, message_ar, type, notification_type, priority,
         is_read, read, related_id, related_type, action_url, metadata, status, sent_at, created_at, idempotency_key
       )
       SELECT user_id::uuid, $2, $2, $3, $3, 'general_announcement', 'general_announcement', 'high',
              false, false, $1::uuid, 'tayseer', '/admin/tayseer', '{}'::jsonb, 'sent', now(), now(),
              'tayseer:' || $1::text || ':default:' || (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Riyadh')::date || ':' || user_id
         FROM tayseer_staff
        WHERE role IN ('collections', 'executive')
          AND user_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
      [request.id, 'تعثر عملية في برنامج تيسير',
        `طلب تيسير رقم ${request.request_number} تجاوز مدة التأخر المحددة ويتطلب اتخاذ إجراءات المطالبة.`]
    );
    await db.query('RELEASE SAVEPOINT tayseer_default_alert');
  } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT tayseer_default_alert');
    log.error('Tayseer default alert failed', { code: error.code });
  }
  // WhatsApp copies: collections staff (never the defaulting member) and the member.
  // Each runs in its own savepoint so a failed copy cannot undo the default.
  await inSavepoint(db, 'tayseer_default_staff', () => notifyStaff({
    roles: [], tayseerStaffRoles: ['collections', 'executive'],
    title: 'تعثر عملية في برنامج تيسير',
    body: `طلب تيسير رقم ${request.request_number} تجاوز مدة التأخر المحددة ويتطلب اتخاذ إجراءات المطالبة.`,
    eventType: 'tayseer_default', relatedId: request.id, relatedType: 'tayseer',
    idempotencyKey: `tayseer-default:${request.id}`, excludeMemberIds: [request.member_id],
  }, (sql, params) => db.query(sql, params)));
  await inSavepoint(db, 'tayseer_default_member', () => notifyTayseerMember(db, request, 'defaulted'));
}

async function inSavepoint(db, name, work) {
  await db.query(`SAVEPOINT ${name}`);
  try {
    await work();
    await db.query(`RELEASE SAVEPOINT ${name}`);
  } catch (error) {
    await db.query(`ROLLBACK TO SAVEPOINT ${name}`);
    log.warn('Tayseer default copy failed', { step: name, code: error.code });
  }
}

async function writeTransition(db, request, to, user, reason = null) {
  await db.query('UPDATE tayseer_requests SET status = $2 WHERE id = $1', [request.id, to]);
  if (to === 'defaulted' && request.status !== 'defaulted') await alertTayseerDefault(db, request);
  await db.query(
    `INSERT INTO tayseer_events (request_id, actor_id, actor_name, from_status, to_status, reason)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [request.id, user.id, user.full_name || user.fullName || user.name || user.id, request.status, to, reason]
  );
}

function text(value, required = true) {
  const result = typeof value === 'string' ? value.trim() : '';
  if ((required && !result) || result.length > 2000) fail('تحقق من الحقول النصية المطلوبة.');
  return result || null;
}

function optionalUrl(value) {
  const url = text(value, false);
  if (!url) return null;
  if (!isTayseerWebUrl(url)) fail('أدخل رابط شراء صحيحاً.');
  return url;
}

function date(value) {
  const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value) : null;
  if (!parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    fail('أدخل تاريخاً صالحاً.');
  }
  return value;
}

function amount(value) {
  if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(value) || Number(value) <= 0) {
    fail('أدخل مبلغاً صالحاً بالريال.');
  }
  return Math.round(Number(value) * 100);
}

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}
