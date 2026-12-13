import { pool } from './database.js';
import { log } from '../utils/logger.js';
import { persistIdempotentMemberNotification } from './notificationService.js';
import { tayseerIntakeEnabled } from './tayseerIntake.js';
import { tayseerRepaymentStatus } from './tayseerPolicy.js';
import { alertTayseerDefault, loadTayseerInstallments } from './tayseerSale.js';

export const defaultNotice = 'تجاوزت العملية مدة التأخر المحددة، ويتطلب اتخاذ إجراءات المطالبة النظامية ورفع سند لأمر إلى الجهات المختصة لاستيفاء الدين.';

export function startTayseerReminderScheduler() {
  if (!tayseerIntakeEnabled()) return;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await refreshTayseerArrears();
    } catch (error) {
      log.error('Tayseer reminder run failed', { code: error.code });
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(run, 60 * 60 * 1000).unref();
}

export async function refreshTayseerArrears() {
  const { rows: candidates } = await pool.query(
    `SELECT id FROM tayseer_requests WHERE status IN ('repaying', 'late', 'defaulted') ORDER BY id`
  );
  for (const { id } of candidates) {
    await refreshRequest(id);
  }
}

async function refreshRequest(id) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const { rows: [request] } = await db.query(
      `SELECT id, member_id, request_number, status, policy_snapshot,
              (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Riyadh')::date::text AS today
         FROM tayseer_requests
        WHERE id = $1 AND status IN ('repaying', 'late', 'defaulted') FOR UPDATE`, [id]
    );
    if (request) await reconcileRequest(db, request);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

async function reconcileRequest(db, request) {
  const { id, today } = request;
  const installments = await loadTayseerInstallments(db, id);
  const status = tayseerRepaymentStatus(installments, today, request.policy_snapshot);
  const unpaid = installments.filter(item => item.paid < item.amount);
  const firstOverdue = unpaid.find(item => item.dueDate < today);
  if (firstOverdue) {
    await db.query(
      `UPDATE tayseer_sales SET first_overdue_at = COALESCE(first_overdue_at, $2::date + 1)
        WHERE request_id = $1`, [id, firstOverdue.dueDate]
    );
  }

  if (status !== request.status) {
    await db.query('UPDATE tayseer_requests SET status = $2 WHERE id = $1', [id, status]);
    await db.query(
      `INSERT INTO tayseer_events (request_id, actor_id, actor_name, from_status, to_status, reason)
       VALUES ($1,'system','النظام',$2,$3,$4)`,
      [id, request.status, status, status === 'defaulted' ? defaultNotice : null]
    );
    if (status === 'defaulted') await alertTayseerDefault(db, request);
  }

  for (const item of unpaid) {
    const days = (Date.parse(today) - Date.parse(item.dueDate)) / 86400000;
    const reminder = reminderFor(days);
    if (!reminder) continue;
    await persistIdempotentMemberNotification(request.member_id, {
      title: reminder.title,
      body: `طلب تيسير رقم ${request.request_number}، قسط رقم ${item.number}، تاريخ الاستحقاق ${item.dueDate}.`,
      relatedId: id,
      relatedType: 'tayseer',
      actionUrl: '/tayseer',
    }, { client: db, idempotencyKey: `tayseer:${id}:${item.number}:${reminder.key}` });
  }
}

function reminderFor(days) {
  if (days >= -3 && days < 0) return { key: 'upcoming', title: 'اقتراب موعد قسط تيسير' };
  if (days === 0) return { key: 'due', title: 'موعد سداد قسط تيسير اليوم' };
  if (days > 0) return { key: `overdue-${Math.floor((days - 1) / 7)}`, title: 'قسط تيسير متأخر' };
  return null;
}
