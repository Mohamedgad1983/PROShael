import { pool } from './database.js';
import { loadTayseerPolicy } from './tayseerIntake.js';

export async function getTayseerSupport() {
  const policy = await loadTayseerPolicy(pool);
  const { rows: movements } = await pool.query(
    `SELECT id, kind, tranche, amount, effective_date::text AS effective_date, reference, notes,
            actor_id, actor_name, created_at
       FROM tayseer_support_movements ORDER BY tayseer_support_movements.effective_date, id`
  );
  const received = movements.filter(item => item.kind === 'received').reduce((sum, item) => sum + item.amount, 0);
  const returned = movements.filter(item => item.kind === 'returned').reduce((sum, item) => sum + item.amount, 0);
  const adjustments = movements.filter(item => item.kind === 'adjustment').reduce((sum, item) => sum + item.amount, 0);
  const { rows: [summary] } = await pool.query(
    `SELECT (SELECT COALESCE(SUM(actual_purchase_amount), 0) FROM tayseer_sales) AS used,
            (SELECT COALESCE(SUM(amount), 0) FROM tayseer_collections WHERE kind = 'payment') AS collected`
  );
  const { rows: [settings] } = await pool.query('SELECT partnership_terms FROM tayseer_configuration WHERE id = true');
  return {
    partnershipTerms: settings?.partnership_terms || null,
    contracted: policy.supportTotal, tranches: policy.supportTranches,
    movements, received, returned, adjustments, used: Number(summary.used), collected: Number(summary.collected),
    remaining: received - Number(summary.used) - returned + adjustments,
  };
}

export async function addTayseerSupportMovement(actor, body) {
  const policy = await loadTayseerPolicy(pool);
  const { kind, effectiveDate, tranche } = body;
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const amount = Math.round(Number(body.amount) * 100);
  if (!['received', 'returned', 'adjustment'].includes(kind) ||
      !/^[-]?\d{1,7}(\.\d{1,2})?$/.test(body.amount ?? '') || !amount ||
      (kind !== 'adjustment' && amount < 0) ||
      (kind === 'received' && (!Number.isInteger(Number(tranche)) ||
        Number(tranche) < 1 || Number(tranche) > policy.supportTranches)) ||
      !isDate(effectiveDate) || !reference || reference.length > 200 || notes.length > 2000 ||
      (kind === 'adjustment' && !notes)) {
    fail('راجع المبلغ والتاريخ والمرجع ورقم الدفعة وسبب التسوية.');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE tayseer_support_movements IN SHARE ROW EXCLUSIVE MODE');
    if (kind === 'returned') {
      const { rows: [settings] } = await client.query(
        'SELECT partnership_terms FROM tayseer_configuration WHERE id = true'
      );
      if (!settings?.partnership_terms?.approvedAt) fail('اعتمد شروط استرداد الدعم أولاً.');
    }
    if (kind === 'received') {
      const { rows: [total] } = await client.query(
        "SELECT COALESCE(SUM(amount), 0) AS amount FROM tayseer_support_movements WHERE kind = 'received'"
      );
      if (Number(total.amount) + amount > policy.supportTotal) {
        fail('إجمالي الاستلام يتجاوز الدعم المعتمد.');
      }
    }
    const { rows: [movement] } = await client.query(
      `INSERT INTO tayseer_support_movements (kind, tranche, amount, effective_date, reference, notes, actor_id, actor_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [kind, kind === 'received' ? Number(tranche) : null, amount, effectiveDate, reference, notes || null,
        actor.id, actor.full_name || actor.fullName || actor.name || actor.id]
    );
    await client.query('COMMIT');
    return movement;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') fail('تم تسجيل الدفعة أو المرجع مسبقاً.', 409);
    throw error;
  } finally {
    client.release();
  }
}

export async function getTayseerReport({ from = '', to = '' }) {
  if ((from && !isDate(from)) || (to && !isDate(to)) || (from && to && from > to)) {
    fail('حدد فترة صحيحة للتقرير.');
  }
  const { rows } = await pool.query(
    `WITH payment_totals AS (
        SELECT request_id, installment_number, SUM(amount) AS paid,
               SUM(amount) FILTER (WHERE kind = 'payment') AS cash_paid, SUM(fee_amount) AS fee_paid
          FROM tayseer_collections GROUP BY request_id, installment_number
      ), installment_totals AS (
        SELECT i.request_id, SUM(i.amount) AS scheduled, SUM(COALESCE(p.cash_paid, 0)) AS collected,
               SUM(COALESCE(p.fee_paid, 0)) AS fees_collected,
               SUM(CASE WHEN i.due_date < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Riyadh')::date
                    THEN i.amount - COALESCE(p.paid, 0) ELSE 0 END) AS overdue
          FROM tayseer_installments i LEFT JOIN payment_totals p
            ON p.request_id = i.request_id AND p.installment_number = i.number
         GROUP BY i.request_id
      )
      SELECT r.request_number, r.status, r.applicant_name, r.submitted_at::text,
             r.purchase_amount, r.service_fee,
             s.delivery_date IS NOT NULL AS sold, COALESCE(i.scheduled, 0) AS scheduled,
             COALESCE(i.collected, 0) AS collected, COALESCE(i.fees_collected, 0) AS fees_collected,
             COALESCE(i.overdue, 0) AS overdue
        FROM tayseer_requests r
        LEFT JOIN tayseer_sales s ON s.request_id = r.id
        LEFT JOIN installment_totals i ON i.request_id = r.id
       WHERE ($1::date IS NULL OR (r.submitted_at AT TIME ZONE 'Asia/Riyadh')::date >= $1::date)
         AND ($2::date IS NULL OR (r.submitted_at AT TIME ZONE 'Asia/Riyadh')::date <= $2::date)
       ORDER BY r.request_number`, [from || null, to || null]
  );
  const sum = (field, subset = rows) => subset.reduce((total, row) => total + Number(row[field]), 0);
  const approved = new Set(['approved', 'purchasing', 'purchased', 'awaiting_contract', 'awaiting_note',
    'ready', 'delivered', 'repaying', 'late', 'defaulted', 'completed']);
  const sold = rows.filter(row => row.sold);
  const { contracted, received } = await getTayseerSupport();
  return {
    rows,
    summary: {
      contracted, received, requests: rows.length,
      approved: rows.filter(row => approved.has(row.status)).length,
      open: rows.filter(row => !['completed', 'rejected', 'cancelled'].includes(row.status)).length,
      sales: sum('purchase_amount', sold),
      fees: sum('service_fee', sold),
      feesCollected: sum('fees_collected'),
      scheduled: sum('scheduled'),
      collected: sum('collected'),
      overdue: sum('overdue'),
      defaulted: rows.filter(row => row.status === 'defaulted').length,
      completed: rows.filter(row => row.status === 'completed').length,
    },
  };
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}
