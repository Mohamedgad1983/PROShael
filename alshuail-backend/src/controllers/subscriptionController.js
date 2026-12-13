import { subscriptionSinceAddition, syncSubscriptionSinceAddition } from '../services/newMemberSubscriptionPolicy.js';
/**
 * @fileoverview Subscription Management Controller
 * @description Handles all subscription-related operations including
 *              plans, member subscriptions, payments, and reminders
 * @version 3.1.0
 * @module controllers/subscriptionController
 *
 * @requires ../services/database.js - Direct PostgreSQL via pg.Pool
 * @requires ../utils/logger.js - Logging utility
 *
 * @business-rules
 * - Monthly subscription: 50 SAR
 * - Balance source of truth: members.current_balance
 * - Overdue status: balance < 0
 * - Active status: balance >= 0
 */

import { query, getClient } from '../services/database.js';
import { log } from '../utils/logger.js';
import { createMemberNotification } from '../services/notificationService.js';
import {
  SUBSCRIPTION_POLICY,
  clampSubscriptionBalance,
  remainingSubscriptionBalance,
  subscriptionMonthsFromBalance,
  subscriptionStatusFromBalance,
  toFiniteAmount
} from '../constants/subscriptionPolicy.js';
import { assertManualPaymentMethod } from '../constants/paymentMethodPolicy.js';

const normalizeSubscriptionRow = (row) => {
  const balance = clampSubscriptionBalance(
    row.member_current_balance ?? row.current_balance
  );

  return {
    ...row,
    current_balance: balance,
    paid_amount: balance,
    total_amount: SUBSCRIPTION_POLICY.MAX_BALANCE,
    remaining_amount: remainingSubscriptionBalance(balance),
    amount_due: remainingSubscriptionBalance(balance),
    months_paid_ahead: subscriptionMonthsFromBalance(balance),
    status: subscriptionStatusFromBalance(balance),
    ...subscriptionSinceAddition(row.subscription_started_on, balance),
    member_current_balance: undefined
  };
};

// ========================================
// 1. Get all subscription plans (PUBLIC)
// ========================================
export const getSubscriptionPlans = async (req, res) => {
  try {
    const { rows: plans } = await query(
      'SELECT * FROM subscription_plans WHERE is_active = $1 ORDER BY base_amount ASC',
      [true]
    );

    res.json({
      success: true,
      plans: plans || []
    });
  } catch (error) {
    log.error('Subscription: Get plans error', { error: error.message });
    res.status(500).json({
      success: false,
      message: 'فشل في جلب خطط الاشتراك',
      error: error.message
    });
  }
};

// ========================================
// 2. Get member's own subscription (MEMBER AUTH REQUIRED)
// ========================================
export const getMemberSubscription = async (req, res) => {
  try {
    const member_id = req.user?.member_id || req.user?.id;
    const member_phone = req.user?.phone;

    log.info('getMemberSubscription called', { member_id, member_phone, user: JSON.stringify(req.user) });

    if (!member_id) {
      return res.status(401).json({
        success: false,
        message: 'معرف العضو غير موجود'
      });
    }

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(member_id))) {
      return res.status(404).json({
        success: false,
        message: 'العضو غير موجود'
      });
    }

    // STEP 1: Get member info including current_balance from members table (source of truth)
    const { rows: memberRows } = await query(
      'SELECT id, phone, current_balance, full_name_ar, subscription_started_on FROM members WHERE id = $1',
      [member_id]
    );
    const memberInfo = memberRows[0];

    if (!memberInfo) {
      return res.status(404).json({
        success: false,
        message: 'العضو غير موجود'
      });
    }

    const memberBalance = clampSubscriptionBalance(memberInfo.current_balance);
    log.info('getMemberSubscription: member info', { id: memberInfo.id, phone: memberInfo.phone, current_balance: memberInfo.current_balance });

    // STEP 2: Calculate balance from payments table
    // Try multiple strategies to match payments to this member
    let totalPaid = 0;
    let lastPaymentDate = null;
    let paymentCount = 0;

    // Strategy 1: match by beneficiary_id = member.id
    try {
      const { rows: balanceRows } = await query(
        `SELECT COALESCE(SUM(amount), 0) as total_paid, COUNT(*) as payment_count, MAX(payment_date) as last_payment_date
         FROM payments
         WHERE beneficiary_id = $1 AND category = 'subscription'
           AND amount > 0 AND status IN ('approved', 'paid')`,
        [member_id]
      );
      totalPaid = parseFloat(balanceRows[0]?.total_paid || 0);
      paymentCount = parseInt(balanceRows[0]?.payment_count || 0);
      lastPaymentDate = balanceRows[0]?.last_payment_date;
      log.info('getMemberSubscription: Strategy 1 (beneficiary_id=member_id)', { totalPaid, paymentCount, member_id });
    } catch (e) {
      log.error('getMemberSubscription: Strategy 1 failed', { error: e.message });
    }

    // Strategy 2: if no payments found by ID, try by payer_id
    if (paymentCount === 0) {
      try {
        const { rows: balanceRows } = await query(
          `SELECT COALESCE(SUM(amount), 0) as total_paid, COUNT(*) as payment_count, MAX(payment_date) as last_payment_date
           FROM payments
           WHERE payer_id = $1
             AND (beneficiary_id IS NULL OR beneficiary_id = payer_id)
             AND category = 'subscription'
             AND amount > 0 AND status IN ('approved', 'paid')`,
          [member_id]
        );
        const paidAsPayer = parseFloat(balanceRows[0]?.total_paid || 0);
        const payerCount = parseInt(balanceRows[0]?.payment_count || 0);
        log.info('getMemberSubscription: Strategy 2 (payer_id=member_id)', { paidAsPayer, payerCount, member_id });
        if (payerCount > 0) {
          totalPaid = paidAsPayer;
          paymentCount = payerCount;
          lastPaymentDate = balanceRows[0]?.last_payment_date;
        }
      } catch (e) {
        log.error('getMemberSubscription: Strategy 2 failed', { error: e.message });
      }
    }

    // Strategy 3: if still no payments, try matching by member_id column in payments
    if (paymentCount === 0) {
      try {
        const { rows: balanceRows } = await query(
          `SELECT COALESCE(SUM(amount), 0) as total_paid, COUNT(*) as payment_count, MAX(payment_date) as last_payment_date
           FROM payments
           WHERE member_id = $1 AND category = 'subscription'
             AND amount > 0 AND status IN ('approved', 'paid')`,
          [member_id]
        );
        const paidByMemberId = parseFloat(balanceRows[0]?.total_paid || 0);
        const memberIdCount = parseInt(balanceRows[0]?.payment_count || 0);
        log.info('getMemberSubscription: Strategy 3 (member_id column)', { paidByMemberId, memberIdCount, member_id });
        if (memberIdCount > 0) {
          totalPaid = paidByMemberId;
          paymentCount = memberIdCount;
          lastPaymentDate = balanceRows[0]?.last_payment_date;
        }
      } catch (e) {
        log.warn('getMemberSubscription: Strategy 3 failed (member_id column may not exist)', { error: e.message });
      }
    }

    // Strategy 4: Use members.current_balance as final fallback (source of truth)
    if (paymentCount === 0 && memberBalance > 0) {
      log.info('getMemberSubscription: Using members.current_balance as fallback', { memberBalance });
      totalPaid = memberBalance;
    }

    // Also try v_subscription_overview for extra fields (plan_name etc)
    let subscriptionExtra = null;
    try {
      const { rows } = await query(
        'SELECT plan_name, next_payment_due FROM v_subscription_overview WHERE member_id = $1 LIMIT 1',
        [member_id]
      );
      subscriptionExtra = rows[0];
    } catch (e) {
      log.warn('v_subscription_overview query failed, using payments only', { error: e.message });
    }

    // members.current_balance is the authoritative imported/reconciled value.
    // Payment rows are incomplete for legacy years, so they are metadata only.
    const actualBalance = memberBalance;
    const amountDue = remainingSubscriptionBalance(actualBalance);
    const status = subscriptionStatusFromBalance(actualBalance);
    const monthsPaidAhead = subscriptionMonthsFromBalance(actualBalance);

    res.json({
      success: true,
      subscription: {
        id: String(member_id),
        member_id: String(member_id),
        status: status,
        current_balance: String(actualBalance),
        total_paid: String(actualBalance),
        total_required: String(SUBSCRIPTION_POLICY.MAX_BALANCE),
        months_paid_ahead: monthsPaidAhead,
        next_payment_due: subscriptionExtra?.next_payment_due || null,
        last_payment_date: lastPaymentDate ? String(lastPaymentDate) : null,
        amount_due: String(amountDue),
        plan_name: memberInfo.subscription_started_on ? 'اشتراك من تاريخ الإضافة' : subscriptionExtra?.plan_name || 'اشتراك سنوي',
        ...subscriptionSinceAddition(memberInfo.subscription_started_on, actualBalance)
      }
    });
  } catch (error) {
    log.error('Subscription: Get member subscription error', { error: error.message, stack: error.stack, user: JSON.stringify(req.user) });
    res.status(500).json({
      success: false,
      message: 'فشل في جلب بيانات الاشتراك',
      error: error.message
    });
  }
};

// ========================================
// 3. Get payment history (MEMBER AUTH REQUIRED)
// ========================================
export const getPaymentHistory = async (req, res) => {
  try {
    const member_id = req.user?.member_id || req.user?.id;
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const offset = (page - 1) * limit;

    log.info('getPaymentHistory called', { member_id });

    if (!member_id) {
      return res.status(401).json({
        success: false,
        message: 'معرف العضو غير موجود'
      });
    }

    const memberId = String(member_id);

    // Try multiple strategies to find payments for this member
    let rawPayments = [];
    let total = 0;
    let matchStrategy = 'none';

    // Strategy 1: beneficiary_id
    const { rows: countRows1 } = await query(
      `SELECT COUNT(*) AS count FROM payments
       WHERE beneficiary_id = $1 AND category = 'subscription'
         AND amount > 0 AND status IN ('approved', 'paid')`,
      [memberId]
    );
    total = parseInt(countRows1[0].count) || 0;

    if (total > 0) {
      matchStrategy = 'beneficiary_id';
      const { rows } = await query(
        `SELECT id, beneficiary_id, payer_id, subscription_year, fiscal_year, amount, payment_date, payment_method, receipt_number, notes, notes_ar, status, category, created_at
         FROM payments
         WHERE beneficiary_id = $1 AND category = 'subscription'
           AND amount > 0 AND status IN ('approved', 'paid')
         ORDER BY payment_date DESC NULLS LAST, created_at DESC
         LIMIT $2 OFFSET $3`,
        [memberId, limit, offset]
      );
      rawPayments = rows;
    }

    // Strategy 2: payer_id
    if (total === 0) {
      const { rows: countRows2 } = await query(
        `SELECT COUNT(*) AS count FROM payments
         WHERE payer_id = $1
           AND (beneficiary_id IS NULL OR beneficiary_id = payer_id)
           AND category = 'subscription'
           AND amount > 0 AND status IN ('approved', 'paid')`,
        [memberId]
      );
      total = parseInt(countRows2[0].count) || 0;
      if (total > 0) {
        matchStrategy = 'payer_id';
        const { rows } = await query(
          `SELECT id, beneficiary_id, payer_id, subscription_year, fiscal_year, amount, payment_date, payment_method, receipt_number, notes, notes_ar, status, category, created_at
           FROM payments
           WHERE payer_id = $1
             AND (beneficiary_id IS NULL OR beneficiary_id = payer_id)
             AND category = 'subscription'
             AND amount > 0 AND status IN ('approved', 'paid')
           ORDER BY payment_date DESC NULLS LAST, created_at DESC
           LIMIT $2 OFFSET $3`,
          [memberId, limit, offset]
        );
        rawPayments = rows;
      }
    }

    // Strategy 3: member_id column (if exists)
    if (total === 0) {
      try {
        const { rows: countRows3 } = await query(
          `SELECT COUNT(*) AS count FROM payments
           WHERE member_id = $1 AND category = 'subscription'
             AND amount > 0 AND status IN ('approved', 'paid')`,
          [memberId]
        );
        total = parseInt(countRows3[0].count) || 0;
        if (total > 0) {
          matchStrategy = 'member_id';
          const { rows } = await query(
            `SELECT id, beneficiary_id, payer_id, subscription_year, fiscal_year, amount, payment_date, payment_method, receipt_number, notes, notes_ar, status, category, created_at
             FROM payments
             WHERE member_id = $1 AND category = 'subscription'
               AND amount > 0 AND status IN ('approved', 'paid')
             ORDER BY payment_date DESC NULLS LAST, created_at DESC
             LIMIT $2 OFFSET $3`,
            [memberId, limit, offset]
          );
          rawPayments = rows;
        }
      } catch (e) {
        log.warn('getPaymentHistory: member_id column strategy failed', { error: e.message });
      }
    }

    log.info('getPaymentHistory result', { total, matchStrategy, member_id: memberId });

    // Format to match iOS Payment model expectations
    const payments = rawPayments.map(p => ({
      id: String(p.id),
      amount: parseFloat(p.amount) || 0,
      payment_date: p.payment_date ? new Date(p.payment_date).toISOString().split('T')[0] : (p.created_at ? new Date(p.created_at).toISOString().split('T')[0] : null),
      status: p.status || 'approved',
      year: p.subscription_year || p.fiscal_year || (p.payment_date ? new Date(p.payment_date).getFullYear() : new Date(p.created_at).getFullYear()),
      receipt_url: null,
      receipt_number: p.receipt_number || `RCP-${memberId.substring(0, 8)}`,
      notes: p.notes_ar || p.notes || (p.category ? `دفعة ${p.category}` : 'دفعة'),
      payment_method: p.payment_method || 'cash'
    }));

    res.json({
      success: true,
      payments: payments,
      total,
      page,
      limit
    });
  } catch (error) {
    log.error('Subscription: Get payment history error', { error: error.message, stack: error.stack });
    res.status(500).json({
      success: false,
      message: 'فشل في جلب سجل الدفعات',
      error: error.message
    });
  }
};

// ========================================
// 4. Get all subscriptions (ADMIN ONLY)
// Uses the view for member/plan metadata and members.current_balance for money.
// ========================================
export const getAllSubscriptions = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const statusFilter = req.query.status; // 'all', 'active', 'overdue'
    const searchTerm = req.query.search;

    const params = [];
    const searchClause = searchTerm
      ? 'WHERE (v.member_name ILIKE $1 OR v.phone ILIKE $1)'
      : '';
    if (searchTerm) params.push(`%${searchTerm}%`);

    const { rows } = await query(
      `SELECT v.*, m.current_balance AS member_current_balance, m.subscription_started_on
       FROM v_subscription_overview v
       LEFT JOIN members m ON m.id = v.member_id
       ${searchClause}
       ORDER BY v.next_payment_due ASC NULLS LAST`,
      params
    );

    const normalizedRows = rows.map(normalizeSubscriptionRow);
    const filteredRows = statusFilter && statusFilter !== 'all'
      ? normalizedRows.filter(subscription => subscription.status === statusFilter)
      : normalizedRows;
    const total = filteredRows.length;
    const offset = (page - 1) * limit;
    const subscriptions = filteredRows.slice(offset, offset + limit);

    const { rows: statsRows } = await query(
      `SELECT m.current_balance AS member_current_balance, m.subscription_started_on
       FROM subscriptions s
       INNER JOIN members m ON m.id = s.member_id`
    );
    const stats = statsRows.map(row => normalizeSubscriptionRow(row).status);

    const statsData = {
      total_members: stats?.length || 0,
      active: stats?.filter(status => status === 'active').length || 0,
      overdue: stats?.filter(status => status === 'overdue').length || 0
    };

    res.json({
      success: true,
      subscriptions: subscriptions || [],
      total,
      page,
      limit,
      stats: statsData
    });
  } catch (error) {
    log.error('Subscription: Get all subscriptions error', { error: error.message, stack: error.stack });
    res.status(500).json({
      success: false,
      message: 'فشل في جلب الاشتراكات',
      error: error.message
    });
  }
};

// ========================================
// 5. Get dashboard statistics (ADMIN ONLY)
// ========================================
export const getSubscriptionStats = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT m.current_balance AS member_current_balance, m.subscription_started_on
       FROM subscriptions s
       INNER JOIN members m ON m.id = s.member_id`
    );
    const subscriptions = rows.map(row => normalizeSubscriptionRow(row));

    const total_members = subscriptions.length;
    const active = subscriptions.filter(s => s.status === 'active').length;
    const overdue = subscriptions.filter(s => s.status === 'overdue').length;

    // Monthly revenue: 50 SAR per member
    const monthly_revenue = total_members * SUBSCRIPTION_POLICY.MONTHLY_FEE;

    // Total overdue amount
    const overdue_amount = subscriptions
      .filter(s => s.status === 'overdue')
      .reduce((sum, s) => sum + s.amount_due, 0);

    // Average months paid ahead
    const avg_months_ahead = total_members > 0
      ? subscriptions.reduce((sum, s) => sum + (s.months_paid_ahead || 0), 0) / total_members
      : 0;

    res.json({
      success: true,
      total_members,
      active,
      overdue,
      monthly_revenue,
      overdue_amount,
      avg_months_ahead: Math.round(avg_months_ahead * 10) / 10
    });
  } catch (error) {
    log.error('Subscription: Get stats error', { error: error.message });
    res.status(500).json({
      success: false,
      message: 'فشل في جلب الإحصائيات',
      error: error.message
    });
  }
};

// ========================================
// 6. Get overdue members only (ADMIN ONLY)
// ========================================
export const getOverdueMembers = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT v.*, m.current_balance AS member_current_balance, m.subscription_started_on
       FROM v_subscription_overview v
       INNER JOIN members m ON m.id = v.member_id
       WHERE COALESCE(m.current_balance, 0) < $1
       ORDER BY v.next_payment_due ASC NULLS LAST`,
      [SUBSCRIPTION_POLICY.MAX_BALANCE]
    );
    const overdueMembers = rows.map(normalizeSubscriptionRow).filter(row => row.status === 'overdue');

    const total_due = overdueMembers.reduce((sum, member) =>
      sum + member.amount_due, 0);

    res.json({
      success: true,
      overdue_members: overdueMembers || [],
      total_due
    });
  } catch (error) {
    log.error('Subscription: Get overdue members error', { error: error.message });
    res.status(500).json({
      success: false,
      message: 'فشل في جلب الأعضاء المتأخرين',
      error: error.message
    });
  }
};

// ========================================
// 7. Record a payment (ADMIN ONLY)
// Supports pay-on-behalf: payer_id pays, beneficiary_id receives credit
// TRANSACTION: payment insert + subscription update + member balance update + notification
// ========================================
export const recordPayment = async (req, res) => {
  try {
    const {
      member_id,      // Legacy field - used as payer if no payer_id specified
      payer_id,       // Who is paying (optional, defaults to member_id)
      beneficiary_id, // Who receives credit (optional, defaults to member_id)
      amount,
      months,
      payment_method,
      receipt_number,
      notes
    } = req.body;

    // Determine actual payer and beneficiary
    const actualPayerId = payer_id || member_id;
    const actualBeneficiaryId = beneficiary_id || member_id;
    const isOnBehalf = actualPayerId !== actualBeneficiaryId;
    const manualPaymentMethod = assertManualPaymentMethod(payment_method, {
      allowBankTransfer: false,
      fallback: 'cash',
    });

    // Validation
    if (!actualBeneficiaryId || !amount || !months) {
      return res.status(400).json({
        success: false,
        message: 'البيانات المطلوبة: member_id أو beneficiary_id, amount, months'
      });
    }

    const numericAmount = toFiniteAmount(amount, Number.NaN);
    const numericMonths = Number.parseInt(months, 10);

    if (!Number.isFinite(numericAmount) || numericAmount < SUBSCRIPTION_POLICY.MONTHLY_FEE) {
      return res.status(400).json({
        success: false,
        message: 'الحد الأدنى للدفع 50 ريال'
      });
    }

    if (numericAmount % SUBSCRIPTION_POLICY.MONTHLY_FEE !== 0) {
      return res.status(400).json({
        success: false,
        message: 'المبلغ يجب أن يكون من مضاعفات الـ 50 ريال'
      });
    }

    if (numericMonths !== numericAmount / SUBSCRIPTION_POLICY.MONTHLY_FEE) {
      return res.status(400).json({
        success: false,
        message: 'عدد الأشهر لا يطابق مبلغ الدفعة'
      });
    }

    // Read-only lookups before transaction
    const { rows: subRows } = await query(
      'SELECT * FROM subscriptions WHERE member_id = $1 LIMIT 1',
      [actualBeneficiaryId]
    );
    const subscription = subRows[0];

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: 'لم يتم العثور على اشتراك للعضو المستفيد'
      });
    }

    // Get beneficiary's user_id for notification
    const { rows: beneficiaryRows } = await query(
      'SELECT user_id, full_name, current_balance FROM members WHERE id = $1 LIMIT 1',
      [actualBeneficiaryId]
    );
    const beneficiaryMember = beneficiaryRows[0];

    if (!beneficiaryMember) {
      return res.status(404).json({
        success: false,
        message: 'لم يتم العثور على العضو المستفيد'
      });
    }

    const currentBalance = clampSubscriptionBalance(beneficiaryMember.current_balance);
    const remainingBalance = remainingSubscriptionBalance(currentBalance);
    if (numericAmount > remainingBalance) {
      return res.status(409).json({
        success: false,
        message: `الدفعة تتجاوز الرصيد المتبقي (${remainingBalance} ريال)`,
        current_balance: currentBalance,
        remaining_balance: remainingBalance,
        maximum_balance: SUBSCRIPTION_POLICY.MAX_BALANCE
      });
    }

    // Get payer's info if on-behalf payment
    let payerMember = null;
    if (isOnBehalf && actualPayerId) {
      const { rows: payerRows } = await query(
        'SELECT user_id, full_name FROM members WHERE id = $1 LIMIT 1',
        [actualPayerId]
      );
      payerMember = payerRows[0];
    }

    let new_balance = currentBalance + numericAmount;
    let months_paid_ahead = subscriptionMonthsFromBalance(new_balance);
    let status = subscriptionStatusFromBalance(new_balance);
    let next_payment_due = status === 'active' ? null : new Date();

    // === TRANSACTION: payment + subscription + member balance + notification ===
    const client = await getClient();
    let payment;
    try {
      await client.query('BEGIN');

      // Serialize payments for the same beneficiary to prevent concurrent
      // requests from crossing the SAR 3,000 ceiling.
      const { rows: lockedMemberRows } = await client.query(
        'SELECT current_balance FROM members WHERE id = $1 FOR UPDATE',
        [actualBeneficiaryId]
      );
      const lockedBalance = clampSubscriptionBalance(lockedMemberRows[0]?.current_balance);
      if (numericAmount > remainingSubscriptionBalance(lockedBalance)) {
        const capError = new Error('الدفعة تتجاوز الحد الأقصى للاشتراك (3,000 ريال)');
        capError.statusCode = 409;
        throw capError;
      }
      new_balance = lockedBalance + numericAmount;
      months_paid_ahead = subscriptionMonthsFromBalance(new_balance);
      status = subscriptionStatusFromBalance(new_balance);
      next_payment_due = status === 'active' ? null : new Date();

      // 1. Insert payment
      const { rows: paymentRows } = await client.query(
        `INSERT INTO payments (
          subscription_id, payer_id, beneficiary_id, is_on_behalf,
          amount, months_purchased, payment_date, payment_method,
          receipt_number, reference_number, category, status, processed_by, processing_notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
        RETURNING *`,
        [
          subscription.id,
          actualPayerId,
          actualBeneficiaryId,
          isOnBehalf,
          numericAmount,
          numericMonths,
          new Date().toISOString(),
          manualPaymentMethod,
          receipt_number || `REC-${Date.now()}`,
          `REF-${Date.now()}`,
          'subscription',
          'paid',
          req.user.id || req.user.user_id,
          isOnBehalf
            ? `دفع نيابة عن العضو - ${notes || ''}`.trim()
            : (notes || '')
        ]
      );
      payment = paymentRows[0];

      // 2. Update subscription
      await client.query(
        `UPDATE subscriptions SET
          current_balance = $1, months_paid_ahead = $2,
          next_payment_due = $3, last_payment_date = $4,
          last_payment_amount = $5, status = $6,
          amount = $7, total_amount = $7, paid_amount = $1,
          remaining_amount = $8, payment_status = $9,
          start_date = '2021-01-01', end_date = '2025-12-31', updated_at = $10
        WHERE id = $11`,
        [
          new_balance,
          months_paid_ahead,
          next_payment_due?.toISOString() || null,
          new Date().toISOString(),
          numericAmount,
          status,
          SUBSCRIPTION_POLICY.MAX_BALANCE,
          remainingSubscriptionBalance(new_balance),
          status === 'active' ? 'paid' : 'pending',
          new Date().toISOString(),
          subscription.id
        ]
      );

      // 3. Update beneficiary's member balance (all balance fields)
      await client.query(
        `UPDATE members
         SET balance = $1, current_balance = $1, total_balance = $1,
             total_paid = $1, is_compliant = ($1 >= $2),
             balance_status = CASE WHEN $1 >= $2 THEN 'sufficient' ELSE 'insufficient' END,
             payment_status = CASE WHEN $1 >= $2 THEN 'paid' ELSE 'pending' END,
             updated_at = NOW()
         WHERE id = $3`,
        [new_balance, SUBSCRIPTION_POLICY.MAX_BALANCE, actualBeneficiaryId]
      );

      await syncSubscriptionSinceAddition((text, params) => client.query(text, params), actualBeneficiaryId);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    // 4. Notify the beneficiary member after COMMIT (inbox + push; the
    // notifications trigger queues WhatsApp). payment_id in metadata gives
    // the queue key payment:<id>:<member>, the same key the payments receipt
    // trigger uses for the payer, so a self-payment gets one WhatsApp only
    // while an on-behalf beneficiary gets their own message.
    const amountLabel = `${numericAmount.toLocaleString('en-US', { maximumFractionDigits: 2 })} ر.س`;
    createMemberNotification(actualBeneficiaryId, {
      title: isOnBehalf ? 'تم استلام دفعة نيابة عنك' : 'تم استلام دفعتك',
      body: isOnBehalf && payerMember?.full_name
        ? `تم تسجيل دفعة اشتراك بمبلغ ${amountLabel} من ${payerMember.full_name} نيابة عنك. شكراً لك!`
        : `تم تسجيل دفعة اشتراك بمبلغ ${amountLabel}. شكراً لك!`,
      type: 'subscription_payment_confirmed',
      priority: 'high',
      relatedId: payment.id,
      relatedType: 'payment',
      data: { payment_id: payment.id, on_behalf: isOnBehalf, new_balance }
    }).catch((notifyError) => {
      log.warn('Subscription payment notification failed (non-blocking)', {
        paymentId: payment.id,
        error: notifyError.message
      });
    });

    res.json({
      success: true,
      message: isOnBehalf
        ? `تم تسجيل الدفعة نيابة عن ${beneficiaryMember?.full_name || 'العضو'} بنجاح`
        : 'تم تسجيل الدفعة بنجاح',
      new_balance,
      months_ahead: months_paid_ahead,
      next_due: next_payment_due?.toISOString().split('T')[0] || null,
      payment_id: payment.id,
      is_on_behalf: isOnBehalf,
      payer: isOnBehalf ? {
        id: actualPayerId,
        name: payerMember?.full_name
      } : null,
      beneficiary: {
        id: actualBeneficiaryId,
        name: beneficiaryMember?.full_name
      }
    });
  } catch (error) {
    log.error('Subscription: Record payment error', { error: error.message });
    res.status(error.statusCode || 500).json({
      success: false,
      message: 'فشل في تسجيل الدفعة',
      error: error.message
    });
  }
};

// ========================================
// 8. Send payment reminder (ADMIN ONLY)
// ========================================
export const sendPaymentReminder = async (req, res) => {
  try {
    const { member_ids, send_to_all } = req.body;

    let targetMembers = [];

    if (send_to_all) {
      // Get all overdue members
      const { rows: overdue } = await query(
        'SELECT member_id FROM v_subscription_overview WHERE status = $1',
        ['overdue']
      );

      targetMembers = overdue?.map(m => m.member_id) || [];
    } else if (member_ids && Array.isArray(member_ids)) {
      targetMembers = member_ids;
    } else {
      return res.status(400).json({
        success: false,
        message: 'يجب تحديد member_ids أو send_to_all'
      });
    }

    if (targetMembers.length === 0) {
      return res.json({
        success: true,
        sent: 0,
        failed: 0,
        message: 'لا يوجد أعضاء للإرسال إليهم'
      });
    }

    // Get member details
    const { rows: members } = await query(
      'SELECT id, user_id, full_name, phone FROM members WHERE id = ANY($1)',
      [targetMembers]
    );

    let sent = 0;
    let failed = 0;
    const details = [];

    // Send notifications
    for (const member of members) {
      if (member.id) {
        try {
          await query(
            `INSERT INTO notifications (member_id, user_id, title, message, type, priority, read)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              member.id,
              member.user_id || null,
              'تنبيه دفع الاشتراك',
              'اشتراكك الشهري (50 ريال) متأخر. الرجاء الدفع في أقرب وقت.',
              'payment_reminder',
              'high',
              false
            ]
          );

          sent++;
          details.push({
            member_id: member.id,
            phone: member.phone,
            status: 'sent'
          });
        } catch (error) {
          failed++;
          details.push({
            member_id: member.id,
            phone: member.phone,
            status: 'failed',
            error: error.message
          });
        }
      } else {
        failed++;
        details.push({
          member_id: member.id,
          phone: member.phone,
          status: 'failed',
          error: 'No member_id'
        });
      }
    }

    res.json({
      success: true,
      sent,
      failed,
      details: req.query.verbose ? details : undefined,
      message: `تم إرسال ${sent} تذكير بنجاح`
    });
  } catch (error) {
    log.error('Subscription: Send reminder error', { error: error.message });
    res.status(500).json({
      success: false,
      message: 'فشل في إرسال التذكير',
      error: error.message
    });
  }
};
