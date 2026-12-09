import { syncSubscriptionSinceAddition } from './newMemberSubscriptionPolicy.js';
import { query, getClient } from './database.js';
import { log } from '../utils/logger.js';
import { createMemberNotification, sendPushNotification } from './notificationService.js';
import {
  SUBSCRIPTION_POLICY,
  clampSubscriptionBalance,
  remainingSubscriptionBalance,
  subscriptionMonthsFromBalance,
  subscriptionStatusFromBalance
} from '../constants/subscriptionPolicy.js';
import {
  ELECTRONIC_PAYMENT_ALIASES,
  isElectronicPaymentMethod,
  normalizePaymentMethod,
} from '../constants/paymentMethodPolicy.js';

const GATEWAY_PAYMENT_METHODS = new Set(ELECTRONIC_PAYMENT_ALIASES);

function isGatewayManagedPayment(payment) {
  return Boolean(
    payment?.financing_plan_id
    || String(payment?.gateway_provider || '').trim()
    || String(payment?.gateway_payment_id || '').trim()
    || GATEWAY_PAYMENT_METHODS.has(String(payment?.payment_method || '').trim().toLowerCase())
  );
}

function formatSar(value) {
  return `${(Number(value) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} ر.س`;
}

function gatewayManagedStatusError() {
  const error = new Error(
    'لا يمكن تغيير حالة دفعة البوابة يدوياً؛ استخدم التحقق أو الاسترداد المعتمد'
  );
  error.code = 'GATEWAY_MANAGED_PAYMENT_STATUS_IMMUTABLE';
  return error;
}

function assertBankTransferReceipt(payment, targetStatus) {
  if (
    targetStatus === 'paid'
    && String(payment?.payment_method || '').trim().toLowerCase() === 'bank_transfer'
    && !payment?.receipt_document_id
  ) {
    const error = new Error('يجب إرفاق إيصال التحويل البنكي قبل اعتماد الدفعة');
    error.code = 'BANK_TRANSFER_RECEIPT_REQUIRED';
    throw error;
  }
}

/**
 * Payment Processing Service
 * Handles all payment-related operations including validation, processing, and status updates
 */
export class PaymentProcessingService {

  /**
   * Create a new payment with validation
   * @param {Object} paymentData - Payment data
   * @returns {Object} Created payment or error
   */
  static async createPayment(paymentData) {
    try {
      if (isGatewayManagedPayment(paymentData)) {
        throw gatewayManagedStatusError();
      }
      // Validate required fields
      if (!paymentData.payer_id || !paymentData.amount || !paymentData.category) {
        throw new Error('البيانات المطلوبة مفقودة: معرف الدافع، المبلغ، والفئة');
      }

      // Validate member exists
      const memberExists = await this.validateMemberExists(paymentData.payer_id);
      if (!memberExists) {
        throw new Error('العضو غير موجود في النظام');
      }

      // Validate payment amount
      const amountValidation = await this.validatePaymentAmount(paymentData.amount, paymentData.category);
      if (!amountValidation.isValid) {
        throw new Error(amountValidation.message);
      }

      if (paymentData.category === 'subscription') {
        const subscriptionMemberId = paymentData.beneficiary_id || paymentData.payer_id;
        const { rows: memberRows } = await query(
          'SELECT current_balance FROM members WHERE id = $1',
          [subscriptionMemberId]
        );
        if (!memberRows.length) {
          throw new Error('العضو المستفيد غير موجود في النظام');
        }
        const remaining = remainingSubscriptionBalance(memberRows[0].current_balance);
        if (Number(paymentData.amount) > remaining) {
          throw new Error(`مبلغ الاشتراك يتجاوز الرصيد المتبقي (${remaining} ريال)`);
        }
      }

      // Check for duplicate payments
      const isDuplicate = await this.detectDuplicatePayment(paymentData);
      if (isDuplicate) {
        throw new Error('يوجد دفع مماثل مسبقاً لهذا العضو');
      }

      // Generate reference number
      const referenceNumber = this.generateReferenceNumber();

      // Sanitize description/notes
      const sanitizedNotes = this.sanitizeDescription(paymentData.notes || '');
      const status = paymentData.status || 'pending';
      const now = new Date().toISOString();

      // Build columns and values from paymentData, overriding specific fields
      const insertData = {
        ...paymentData,
        reference_number: referenceNumber,
        status,
        notes: sanitizedNotes,
        created_at: now,
        updated_at: now
      };

      const columns = Object.keys(insertData);
      const values = Object.values(insertData);
      const placeholders = columns.map((_, i) => `$${i + 1}`);

      const { rows } = await query(
        `INSERT INTO payments (${columns.join(', ')})
         VALUES (${placeholders.join(', ')})
         RETURNING *`,
        values
      );

      const payment = rows[0];

      // Fetch payer details separately
      const { rows: payerRows } = await query(
        `SELECT id, full_name, phone, email FROM members WHERE id = $1`,
        [payment.payer_id]
      );

      payment.payer = payerRows[0] || null;

      return {
        success: true,
        data: payment,
        message: 'تم إنشاء المدفوع بنجاح'
      };

    } catch (error) {
      return {
        success: false,
        error: error.message || 'فشل في إنشاء المدفوع',
        ...(error.code ? { code: error.code } : {})
      };
    }
  }

  /**
   * Process payment by updating status and handling business logic.
   * Uses a database transaction because it may modify both payments and subscriptions tables.
   * @param {string} paymentId - Payment ID
   * @param {string} method - Payment method
   * @returns {Object} Processing result
   */
  static async processPayment(paymentId, method) {
    const client = await getClient();
    try {
      // Validate payment method
      if (isElectronicPaymentMethod(method)) {
        throw gatewayManagedStatusError();
      }
      const normalizedMethod = normalizePaymentMethod(method);
      const validMethods = ['cash', 'bank_transfer', 'check'];
      if (!validMethods.includes(normalizedMethod)) {
        throw new Error('طريقة دفع غير صالحة');
      }

      await client.query('BEGIN');

      // Get current payment (lock the row for update)
      const { rows: paymentRows } = await client.query(
        `SELECT * FROM payments WHERE id = $1 FOR UPDATE`,
        [paymentId]
      );

      if (!paymentRows.length) {
        throw new Error('المدفوع غير موجود');
      }

      const currentPayment = paymentRows[0];

      if (isGatewayManagedPayment(currentPayment)) {
        throw gatewayManagedStatusError();
      }

      if (currentPayment.status === 'paid') {
        throw new Error('المدفوع مدفوع مسبقاً');
      }

      if (currentPayment.status === 'cancelled') {
        throw new Error('لا يمكن معالجة مدفوع ملغى');
      }

      // The legacy `transfer` alias is canonicalized before checking evidence.
      // Otherwise a cash row could be relabelled as transfer and paid without
      // an archived receipt.
      assertBankTransferReceipt({
        ...currentPayment,
        payment_method: normalizedMethod,
      }, 'paid');

      const now = new Date().toISOString();

      // Update payment status and method
      const { rows: updatedRows } = await client.query(
        `UPDATE payments
         SET status = 'paid', payment_method = $1, processed_at = $2, updated_at = $2
         WHERE id = $3
         RETURNING *`,
        [normalizedMethod, now, paymentId]
      );

      const updatedPayment = updatedRows[0];

      // If subscription payment, update member's subscription within the same transaction
      if (currentPayment.category === 'subscription') {
        await this.updateMemberSubscription(
          currentPayment.beneficiary_id || currentPayment.payer_id,
          currentPayment.amount,
          client
        );
      }

      await client.query('COMMIT');

      // Fetch payer details outside the transaction
      const { rows: payerRows } = await query(
        `SELECT id, full_name, phone, email FROM members WHERE id = $1`,
        [updatedPayment.payer_id]
      );

      updatedPayment.payer = payerRows[0] || null;

      return {
        success: true,
        data: updatedPayment,
        message: 'تم معالجة المدفوع بنجاح'
      };

    } catch (error) {
      await client.query('ROLLBACK');
      return {
        success: false,
        error: error.message || 'فشل في معالجة المدفوع',
        ...(error.code ? { code: error.code } : {})
      };
    } finally {
      client.release();
    }
  }

  /**
   * Update payment status
   * @param {string} paymentId - Payment ID
   * @param {string} status - New status
   * @returns {Object} Update result
   */
  static async updatePaymentStatus(paymentId, status, options = {}) {
    try {
      const { actorId = null, actorRole = null, reason = null } = options;

      const validStatuses = ['pending', 'paid', 'cancelled', 'failed', 'refunded'];
      if (!validStatuses.includes(status)) {
        throw new Error('حالة غير صالحة');
      }

      // Fetch the current row so we can detect the status transition for
      // downstream effects (push notification on pending → paid).
      const { rows: currentRows } = await query(
        'SELECT * FROM payments WHERE id = $1',
        [paymentId]
      );
      if (!currentRows.length) {
        throw new Error('المدفوع غير موجود');
      }
      if (isGatewayManagedPayment(currentRows[0])) {
        throw gatewayManagedStatusError();
      }
      assertBankTransferReceipt(currentRows[0], status);
      const previousStatus = currentRows[0].status;

      const now = new Date().toISOString();
      let sql;
      let params;

      // Paid transition: fill approved_at/by + processed_by.
      // (Schema only has approved_at — no processed_at column — so we skip
      // the latter. approved_at is the canonical "when" the payment was
      // approved.)
      if (status === 'paid') {
        if (actorId) {
          sql = `UPDATE payments
                   SET status        = $1,
                       updated_at    = $2,
                       approved_at   = $2,
                       approved_by   = $3,
                       processed_by  = $3
                 WHERE id = $4
                 RETURNING *`;
          params = [status, now, actorId, paymentId];
        } else {
          sql = `UPDATE payments
                   SET status = $1, updated_at = $2, approved_at = $2
                 WHERE id = $3
                 RETURNING *`;
          params = [status, now, paymentId];
        }
      } else {
        sql = `UPDATE payments
                 SET status = $1, updated_at = $2
               WHERE id = $3
               RETURNING *`;
        params = [status, now, paymentId];
      }

      const { rows } = await query(sql, params);

      if (!rows.length) {
        throw new Error('المدفوع غير موجود');
      }

      const payment = rows[0];

      if (payment.category === 'subscription' && previousStatus !== status) {
        await this.updateMemberSubscription(
          payment.beneficiary_id || payment.payer_id,
          payment.amount
        );
      }

      // Fetch payer details
      const { rows: payerRows } = await query(
        `SELECT id, full_name, phone, email FROM members WHERE id = $1`,
        [payment.payer_id]
      );

      payment.payer = payerRows[0] || null;

      // Audit log entry — matches the installed audit_logs schema
      // (user_id, user_role, action_type, details text). Non-blocking.
      try {
        const details = JSON.stringify({
          payment_id: paymentId,
          from: previousStatus,
          to: status,
          amount: payment.amount,
          member_id: payment.payer_id,
          member_name: payment.payer?.full_name || null,
          reason: reason || null
        });
        await query(
          `INSERT INTO audit_logs
             (user_id, user_role, action_type, details, created_at)
           VALUES ($1, $2, $3, $4, NOW())`,
          [
            actorId,
            actorRole,
            `payment.${previousStatus}_to_${status}`,
            details
          ]
        );
      } catch (auditErr) {
        log.warn('audit_logs write failed (non-blocking)', {
          paymentId,
          error: auditErr.message
        });
      }

      // Fire approval notification on pending* → paid transition.
      // Non-blocking: failures are logged but never rolled back the status update.
      const pendingStates = new Set(['pending', 'pending_verification']);
      if (pendingStates.has(previousStatus) && status === 'paid') {
        // Intentionally not awaited — fire-and-forget.
        PaymentProcessingService.sendApprovalNotification(payment).catch((err) => {
          log.warn('Approval notification failed (non-blocking)', {
            paymentId,
            error: err.message
          });
        });
      }

      // Fire rejection notification on pending* → cancelled transition (admin
      // rejected the payment). The member needs to know WHY so they can
      // correct and resubmit. Reason is passed through from the PUT body.
      if (pendingStates.has(previousStatus) && status === 'cancelled') {
        PaymentProcessingService.sendRejectionNotification(payment, reason).catch((err) => {
          log.warn('Rejection notification failed (non-blocking)', {
            paymentId,
            error: err.message
          });
        });
      }

      return {
        success: true,
        data: payment,
        message: 'تم تحديث حالة المدفوع بنجاح'
      };

    } catch (error) {
      return {
        success: false,
        error: error.message || 'فشل في تحديث حالة المدفوع',
        ...(error.code ? { code: error.code } : {})
      };
    }
  }

  /**
   * Send a push notification to the payer that their payment was approved.
   * Also logs an entry in notification_logs for auditability.
   * Never throws — callers assume this is best-effort.
   *
   * @param {Object} payment - The payment row (must include payer_id and amount)
   */
  static async sendApprovalNotification(payment) {
    if (!payment?.payer_id) return;

    const amount = Number(payment.amount) || 0;
    const title  = 'تم اعتماد دفعتك';
    const body   = `تم اعتماد دفعتك بمبلغ ${amount} ر.س`;

    let sendResult = { success: false, error: 'not_sent' };
    try {
      sendResult = await sendPushNotification(
        payment.payer_id,
        { title, body },
        {
          type: 'payment_approved',
          paymentId: String(payment.id),
          amount: String(amount),
          category: String(payment.category || '')
        }
      );
    } catch (err) {
      sendResult = { success: false, error: err.message };
    }

    // Audit-log regardless of delivery success so we can see failures later.
    try {
      await query(
        `INSERT INTO notification_logs
           (member_id, title, body, data, status, success_count, failure_count,
            error_message, sent_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, NOW())`,
        [
          payment.payer_id,
          title,
          body,
          JSON.stringify({
            type: 'payment_approved',
            paymentId: payment.id,
            amount,
            category: payment.category || null
          }),
          sendResult.success ? 'sent' : 'failed',
          sendResult.success ? (sendResult.devicesReached || 1) : 0,
          sendResult.success ? 0 : 1,
          sendResult.success ? null : (sendResult.error || 'unknown_error')
        ]
      );
    } catch (err) {
      // Audit log failure must not break the approval flow.
      log.warn('Could not write notification_logs entry', { error: err.message });
    }

    // The payer's WhatsApp receipt comes from the payments_whatsapp_receipt
    // trigger. For an on-behalf payment the beneficiary would otherwise hear
    // nothing, so write their member inbox row (queued for WhatsApp by the
    // notifications trigger, keyed payment:<id>:<beneficiary> via payment_id).
    if (payment.beneficiary_id && String(payment.beneficiary_id) !== String(payment.payer_id)) {
      try {
        await createMemberNotification(payment.beneficiary_id, {
          title: 'تم استلام دفعة نيابة عنك',
          body: payment.payer?.full_name
            ? `سدّد ${payment.payer.full_name} مبلغ ${formatSar(amount)} نيابة عنك.`
            : `تم اعتماد دفعة بمبلغ ${formatSar(amount)} لصالحك.`,
          type: 'payment_receipt',
          priority: 'high',
          relatedId: payment.id,
          relatedType: 'payment',
          data: { payment_id: payment.id, category: payment.category || null, on_behalf: true }
        });
      } catch (err) {
        log.warn('Beneficiary approval notification failed (non-blocking)', {
          paymentId: payment.id,
          error: err.message
        });
      }
    }
  }

  /**
   * Send a push notification to the payer that their payment was rejected,
   * and include the admin's reason so the member can fix and resubmit.
   * Also logs an entry in notification_logs for auditability.
   * Never throws — callers assume this is best-effort.
   *
   * @param {Object} payment - The payment row (must include payer_id and amount)
   * @param {string|null} reason - Admin-provided rejection reason
   */
  static async sendRejectionNotification(payment, reason = null) {
    if (!payment?.payer_id) return;

    const amount = Number(payment.amount) || 0;
    const trimmedReason = (reason && String(reason).trim()) || null;
    const title = 'تم رفض دفعتك';
    const body  = trimmedReason
      ? `تم رفض دفعتك بمبلغ ${formatSar(amount)}. السبب: ${trimmedReason}`
      : `تم رفض دفعتك بمبلغ ${formatSar(amount)}. الرجاء التواصل مع الإدارة أو إعادة رفع إيصال صحيح.`;

    // Member inbox row (push + WhatsApp queue via the notifications trigger).
    // No payment_id in metadata on purpose: a rejection must not share the
    // payment receipt's WhatsApp idempotency key.
    let sendResult = { success: false, error: 'not_sent' };
    try {
      sendResult = await createMemberNotification(payment.payer_id, {
        title,
        body,
        type: 'payment_receipt',
        priority: 'high',
        relatedId: payment.id,
        relatedType: 'payment',
        data: {
          rejected_payment_id: payment.id,
          status: 'rejected',
          category: payment.category || null,
          reason: trimmedReason
        }
      }) || sendResult;
    } catch (err) {
      sendResult = { success: false, error: err.message };
    }

    // Audit-log regardless of delivery success so we can see failures later.
    try {
      await query(
        `INSERT INTO notification_logs
           (member_id, title, body, data, status, success_count, failure_count,
            error_message, sent_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, NOW())`,
        [
          payment.payer_id,
          title,
          body,
          JSON.stringify({
            type: 'payment_rejected',
            paymentId: payment.id,
            amount,
            category: payment.category || null,
            reason: trimmedReason
          }),
          sendResult.success ? 'sent' : 'failed',
          sendResult.success ? (sendResult.devicesReached || 1) : 0,
          sendResult.success ? 0 : 1,
          sendResult.success ? null : (sendResult.error || 'unknown_error')
        ]
      );
    } catch (err) {
      log.warn('Could not write notification_logs entry', { error: err.message });
    }
  }

  /**
   * Generate unique reference number in format: SH-XXXXXXXX-XXXX
   * @returns {string} Reference number
   */
  static generateReferenceNumber() {
    const prefix = 'SH';
    const timestamp = Date.now().toString().slice(-8); // Last 8 digits of timestamp
    const random = Math.random().toString(36).substring(2, 6).toUpperCase(); // 4 random chars
    return `${prefix}-${timestamp}-${random}`;
  }

  /**
   * Validate payment amount based on category
   * @param {number} amount - Amount to validate
   * @param {string} category - Payment category
   * @returns {Object} Validation result
   */
  static validatePaymentAmount(amount, category) {
    try {
      const numAmount = parseFloat(amount);

      // Basic amount validation
      if (isNaN(numAmount) || numAmount <= 0) {
        return {
          isValid: false,
          message: 'المبلغ يجب أن يكون رقماً موجباً'
        };
      }

      // Maximum amount validation (100,000 SAR)
      if (numAmount > 100000) {
        return {
          isValid: false,
          message: 'المبلغ يتجاوز الحد الأقصى المسموح (100,000 ريال)'
        };
      }

      // Category-specific validation
      if (category === 'subscription') {
        // Minimum 50 SAR for subscriptions
        if (numAmount < 50) {
          return {
            isValid: false,
            message: 'الحد الأدنى للاشتراك 50 ريال سعودي'
          };
        }

        // Must be multiple of 50 for subscriptions
        if (numAmount % 50 !== 0) {
          return {
            isValid: false,
            message: 'مبلغ الاشتراك يجب أن يكون من مضاعفات الـ 50 ريال'
          };
        }

        if (numAmount > SUBSCRIPTION_POLICY.MAX_BALANCE) {
          return {
            isValid: false,
            message: 'مبلغ الاشتراك يتجاوز الحد الأقصى (3,000 ريال)'
          };
        }
      }

      // Event fees validation
      if (category === 'event') {
        if (numAmount < 10) {
          return {
            isValid: false,
            message: 'الحد الأدنى لرسوم الفعاليات 10 ريال سعودي'
          };
        }
      }

      return {
        isValid: true,
        message: 'المبلغ صالح'
      };

    } catch (error) {
      return {
        isValid: false,
        message: 'خطأ في التحقق من صحة المبلغ'
      };
    }
  }

  /**
   * Detect duplicate payment
   * @param {Object} paymentData - Payment data to check
   * @returns {boolean} True if duplicate found
   */
  static async detectDuplicatePayment(paymentData) {
    try {
      const timeThreshold = new Date();
      timeThreshold.setHours(timeThreshold.getHours() - 1); // 1 hour window

      const { rows } = await query(
        `SELECT id FROM payments
         WHERE payer_id = $1
           AND amount = $2
           AND category = $3
           AND status = ANY($4)
           AND created_at >= $5`,
        [
          paymentData.payer_id,
          paymentData.amount,
          paymentData.category,
          ['pending', 'paid'],
          timeThreshold.toISOString()
        ]
      );

      return rows && rows.length > 0;

    } catch (error) {
      log.error('Error detecting duplicate payment:', { error: error.message });
      return false; // Don't block payment creation on error
    }
  }

  /**
   * Validate if member exists
   * @param {string} memberId - Member ID
   * @returns {boolean} True if member exists
   */
  static async validateMemberExists(memberId) {
    try {
      const { rows } = await query(
        `SELECT id FROM members WHERE id = $1 AND is_active = true`,
        [memberId]
      );

      return rows.length > 0;
    } catch (error) {
      return false;
    }
  }

  /**
   * Sanitize description/notes field
   * @param {string} description - Raw description
   * @returns {string} Sanitized description
   */
  static sanitizeDescription(description) {
    if (!description) {return '';}

    // Remove HTML tags and script content
    let sanitized = description.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
    sanitized = sanitized.replace(/<[^>]+>/g, '');

    // Remove potentially dangerous characters
    sanitized = sanitized.replace(/[<>'"&]/g, '');

    // Trim and limit length
    sanitized = sanitized.trim().substring(0, 500);

    return sanitized;
  }

  /**
   * Update member subscription after payment.
   * Accepts an optional database client to participate in an existing transaction.
   * @param {string} memberId - Member ID
   * @param {number} amount - Payment amount
   * @param {Object} [dbClient] - Optional pg client for transaction participation
   */
  static async updateMemberSubscription(memberId, amount, dbClient) {
    // Use the provided client (transaction) or fall back to pool query
    const exec = dbClient
      ? (text, params) => dbClient.query(text, params)
      : (text, params) => query(text, params);

    const policyMember = (await exec('SELECT subscription_started_on FROM members WHERE id=$1', [memberId])).rows[0];
    if (policyMember?.subscription_started_on) {
      await syncSubscriptionSinceAddition(exec, memberId);
      await exec('UPDATE subscriptions SET last_payment_date=CURRENT_DATE,last_payment_amount=$2 WHERE member_id=$1', [memberId, Number(amount) || null]);
      return;
    }
    try {
      const { rows: memberRows } = await exec(
        'SELECT current_balance FROM members WHERE id = $1',
        [memberId]
      );
      if (!memberRows.length) {
        throw new Error('العضو غير موجود في النظام');
      }

      const balance = clampSubscriptionBalance(memberRows[0].current_balance);
      const months = subscriptionMonthsFromBalance(balance);
      const remaining = remainingSubscriptionBalance(balance);
      const status = subscriptionStatusFromBalance(balance);
      const paymentStatus = status === 'active' ? 'paid' : 'pending';
      const nextPaymentDue = status === 'active' ? null : new Date().toISOString().split('T')[0];

      // Reuse the member's latest subscription row regardless of its current
      // status. An overdue row is still the same closed 2021-2025 account and
      // must be updated rather than duplicated.
      const { rows: subRows } = await exec(
        `SELECT * FROM subscriptions
         WHERE member_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [memberId]
      );

      const existingSubscription = subRows[0];

      if (existingSubscription) {
        await exec(
          `UPDATE subscriptions
           SET amount = $1, total_amount = $1, paid_amount = $2,
               remaining_amount = $3, current_balance = $2,
               months_paid_ahead = $4, status = $5, payment_status = $6,
               start_date = '2021-01-01', end_date = '2025-12-31',
               next_payment_due = $7, last_payment_date = CURRENT_DATE,
               last_payment_amount = $8, updated_at = NOW()
           WHERE id = $9`,
          [
            SUBSCRIPTION_POLICY.MAX_BALANCE,
            balance,
            remaining,
            months,
            status,
            paymentStatus,
            nextPaymentDue,
            Number(amount) || null,
            existingSubscription.id
          ]
        );
      } else {
        await exec(
          `INSERT INTO subscriptions (
             member_id, amount, total_amount, paid_amount, remaining_amount,
             status, payment_status, start_date, end_date, current_balance,
             months_paid_ahead, next_payment_due, last_payment_date, last_payment_amount
           ) VALUES (
             $1, $2, $2, $3, $4, $5, $6, '2021-01-01', '2025-12-31',
             $3, $7, $8, CURRENT_DATE, $9
           )`,
          [
            memberId,
            SUBSCRIPTION_POLICY.MAX_BALANCE,
            balance,
            remaining,
            status,
            paymentStatus,
            months,
            nextPaymentDue,
            Number(amount) || null
          ]
        );
      }
    } catch (error) {
      log.error('Error updating member subscription:', { error: error.message });
      // Don't throw error as payment is already processed
    }
  }

  /**
   * Get payment by ID with member details
   * @param {string} paymentId - Payment ID
   * @returns {Object} Payment data or error
   */
  static async getPaymentById(paymentId) {
    try {
      const { rows } = await query(
        `SELECT p.*,
                json_build_object(
                  'id', m.id,
                  'full_name', m.full_name,
                  'phone', m.phone,
                  'email', m.email,
                  'membership_number', m.membership_number
                ) AS payer
         FROM payments p
         LEFT JOIN members m ON m.id = p.payer_id
         WHERE p.id = $1`,
        [paymentId]
      );

      if (!rows.length) {
        throw new Error('المدفوع غير موجود');
      }

      return {
        success: true,
        data: rows[0]
      };
    } catch (error) {
      return {
        success: false,
        error: error.message || 'فشل في جلب بيانات المدفوع'
      };
    }
  }

  /**
   * Bulk update payments
   * @param {Array} updates - Array of payment updates
   * @returns {Object} Bulk update result
   */
  static async bulkUpdatePayments(updates) {
    try {
      const results = [];
      const errors = [];

      for (const update of updates) {
        const result = await this.updatePaymentStatus(update.id, update.status);
        if (result.success) {
          results.push(result.data);
        } else {
          errors.push({ id: update.id, error: result.error });
        }
      }

      return {
        success: errors.length === 0,
        data: {
          updated: results,
          failed: errors,
          summary: {
            total: updates.length,
            successful: results.length,
            failed: errors.length
          }
        },
        message: `تم تحديث ${results.length} من ${updates.length} مدفوع`
      };

    } catch (error) {
      return {
        success: false,
        error: error.message || 'فشل في التحديث المجمع للمدفوعات'
      };
    }
  }
}
