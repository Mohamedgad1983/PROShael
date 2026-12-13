import { getClient, query } from '../services/database.js';
import { PaymentProcessingService } from '../services/paymentProcessingService.js';
import { FinancialAnalyticsService } from '../services/financialAnalyticsService.js';
import { ReceiptService } from '../services/receiptService.js';
import { HijriDateManager, convertToHijriString as _convertToHijriString, convertToHijriYear as _convertToHijriYear, convertToHijriMonth as _convertToHijriMonth, convertToHijriDay as _convertToHijriDay, convertToHijriMonthName as _convertToHijriMonthName } from '../utils/hijriDateUtils.js';
import jwt from 'jsonwebtoken';
import { log } from '../utils/logger.js';
import { validatePayment } from '../validators/payment-validator.js';
import { config } from '../config/env.js';
import { settleFinancingPayment } from '../services/financingRepaymentService.js';
import {
  SUBSCRIPTION_POLICY,
  clampSubscriptionBalance,
  remainingSubscriptionBalance
} from '../constants/subscriptionPolicy.js';
import {
  uploadToSupabase as uploadDocumentFile,
  getSignedUrl as getDocumentUrl,
  deleteFromSupabase as deleteDocumentFile
} from '../config/documentStorage.js';
import {
  appendPaymentReceivedDateFilters,
  normalizePaymentReceivedDateRange,
  paymentReceivedDateSelect
} from '../utils/paymentDateFilter.js';
import {
  isElectronicPaymentMethod,
  normalizePaymentMethod,
} from '../constants/paymentMethodPolicy.js';
import { alertStaff, FINANCE_REVIEWER_ROLES } from '../services/staffAlertService.js';

const PAYMENT_CATEGORY_LABELS_AR = Object.freeze({
  subscription: 'اشتراك',
  initiative: 'مبادرة',
  diya: 'دية',
});

// WhatsApp alert to finance reviewers once a bank-transfer payment has its
// receipt, which is when it appears in the admin pending list. Fire-and-forget.
function alertFinanceReviewersOfReceipt(payment, payerName, uploaderId = null) {
  const category = PAYMENT_CATEGORY_LABELS_AR[payment?.category] || payment?.category || 'دفعة';
  const amount = Number(payment?.amount);
  alertStaff({
    roles: FINANCE_REVIEWER_ROLES,
    title: 'وصل تحويل بانتظار المراجعة',
    body: [
      `النوع: ${category}`,
      Number.isFinite(amount) ? `المبلغ: ${amount} ريال` : null,
      payerName ? `العضو: ${payerName}` : null,
      payment?.reference_number ? `المرجع: ${payment.reference_number}` : null,
    ].filter(Boolean).join(' - '),
    eventType: 'payment_receipt_review',
    relatedId: payment?.id || null,
    relatedType: 'payment',
    idempotencyKey: `payment_receipt:${payment?.id}`,
    // Self-review rule: never alert staff about their own payment.
    excludeMemberIds: [payment?.payer_id, payment?.beneficiary_id, uploaderId].filter(Boolean),
  });
}

export const getAllPayments = async (req, res) => {
  try {
    const {
      status,
      member_id,
      category,
      hijri_month,
      hijri_year,
      is_on_behalf,
      start_date,
      end_date,
      date_from,
      date_to,
      sort_by = 'hijri',
      limit = 50,
      offset = 0
    } = req.query;

    // Build dynamic query with JOINs replacing Supabase relation syntax
    const conditions = [];
    const params = [];
    let paramIndex = 1;

    const { startDate, endDate } = normalizePaymentReceivedDateRange({
      start_date,
      end_date,
      date_from,
      date_to
    });

    if (hijri_month) {
      conditions.push(`p.hijri_month = $${paramIndex++}`);
      params.push(parseInt(hijri_month));
    }
    if (hijri_year) {
      conditions.push(`p.hijri_year = $${paramIndex++}`);
      params.push(parseInt(hijri_year));
    }
    if (status) {
      conditions.push(`p.status = $${paramIndex++}`);
      params.push(status);
    }
    if (member_id) {
      conditions.push(`p.payer_id = $${paramIndex++}`);
      params.push(member_id);
    }
    if (category) {
      conditions.push(`p.category = $${paramIndex++}`);
      params.push(category);
    }
    if (is_on_behalf === 'true') {
      conditions.push(`p.is_on_behalf = true`);
    } else if (is_on_behalf === 'false') {
      conditions.push(`(p.is_on_behalf IS NULL OR p.is_on_behalf = false)`);
    }

    paramIndex = appendPaymentReceivedDateFilters({
      conditions,
      params,
      paramIndex,
      startDate,
      endDate
    });

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Determine sort order
    let orderClause;
    if (sort_by === 'hijri') {
      orderClause = 'ORDER BY p.hijri_year DESC, p.hijri_month DESC, p.hijri_day DESC';
    } else {
      orderClause = 'ORDER BY p.created_at DESC';
    }

    const { rows: payments } = await query(
      `SELECT p.*,
        ${paymentReceivedDateSelect()} AS received_date,
        json_build_object('full_name', pm.full_name, 'phone', pm.phone) AS payer,
        json_build_object('full_name', bm.full_name, 'phone', bm.phone) AS beneficiary
      FROM payments p
      LEFT JOIN members pm ON p.payer_id = pm.id
      LEFT JOIN members bm ON p.beneficiary_id = bm.id
      ${whereClause}
      ${orderClause}
      LIMIT $${paramIndex++} OFFSET $${paramIndex}`,
      [...params, parseInt(limit), parseInt(offset)]
    );

    // Add formatted dates for frontend
    const paymentsWithFormattedDates = (payments || []).map(payment => ({
      ...payment,
      hijri_formatted: HijriDateManager.formatHijriDisplay(payment.hijri_date_string),
      gregorian_formatted: HijriDateManager.formatGregorianSecondary(payment.created_at)
    }));

    res.json({
      success: true,
      data: paymentsWithFormattedDates,
      pagination: {
        limit: parseInt(limit),
        offset: parseInt(offset),
        total: payments?.length || 0
      }
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || 'فشل في جلب المدفوعات'
    });
  }
};

export const createPayment = async (req, res) => {
  try {
    // Extract user ID from JWT token
    let userId = null;
    if (req.headers.authorization) {
      try {
        const token = req.headers.authorization.replace('Bearer ', '');
        const decoded = jwt.verify(token, config.jwt.secret);
        userId = decoded.id;
      } catch (err) {
        log.warn('Could not extract user ID from token for rate limiting');
      }
    }

    // Validate payment data
    const validation = validatePayment({
      amount: req.body.amount,
      currency: req.body.currency || 'SAR',
      method: req.body.payment_method || req.body.method,
      description: req.body.description
    }, userId);

    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        errors: validation.errors,
        error: validation.errors[0].errorAr || validation.errors[0].error
      });
    }

    const currentDate = new Date();
    const hijriData = HijriDateManager.convertToHijri(currentDate);

    // Auto-generate Hijri dates for new payments
    const paymentDataWithHijri = {
      ...req.body,
      hijri_date_string: hijriData.hijri_date_string,
      hijri_year: hijriData.hijri_year,
      hijri_month: hijriData.hijri_month,
      hijri_day: hijriData.hijri_day,
      hijri_month_name: hijriData.hijri_month_name
    };

    const result = await PaymentProcessingService.createPayment(paymentDataWithHijri);

    if (result.success) {
      res.status(201).json(result);
    } else {
      res.status(400).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في إنشاء المدفوع'
    });
  }
};

export const updatePaymentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, reason } = req.body;

    // Capture who the admin is so we can write processed_by + audit trail.
    const actorId = req.user?.id || req.user?.user_id || null;
    const actorRole = req.user?.role || null;

    const result = await PaymentProcessingService.updatePaymentStatus(
      id,
      status,
      { actorId, actorRole, reason }
    );

    if (result.success) {
      res.json(result);
    } else {
      res.status(400).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في تحديث حالة المدفوع'
    });
  }
};

export const getPaymentStats = async (req, res) => {
  try {
    const { period: _period = 'month' } = req.query;
    const result = await FinancialAnalyticsService.getPaymentStatistics();

    if (result.success) {
      res.json(result);
    } else {
      res.status(500).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب إحصائيات المدفوعات'
    });
  }
};

// ============================================================================
// Approval queue — pending payments awaiting admin action
// ============================================================================

/**
 * GET /api/payments/pending
 * Returns all payments waiting on admin approval, joined with payer info.
 * Intended for the admin "موافقات الدفعات" screen.
 * Status values considered pending: 'pending', 'pending_verification'.
 */
export const getPendingPayments = async (req, res) => {
  try {
    const {
      category,
      start_date,
      end_date,
      date_from,
      date_to,
      limit = 100,
      offset = 0
    } = req.query;

    const filters = [
      `p.status IN ('pending', 'pending_verification')`,
      'p.financing_plan_id IS NULL',
      `NULLIF(BTRIM(COALESCE(p.gateway_provider, '')), '') IS NULL`,
      `NULLIF(BTRIM(COALESCE(p.gateway_payment_id::text, '')), '') IS NULL`,
      `LOWER(BTRIM(COALESCE(p.payment_method, ''))) NOT IN ('app_payment', 'apple_pay', 'card', 'credit_card', 'knet', 'moyasar', 'online')`,
      `(LOWER(BTRIM(COALESCE(p.payment_method, ''))) NOT IN ('bank_transfer', 'transfer') OR p.receipt_document_id IS NOT NULL)`
    ];
    const params = [];
    let paramIndex = 1;

    const { startDate, endDate } = normalizePaymentReceivedDateRange({
      start_date,
      end_date,
      date_from,
      date_to
    });

    if (category) {
      params.push(category);
      filters.push(`p.category = $${paramIndex++}`);
    }

    paramIndex = appendPaymentReceivedDateFilters({
      conditions: filters,
      params,
      paramIndex,
      startDate,
      endDate
    });

    params.push(Number(limit) || 100);
    params.push(Number(offset) || 0);

    const { rows } = await query(
      `SELECT
         p.id,
         p.payer_id,
         p.beneficiary_id,
         p.amount,
         p.category,
         p.status,
         p.payment_method,
         p.reference_number,
         p.notes,
         p.created_at,
         ${paymentReceivedDateSelect()} AS received_date,
         p.updated_at,
         p.receipt_document_id,
         -- Receipt metadata comes from the joined documents_metadata row
         -- (payments table never had receipt_uploaded/filename/mimetype
         -- columns — they were referenced by old code that silently failed).
         doc.file_path       AS receipt_file_path,
         doc.original_name   AS receipt_original_name,
         doc.file_size       AS receipt_file_size,
         doc.file_type       AS receipt_mimetype,
         (p.receipt_document_id IS NOT NULL) AS receipt_uploaded,
         payer.full_name     AS payer_name,
         payer.phone         AS payer_phone,
         payer.membership_number AS payer_membership_number,
         ben.full_name       AS beneficiary_name
       FROM payments p
       LEFT JOIN members payer ON p.payer_id = payer.id
       LEFT JOIN members ben   ON p.beneficiary_id = ben.id
       LEFT JOIN documents_metadata doc
              ON p.receipt_document_id = doc.id
             AND doc.status = 'active'
      WHERE ${filters.join(' AND ')}
      ORDER BY p.created_at ASC
      LIMIT $${paramIndex++} OFFSET $${paramIndex}`,
      params
    );

    // The member-document static path is intentionally blocked. Return only
    // a short-lived signed URL and never expose the raw storage path.
    const protocol = req.protocol;
    const host = req.get('host') || 'api.alshailfund.com';
    const apiOrigin = `${protocol}://${host}`;
    const withReceiptUrl = rows.map((row) => {
      const { receipt_file_path: receiptFilePath, ...safeRow } = row;
      const signedPath = receiptFilePath ? getDocumentUrl(receiptFilePath) : null;
      return {
        ...safeRow,
        receipt_url: signedPath
          ? (signedPath.startsWith('http') ? signedPath : `${apiOrigin}${signedPath}`)
          : null
      };
    });

    res.json({
      success: true,
      data: withReceiptUrl,
      count: withReceiptUrl.length
    });
  } catch (error) {
    log.error('Error fetching pending payments', { error: error.message });
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode === 400 ? error.message : 'فشل في جلب الدفعات المعلقة',
      error_code: 'PENDING_FETCH_ERROR'
    });
  }
};

/**
 * GET /api/payments/pending/stats
 * Summary counters for the admin dashboard card.
 */
export const getPendingPaymentsStats = async (req, res) => {
  try {
    const {
      category,
      start_date,
      end_date,
      date_from,
      date_to
    } = req.query;
    const filters = [
      `p.status IN ('pending', 'pending_verification')`,
      'p.financing_plan_id IS NULL',
      `NULLIF(BTRIM(COALESCE(p.gateway_provider, '')), '') IS NULL`,
      `NULLIF(BTRIM(COALESCE(p.gateway_payment_id::text, '')), '') IS NULL`,
      `LOWER(BTRIM(COALESCE(p.payment_method, ''))) NOT IN ('app_payment', 'apple_pay', 'card', 'credit_card', 'knet', 'moyasar', 'online')`,
      `(LOWER(BTRIM(COALESCE(p.payment_method, ''))) NOT IN ('bank_transfer', 'transfer') OR p.receipt_document_id IS NOT NULL)`
    ];
    const params = [];
    let paramIndex = 1;
    const { startDate, endDate } = normalizePaymentReceivedDateRange({
      start_date,
      end_date,
      date_from,
      date_to
    });

    if (category) {
      filters.push(`p.category = $${paramIndex++}`);
      params.push(category);
    }

    appendPaymentReceivedDateFilters({
      conditions: filters,
      params,
      paramIndex,
      startDate,
      endDate
    });

    const { rows } = await query(
      `SELECT
         COUNT(*)::int                                              AS total_pending,
         COALESCE(SUM(p.amount), 0)                                 AS total_amount,
         COUNT(DISTINCT p.payer_id)::int                            AS unique_payers,
         COUNT(*) FILTER (WHERE p.category = 'subscription')::int   AS subscription_count,
         COUNT(*) FILTER (WHERE p.category = 'initiative')::int     AS initiative_count,
         COUNT(*) FILTER (WHERE p.category = 'diya')::int           AS diya_count,
         COUNT(*) FILTER (WHERE p.status = 'pending')::int          AS awaiting_action,
         COUNT(*) FILTER (WHERE p.status = 'pending_verification')::int AS awaiting_verification
       FROM payments p
      WHERE ${filters.join(' AND ')}`,
      params
    );

    res.json({
      success: true,
      data: rows[0] || {}
    });
  } catch (error) {
    log.error('Error fetching pending payment stats', { error: error.message });
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode === 400 ? error.message : 'فشل في جلب إحصائيات الدفعات المعلقة',
      error_code: 'PENDING_STATS_ERROR'
    });
  }
};

// Enhanced Payment Controller Functions

/**
 * Get comprehensive payment statistics
 */
export const getPaymentStatistics = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const dateRange = {};

    if (startDate) {dateRange.startDate = startDate;}
    if (endDate) {dateRange.endDate = endDate;}

    const result = await FinancialAnalyticsService.getPaymentStatistics(dateRange);

    if (result.success) {
      res.json(result);
    } else {
      res.status(500).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب الإحصائيات المفصلة'
    });
  }
};

/**
 * Get payments for a specific member
 */
export const getMemberPayments = async (req, res) => {
  try {
    const { memberId } = req.params;
    const { status, category, limit = 50, offset = 0 } = req.query;

    // Build dynamic query
    const conditions = ['p.payer_id = $1'];
    const params = [memberId];
    let paramIndex = 2;

    if (status) {
      conditions.push(`p.status = $${paramIndex++}`);
      params.push(status);
    }
    if (category) {
      conditions.push(`p.category = $${paramIndex++}`);
      params.push(category);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const { rows: payments } = await query(
      `SELECT p.*,
        json_build_object('id', m.id, 'full_name', m.full_name, 'phone', m.phone, 'email', m.email, 'membership_number', m.membership_number) AS payer
      FROM payments p
      LEFT JOIN members m ON p.payer_id = m.id
      ${whereClause}
      ORDER BY p.created_at DESC
      LIMIT $${paramIndex++} OFFSET $${paramIndex}`,
      [...params, parseInt(limit), parseInt(offset)]
    );

    // Get member's payment summary
    const { rows: summaryData } = await query(
      'SELECT amount, status, category FROM payments WHERE payer_id = $1',
      [memberId]
    );

    const summary = {
      totalPayments: summaryData?.length || 0,
      totalAmount: summaryData?.reduce((sum, p) => sum + Number(p.amount), 0) || 0,
      paidAmount: summaryData?.filter(p => p.status === 'paid').reduce((sum, p) => sum + Number(p.amount), 0) || 0,
      pendingAmount: summaryData?.filter(p => p.status === 'pending').reduce((sum, p) => sum + Number(p.amount), 0) || 0
    };

    res.json({
      success: true,
      data: payments || [],
      summary,
      pagination: {
        limit: parseInt(limit),
        offset: parseInt(offset),
        total: payments?.length || 0
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب مدفوعات العضو'
    });
  }
};

/**
 * Bulk update payments
 */
export const bulkUpdatePayments = async (req, res) => {
  try {
    const { updates } = req.body;

    if (!Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'قائمة التحديثات مطلوبة'
      });
    }

    const result = await PaymentProcessingService.bulkUpdatePayments(updates);

    if (result.success) {
      res.json(result);
    } else {
      res.status(400).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في التحديث المجمع'
    });
  }
};

/**
 * Generate financial report
 */
export const generateFinancialReport = async (req, res) => {
  try {
    const { period = 'month', includeCharts = true, includeMemberStats = true, includeOverdue = true } = req.query;

    const options = {
      period,
      includeCharts: includeCharts === 'true',
      includeMemberStats: includeMemberStats === 'true',
      includeOverdue: includeOverdue === 'true'
    };

    const result = await FinancialAnalyticsService.generateFinancialReport(options);

    if (result.success) {
      res.json(result);
    } else {
      res.status(500).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في إنشاء التقرير المالي'
    });
  }
};

/**
 * Generate payment receipt
 */
export const generateReceipt = async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { format = 'pdf' } = req.query;

    const result = await ReceiptService.generateReceipt(paymentId, { format });

    if (result.success) {
      if (format === 'pdf') {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename=receipt-${paymentId}.pdf`);
        res.send(result.data);
      } else {
        res.json(result);
      }
    } else {
      res.status(400).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في إنشاء الإيصال'
    });
  }
};

/**
 * Process payment (update to paid status with method)
 */
export const processPayment = async (req, res) => {
  try {
    const { id } = req.params;
    const { method, amount } = req.body;

    // Extract user ID for rate limiting
    let userId = null;
    if (req.headers.authorization) {
      try {
        const token = req.headers.authorization.replace('Bearer ', '');
        const decoded = jwt.verify(token, config.jwt.secret);
        userId = decoded.id;
      } catch (err) {
        log.warn('Could not extract user ID from token for rate limiting');
      }
    }

    // Validate payment if amount is provided
    if (amount !== undefined) {
      const validation = validatePayment({
        amount: amount,
        currency: 'SAR',
        method: method,
        description: req.body.description
      }, userId);

      if (!validation.valid) {
        return res.status(400).json({
          success: false,
          errors: validation.errors,
          error: validation.errors[0].errorAr || validation.errors[0].error
        });
      }
    }

    const result = await PaymentProcessingService.processPayment(id, method);

    if (result.success) {
      res.json(result);
    } else {
      res.status(400).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في معالجة المدفوع'
    });
  }
};

/**
 * Get overdue payments
 */
export const getOverduePayments = async (req, res) => {
  try {
    const result = await FinancialAnalyticsService.getOverduePayments();

    if (result.success) {
      res.json(result);
    } else {
      res.status(500).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب المدفوعات المتأخرة'
    });
  }
};

/**
 * Get payment by ID with full details
 */
export const getPaymentById = async (req, res) => {
  try {
    const { id } = req.params;

    const result = await PaymentProcessingService.getPaymentById(id);

    if (result.success) {
      res.json(result);
    } else {
      res.status(404).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب بيانات المدفوع'
    });
  }
};

/**
 * Get revenue statistics
 */
export const getRevenueStats = async (req, res) => {
  try {
    const { period = 'month' } = req.query;

    const result = await FinancialAnalyticsService.calculateTotalRevenue(period);

    if (result.success) {
      res.json(result);
    } else {
      res.status(500).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب إحصائيات الإيرادات'
    });
  }
};

/**
 * Get payments by category
 */
export const getPaymentsByCategory = async (req, res) => {
  try {
    const result = await FinancialAnalyticsService.getPaymentsByCategory();

    if (result.success) {
      res.json(result);
    } else {
      res.status(500).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب تصنيف المدفوعات'
    });
  }
};

/**
 * Get member contributions
 */
export const getMemberContributions = async (req, res) => {
  try {
    const result = await FinancialAnalyticsService.getMemberContributions();

    if (result.success) {
      res.json(result);
    } else {
      res.status(500).json(result);
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب مساهمات الأعضاء'
    });
  }
};

/**
 * Get Hijri calendar data
 * @route GET /api/hijri-calendar
 */
/* eslint-disable require-await */
export const getHijriCalendarData = async (req, res) => {
  try {
    const months = HijriDateManager.getHijriMonths();
    const currentHijri = HijriDateManager.getCurrentHijriDate();
    const years = HijriDateManager.getHijriYearRange(3);

    res.json({
      success: true,
      data: {
        months: months,
        current_date: currentHijri,
        formatted_date: currentHijri.hijri_date_string,
        years: years
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب بيانات التقويم الهجري'
    });
  }
};

/**
 * Get payments grouped by Hijri month
 * @route GET /api/payments/grouped-hijri
 */
export const getPaymentsGroupedByHijri = async (req, res) => {
  try {
    const { hijri_year, status } = req.query;

    const conditions = [];
    const params = [];
    let paramIndex = 1;

    if (hijri_year) {
      conditions.push(`p.hijri_year = $${paramIndex++}`);
      params.push(parseInt(hijri_year));
    }
    if (status) {
      conditions.push(`p.status = $${paramIndex++}`);
      params.push(status);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const { rows: payments } = await query(
      `SELECT p.*,
        json_build_object('full_name', pm.full_name, 'phone', pm.phone) AS payer,
        json_build_object('full_name', bm.full_name, 'phone', bm.phone) AS beneficiary
      FROM payments p
      LEFT JOIN members pm ON p.payer_id = pm.id
      LEFT JOIN members bm ON p.beneficiary_id = bm.id
      ${whereClause}
      ORDER BY p.hijri_year DESC, p.hijri_month DESC, p.hijri_day DESC`,
      params
    );

    // Group payments by Hijri month
    const grouped = HijriDateManager.groupByHijriMonth(payments || []);

    res.json({
      success: true,
      data: grouped,
      total_payments: payments?.length || 0
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب المدفوعات المجمعة'
    });
  }
};

/**
 * Get Hijri-based financial statistics
 * @route GET /api/payments/hijri-stats
 */
export const getHijriFinancialStats = async (req, res) => {
  try {
    const { hijri_month, hijri_year } = req.query;
    const currentHijri = HijriDateManager.getCurrentHijriDate();

    // Filter by Hijri date if provided, otherwise use current
    const filterMonth = hijri_month || currentHijri.hijri_month;
    const filterYear = hijri_year || currentHijri.hijri_year;

    const { rows: payments } = await query(
      'SELECT amount, status, hijri_month, hijri_year, hijri_month_name FROM payments WHERE hijri_month = $1 AND hijri_year = $2',
      [parseInt(filterMonth), parseInt(filterYear)]
    );

    // Calculate statistics
    const stats = {
      hijri_month: filterMonth,
      hijri_year: filterYear,
      hijri_month_name: HijriDateManager.getMonthProperties(filterMonth).name_ar,
      total_amount: payments?.reduce((sum, p) => sum + Number(p.amount), 0) || 0,
      paid_amount: payments?.filter(p => p.status === 'paid').reduce((sum, p) => sum + Number(p.amount), 0) || 0,
      pending_amount: payments?.filter(p => p.status === 'pending').reduce((sum, p) => sum + Number(p.amount), 0) || 0,
      total_payments: payments?.length || 0,
      paid_count: payments?.filter(p => p.status === 'paid').length || 0,
      pending_count: payments?.filter(p => p.status === 'pending').length || 0
    };

    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || 'فشل في جلب الإحصائيات الهجرية'
    });
  }
};

function generateReferenceNumber() {
  const prefix = 'SH';
  const timestamp = Date.now().toString().slice(-8);
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}-${timestamp}-${random}`;
}

function requireMobileBankTransfer(body = {}) {
  const suppliedMethod = body.payment_method || body.method || 'bank_transfer';
  const normalized = String(suppliedMethod).trim().toLowerCase();
  if (normalized !== 'bank_transfer') {
    const error = new Error(
      'هذا المسار مخصص للتحويل البنكي فقط. استخدم Apple Pay من شاشة الدفع الإلكتروني.'
    );
    error.statusCode = 400;
    error.code = 'UNVERIFIED_MOBILE_PAYMENT_METHOD';
    throw error;
  }
  return 'bank_transfer';
}

function resolveMobileBeneficiaryId(body, fallbackMemberId) {
  return body?.memberId || body?.member_id || body?.beneficiary_id || fallbackMemberId;
}

async function createMobileSubscriptionPayment({
  payerId,
  beneficiaryId,
  amount,
  paymentMethod,
  subscriptionPeriod,
  notes,
  status = 'pending'
}) {
  if (paymentMethod !== 'bank_transfer' || status !== 'pending') {
    const error = new Error('لا يمكن إنشاء دفعة إلكترونية من مسار التحويل البنكي');
    error.statusCode = 400;
    error.code = 'UNVERIFIED_MOBILE_PAYMENT_METHOD';
    throw error;
  }

  const currentDate = new Date();
  const hijriData = HijriDateManager.convertToHijri(currentDate);
  const numericAmount = Number(amount);

  if (
    !Number.isFinite(numericAmount) ||
    numericAmount < SUBSCRIPTION_POLICY.MONTHLY_FEE ||
    numericAmount % SUBSCRIPTION_POLICY.MONTHLY_FEE !== 0
  ) {
    throw new Error('مبلغ الاشتراك يجب أن يكون من مضاعفات 50 ريال');
  }

  const { rows: balanceRows } = await query(
    `SELECT m.current_balance,
            COALESCE((
              SELECT SUM(p.amount)
              FROM payments p
              WHERE COALESCE(p.beneficiary_id, p.payer_id) = m.id
                AND p.category = 'subscription'
                AND p.status IN ('pending', 'pending_verification')
            ), 0) AS pending_subscription_amount
     FROM members m
     WHERE m.id = $1`,
    [beneficiaryId]
  );
  if (!balanceRows.length) {
    throw new Error('العضو المستفيد غير موجود');
  }
  const currentBalance = clampSubscriptionBalance(balanceRows[0].current_balance);
  const pendingAmount = Number(balanceRows[0].pending_subscription_amount) || 0;
  const available = Math.max(0, remainingSubscriptionBalance(currentBalance) - pendingAmount);
  if (numericAmount > available) {
    const capError = new Error(`مبلغ الاشتراك يتجاوز الرصيد المتبقي المتاح (${available} ريال)`);
    capError.statusCode = 409;
    throw capError;
  }

  // Look up the beneficiary's subscription row — payments.subscription_id is
  // an FK to subscriptions.id, so we must use a real one or leave it NULL.
  let subscriptionId = null;
  try {
    const { rows: subRows } = await query(
      'SELECT id FROM subscriptions WHERE member_id = $1 ORDER BY created_at DESC LIMIT 1',
      [beneficiaryId]
    );
    if (subRows.length) {
      subscriptionId = subRows[0].id;
    }
  } catch (lookupErr) {
    log.warn('createMobileSubscriptionPayment: subscription lookup failed — proceeding with NULL subscription_id', {
      beneficiaryId,
      error: lookupErr.message
    });
  }

  const cols = [
    'payer_id', 'beneficiary_id', 'amount', 'payment_date',
    'payment_method', 'category', 'status', 'reference_number', 'notes',
    'hijri_date_string', 'hijri_year', 'hijri_month', 'hijri_day',
    'hijri_month_name', 'created_at'
  ];
  const vals = [
    payerId,
    beneficiaryId,
    numericAmount,
    currentDate.toISOString().split('T')[0],
    paymentMethod,
    'subscription',
    status,
    generateReferenceNumber(),
    `Subscription Payment (${subscriptionPeriod || 'monthly'}). ${notes || ''}`.trim(),
    hijriData.hijri_date_string,
    hijriData.hijri_year,
    hijriData.hijri_month,
    hijriData.hijri_day,
    hijriData.hijri_month_name,
    currentDate.toISOString()
  ];

  if (subscriptionId) {
    cols.push('subscription_id');
    vals.push(subscriptionId);
  }

  const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
  const { rows: paymentRows } = await query(
    `INSERT INTO payments (${cols.join(', ')}) VALUES (${placeholders}) RETURNING *`,
    vals
  );

  return paymentRows[0];
}

export function getMoyasarGatewayConfig() {
  const publicKey = config.paymentGateway.publicKey || process.env.MOYASAR_PUBLISHABLE_KEY || '';
  const secretKey = config.paymentGateway.secretKey || process.env.MOYASAR_SECRET_KEY || '';
  const apiBaseUrl = (
    config.paymentGateway.apiBaseUrl ||
    process.env.MOYASAR_API_BASE_URL ||
    'https://api.moyasar.com'
  ).replace(/\/+$/, '');
  const currency = (config.paymentGateway.currency || process.env.PAYMENT_GATEWAY_CURRENCY || 'SAR').toUpperCase();

  return {
    provider: 'moyasar',
    enabled: Boolean(
      config.featureFlags.paymentGatewayEnabled ||
      config.featureFlags.iosPaymentGatewayEnabled ||
      publicKey
    ),
    publicKey,
    secretKey,
    apiBaseUrl,
    currency
  };
}

// Mobile Payment Controller Functions

export const payForInitiative = async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const decoded = jwt.verify(token, config.jwt.secret);
    const memberId = decoded.id;
    const paymentMethod = requireMobileBankTransfer(req.body);

    const { initiative_id, amount, notes } = req.body;

    if (!initiative_id || !amount) {
      return res.status(400).json({
        success: false,
        error: 'معرف المبادرة والمبلغ مطلوبان'
      });
    }

    const currentDate = new Date();
    const hijriData = HijriDateManager.convertToHijri(currentDate);

    // Check if there is an existing active subscription we can reference
    const { rows: existingSubscriptions } = await query(
      'SELECT id FROM subscriptions WHERE member_id = $1 AND status = $2 LIMIT 1',
      [memberId, 'active']
    );

    const subscriptionId = existingSubscriptions?.[0]?.id || null;

    // Build column list and values dynamically based on subscriptionId
    const columns = [
      'payer_id', 'beneficiary_id', 'amount', 'payment_date', 'payment_method',
      'category', 'status', 'reference_number', 'notes',
      'hijri_date_string', 'hijri_year', 'hijri_month', 'hijri_day', 'hijri_month_name',
      'created_at'
    ];
    const values = [
      memberId, memberId, parseFloat(amount),
      currentDate.toISOString().split('T')[0], paymentMethod,
      'initiative', 'pending', generateReferenceNumber(),
      `Initiative Payment: ${initiative_id}. ${notes || ''}`.trim(),
      hijriData.hijri_date_string, hijriData.hijri_year, hijriData.hijri_month,
      hijriData.hijri_day, hijriData.hijri_month_name,
      currentDate.toISOString()
    ];

    if (subscriptionId) {
      columns.push('subscription_id');
      values.push(subscriptionId);
    }

    const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

    const { rows: paymentRows } = await query(
      `INSERT INTO payments (${columns.join(', ')}) VALUES (${placeholders}) RETURNING *`,
      values
    );

    const payment = paymentRows[0];

    res.status(201).json({
      success: true,
      data: payment,
      message: 'تم إنشاء دفعة المبادرة بنجاح'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || 'فشل في إنشاء دفعة المبادرة',
      ...(error.code ? { code: error.code } : {})
    });
  }
};

export const payForDiya = async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const decoded = jwt.verify(token, config.jwt.secret);
    const memberId = decoded.id;
    const paymentMethod = requireMobileBankTransfer(req.body);

    const { diya_id, amount, notes } = req.body;

    if (!diya_id || !amount) {
      return res.status(400).json({
        success: false,
        error: 'معرف الدية والمبلغ مطلوبان'
      });
    }

    const currentDate = new Date();
    const hijriData = HijriDateManager.convertToHijri(currentDate);

    const { rows: paymentRows } = await query(
      `INSERT INTO payments (
        payer_id, beneficiary_id, subscription_id, amount, payment_date,
        payment_method, category, status, reference_number, notes,
        hijri_date_string, hijri_year, hijri_month, hijri_day, hijri_month_name,
        created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      RETURNING *`,
      [
        memberId,
        memberId,
        null,
        parseFloat(amount),
        currentDate.toISOString().split('T')[0],
        paymentMethod,
        'diya',
        'pending',
        generateReferenceNumber(),
        `Diya Payment: ${diya_id}. ${notes || ''}`.trim(),
        hijriData.hijri_date_string,
        hijriData.hijri_year,
        hijriData.hijri_month,
        hijriData.hijri_day,
        hijriData.hijri_month_name,
        currentDate.toISOString()
      ]
    );

    const payment = paymentRows[0];

    res.status(201).json({
      success: true,
      data: payment,
      message: 'تم إنشاء دفعة الدية بنجاح'
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || 'فشل في إنشاء دفعة الدية',
      ...(error.code ? { code: error.code } : {})
    });
  }
};

export const paySubscription = async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const decoded = jwt.verify(token, config.jwt.secret);
    const memberId = decoded.id;

    const { amount, subscription_period, notes } = req.body;
    const beneficiaryId = resolveMobileBeneficiaryId(req.body, memberId);
    const paymentMethod = requireMobileBankTransfer(req.body);

    if (!amount) {
      return res.status(400).json({
        success: false,
        error: 'المبلغ مطلوب'
      });
    }

    const payment = await createMobileSubscriptionPayment({
      payerId: memberId,
      beneficiaryId,
      amount,
      paymentMethod,
      subscriptionPeriod: subscription_period,
      notes
    });

    res.status(201).json({
      success: true,
      data: payment,
      message: 'تم إنشاء دفعة الاشتراك بنجاح'
    });
  } catch (error) {
    log.error('paySubscription failed', { error: error.message });
    res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || 'فشل في إنشاء دفعة الاشتراك',
      ...(error.code ? { code: error.code } : {})
    });
  }
};

export const createGatewaySession = async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const decoded = jwt.verify(token, config.jwt.secret);
    const memberId = decoded.id;
    const gateway = getMoyasarGatewayConfig();

    if (!gateway.enabled) {
      return res.status(503).json({
        success: false,
        error: 'الدفع الإلكتروني غير مفعل حالياً'
      });
    }

    if (!gateway.publicKey) {
      return res.status(503).json({
        success: false,
        error: 'مفتاح Moyasar العام غير مهيأ'
      });
    }

    const { amount, notes, planId } = req.body;
    const paymentAmount = Number(amount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return res.status(400).json({
        success: false,
        error: 'المبلغ مطلوب ويجب أن يكون أكبر من صفر'
      });
    }

    const beneficiaryId = resolveMobileBeneficiaryId(req.body, memberId);
    const payment = await createMobileSubscriptionPayment({
      payerId: memberId,
      beneficiaryId,
      amount: paymentAmount,
      paymentMethod: 'app_payment',
      subscriptionPeriod: planId ? `plan:${planId}` : 'monthly',
      notes,
      status: 'pending'
    });

    res.status(201).json({
      success: true,
      data: {
        payment_id: payment.id,
        checkout_url: null,
        provider: gateway.provider,
        gateway_session_id: payment.id,
        status: payment.status,
        publishable_key: gateway.publicKey,
        amount_minor: Math.round(paymentAmount * 100),
        currency: gateway.currency,
        description: payment.reference_number || 'Al-Shuail subscription payment'
      }
    });
  } catch (error) {
    log.error('createGatewaySession failed', { error: error.message });
    res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || 'تعذر بدء الدفع الإلكتروني'
    });
  }
};

export const verifyGatewayPayment = async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const decoded = jwt.verify(token, config.jwt.secret);
    const memberId = decoded.id;
    const gateway = getMoyasarGatewayConfig();
    const paymentId = req.params.paymentId;
    const gatewayPaymentId = req.body.gateway_payment_id || req.body.gatewayPaymentId;

    if (!gateway.enabled) {
      return res.status(503).json({
        success: false,
        error: 'الدفع الإلكتروني غير مفعل حالياً'
      });
    }

    if (!gateway.secretKey) {
      return res.status(503).json({
        success: false,
        error: 'مفتاح Moyasar السري غير مهيأ'
      });
    }

    if (!gatewayPaymentId) {
      return res.status(400).json({
        success: false,
        error: 'معرف عملية Moyasar مطلوب'
      });
    }

    const { rows: paymentRows } = await query(
      `SELECT * FROM payments
        WHERE id = $1
          AND payer_id = $2
          AND payment_method = 'app_payment'
        LIMIT 1`,
      [paymentId, memberId]
    );
    const payment = paymentRows[0];

    if (!payment) {
      return res.status(404).json({
        success: false,
        error: 'دفعة الدفع الإلكتروني غير موجودة أو غير مخولة'
      });
    }

    const providerResponse = await fetch(
      `${gateway.apiBaseUrl}/v1/payments/${encodeURIComponent(gatewayPaymentId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Basic ${Buffer.from(`${gateway.secretKey}:`).toString('base64')}`,
          Accept: 'application/json'
        }
      }
    );

    const providerPayment = await providerResponse.json().catch(() => ({}));
    if (!providerResponse.ok) {
      log.warn('Moyasar verification failed', {
        paymentId,
        gatewayPaymentId,
        status: providerResponse.status,
        providerPayment
      });
      return res.status(502).json({
        success: false,
        error: providerPayment.message || 'تعذر التحقق من Moyasar'
      });
    }

    const expectedAmountMinor = Math.round(Number(payment.amount) * 100);
    const providerAmountMinor = Number(providerPayment.amount);
    const providerCurrency = String(providerPayment.currency || '').toUpperCase();
    const providerStatus = String(providerPayment.status || '').toLowerCase();

    if (providerAmountMinor !== expectedAmountMinor || providerCurrency !== gateway.currency) {
      return res.status(400).json({
        success: false,
        error: 'بيانات عملية Moyasar لا تطابق الدفعة'
      });
    }

    if (providerStatus === 'paid') {
      let repaymentPlan = null;
      if (payment.financing_plan_id) {
        repaymentPlan = await settleFinancingPayment({
          paymentId,
          gatewayPaymentId,
          gatewayProvider: gateway.provider,
        });
      } else {
        const updated = await PaymentProcessingService.updatePaymentStatus(paymentId, 'paid', {
          reason: `Moyasar payment verified: ${gatewayPaymentId}`
        });
        if (!updated.success) {
          return res.status(400).json(updated);
        }
        await query(
          `UPDATE payments
           SET gateway_provider = $1, gateway_payment_id = $2, gateway_status = 'paid',
               gateway_failure_reason = NULL
           WHERE id = $3`,
          [gateway.provider, gatewayPaymentId, paymentId]
        );
      }

      return res.json({
        success: true,
        data: {
          payment_id: paymentId,
          status: 'paid',
          provider: gateway.provider,
          gateway_payment_id: gatewayPaymentId,
          failure_reason: null,
          repayment_plan: repaymentPlan
        }
      });
    }

    if (['failed', 'canceled', 'cancelled'].includes(providerStatus)) {
      await PaymentProcessingService.updatePaymentStatus(paymentId, 'failed', {
        reason: providerPayment.source?.message || providerPayment.message || 'Moyasar payment failed'
      });
      await query(
        `UPDATE payments
         SET gateway_provider = $1, gateway_payment_id = $2, gateway_status = $3,
             gateway_failure_reason = $4
         WHERE id = $5`,
        [
          gateway.provider,
          gatewayPaymentId,
          providerStatus,
          providerPayment.source?.message || providerPayment.message || 'Moyasar payment failed',
          paymentId,
        ]
      );
    }

    res.json({
      success: true,
      data: {
        payment_id: paymentId,
        status: providerStatus || 'pending',
        provider: gateway.provider,
        gateway_payment_id: gatewayPaymentId,
        failure_reason: providerPayment.source?.message || providerPayment.message || null
      }
    });
  } catch (error) {
    log.error('verifyGatewayPayment failed', { error: error.message });
    res.status(500).json({
      success: false,
      error: error.message || 'تعذر التحقق من الدفع الإلكتروني'
    });
  }
};

export const payForMember = async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const decoded = jwt.verify(token, config.jwt.secret);
    const payerId = decoded.id;
    const paymentMethod = requireMobileBankTransfer(req.body);

    const { beneficiary_id, amount, payment_category, notes } = req.body;

    if (!beneficiary_id || !amount || !payment_category) {
      return res.status(400).json({
        success: false,
        error: 'معرف المستفيد والمبلغ وفئة الدفع مطلوبان'
      });
    }

    // Verify beneficiary exists
    const { rows: beneficiaryRows } = await query(
      'SELECT id, full_name, membership_status FROM members WHERE id = $1 LIMIT 1',
      [beneficiary_id]
    );
    const beneficiary = beneficiaryRows[0];

    if (!beneficiary) {
      return res.status(404).json({
        success: false,
        error: 'المستفيد غير موجود'
      });
    }

    if (beneficiary.membership_status !== 'active') {
      return res.status(400).json({
        success: false,
        error: 'المستفيد غير نشط'
      });
    }

    if (payment_category === 'subscription') {
      const payment = await createMobileSubscriptionPayment({
        payerId,
        beneficiaryId: beneficiary_id,
        amount,
        paymentMethod,
        subscriptionPeriod: req.body.subscription_period,
        notes,
        status: 'pending'
      });

      return res.status(201).json({
        success: true,
        data: { ...payment, beneficiary_name: beneficiary.full_name },
        message: `تم إنشاء دفعة الاشتراك لصالح ${beneficiary.full_name} بنجاح`
      });
    }

    const currentDate = new Date();
    const hijriData = HijriDateManager.convertToHijri(currentDate);

    const { rows: paymentRows } = await query(
      `INSERT INTO payments (
        payer_id, beneficiary_id, subscription_id, amount, payment_date,
        payment_method, category, status, reference_number, notes,
        hijri_date_string, hijri_year, hijri_month, hijri_day, hijri_month_name,
        created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      RETURNING *`,
      [
        payerId,
        beneficiary_id,
        null,
        parseFloat(amount),
        currentDate.toISOString().split('T')[0],
        paymentMethod,
        payment_category,
        'pending',
        generateReferenceNumber(),
        `Payment on behalf of ${beneficiary.full_name}. ${notes || ''}`.trim(),
        hijriData.hijri_date_string,
        hijriData.hijri_year,
        hijriData.hijri_month,
        hijriData.hijri_day,
        hijriData.hijri_month_name,
        currentDate.toISOString()
      ]
    );

    const payment = paymentRows[0];

    res.status(201).json({
      success: true,
      data: {
        ...payment,
        beneficiary_name: beneficiary.full_name
      },
      message: `تم إنشاء الدفعة لصالح ${beneficiary.full_name} بنجاح`
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || 'فشل في إنشاء الدفعة',
      ...(error.code ? { code: error.code } : {})
    });
  }
};

export const uploadPaymentReceipt = async (req, res) => {
  let savedFilePath = null; // track for rollback on DB failure

  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const decoded = jwt.verify(token, config.jwt.secret);
    const memberId = decoded.id;

    // Resolve the uploaded file — support both upload.single('receipt')
    // (req.file) and upload.any() (req.files[0]) since mobile clients vary
    // on the multipart field name.
    const uploadedFile = req.file || (Array.isArray(req.files) && req.files[0]) || null;
    if (!uploadedFile) {
      return res.status(400).json({
        success: false,
        error: 'ملف الإيصال مطلوب'
      });
    }

    // Resolve paymentId from several possible sources:
    //   1. URL param  /mobile/upload-receipt/:paymentId
    //   2. body       { paymentId: '...' }
    //   3. fallback   the member's most recent pending* payment
    let paymentId = req.params.paymentId || req.body?.paymentId;

    if (!paymentId) {
      const { rows: latest } = await query(
        `SELECT id FROM payments
          WHERE payer_id = $1
            AND status IN ('pending', 'pending_verification')
            AND receipt_document_id IS NULL
            AND financing_plan_id IS NULL
            AND NULLIF(BTRIM(COALESCE(gateway_provider, '')), '') IS NULL
            AND NULLIF(BTRIM(COALESCE(gateway_payment_id::text, '')), '') IS NULL
            AND LOWER(BTRIM(COALESCE(payment_method, ''))) IN ('bank_transfer', 'transfer')
          ORDER BY created_at DESC
          LIMIT 1`,
        [memberId]
      );
      paymentId = latest[0]?.id;
    }

    if (!paymentId) {
      return res.status(400).json({
        success: false,
        error: 'لم يتم تحديد الدفعة. أرسل paymentId أو ارفع الوصل فور إنشاء الدفعة.'
      });
    }

    // Verify payment belongs to this member — also pull the payer's name so
    // the generated document title is human-readable in /admin/documents.
    const { rows: paymentRows } = await query(
      `SELECT p.*, m.full_name AS payer_full_name
         FROM payments p
         LEFT JOIN members m ON p.payer_id = m.id
        WHERE p.id = $1 AND p.payer_id = $2
        LIMIT 1`,
      [paymentId, memberId]
    );
    const payment = paymentRows[0];

    if (!payment) {
      return res.status(404).json({
        success: false,
        error: 'الدفعة غير موجودة أو غير مخولة'
      });
    }

    const paymentMethod = normalizePaymentMethod(payment.payment_method);
    const gatewayManaged = Boolean(
      payment.financing_plan_id
      || String(payment.gateway_provider || '').trim()
      || String(payment.gateway_payment_id || '').trim()
      || isElectronicPaymentMethod(paymentMethod)
    );
    if (
      gatewayManaged
      || paymentMethod !== 'bank_transfer'
      || !['pending', 'pending_verification'].includes(payment.status)
      || payment.receipt_document_id
    ) {
      return res.status(409).json({
        success: false,
        code: 'PAYMENT_RECEIPT_NOT_ALLOWED',
        error: 'رفع الوصل متاح فقط لتحويل بنكي معلق لم تتم مراجعته'
      });
    }

    // 1. Persist the file under the member's receipts folder so it shows up
    //    in /admin/documents → {member_id}/receipts/{timestamp}_{filename}
    const uploaded = await uploadDocumentFile(uploadedFile, payment.payer_id, 'receipts');
    savedFilePath = uploaded.path;

    // Metadata and payment linkage commit together. The row is re-locked
    // after file IO so a concurrent approval/upload cannot leave an orphaned
    // active document or downgrade an already-processed payment.
    const client = await getClient();
    let transactionOpen = false;
    let documentRow;
    let updatedPayment;
    try {
      await client.query('BEGIN');
      transactionOpen = true;
      const { rows: lockedRows } = await client.query(
        `SELECT p.*, m.full_name AS payer_full_name
           FROM payments p
           LEFT JOIN members m ON p.payer_id = m.id
          WHERE p.id = $1 AND p.payer_id = $2
          FOR UPDATE OF p`,
        [paymentId, memberId]
      );
      const locked = lockedRows[0];
      const lockedMethod = normalizePaymentMethod(locked?.payment_method);
      const lockedGatewayManaged = Boolean(
        locked?.financing_plan_id
        || String(locked?.gateway_provider || '').trim()
        || String(locked?.gateway_payment_id || '').trim()
        || isElectronicPaymentMethod(lockedMethod)
      );
      if (
        !locked
        || lockedGatewayManaged
        || lockedMethod !== 'bank_transfer'
        || !['pending', 'pending_verification'].includes(locked.status)
        || locked.receipt_document_id
      ) {
        const error = new Error('لم تعد الدفعة مؤهلة لرفع وصل تحويل بنكي');
        error.statusCode = 409;
        error.code = 'PAYMENT_RECEIPT_NOT_ALLOWED';
        throw error;
      }

      const payerName = locked.payer_full_name?.trim();
      const ref = locked.reference_number || paymentId;
      const receiptTitle = payerName ? `وصل دفعة - ${payerName}` : `وصل دفعة ${ref}`;
      const { rows: docRows } = await client.query(
        `INSERT INTO documents_metadata (
           member_id, uploaded_by, title, description, category,
           file_path, file_size, file_type, original_name, status
         ) VALUES ($1, $2, $3, $4, 'receipts', $5, $6, $7, $8, 'active')
         RETURNING id, file_path`,
        [
          locked.payer_id,
          memberId,
          receiptTitle,
          locked.notes || '',
          uploaded.path,
          uploaded.size,
          uploaded.type,
          uploadedFile.originalname
        ]
      );
      documentRow = docRows[0];

      const { rows: updatedRows } = await client.query(
        `UPDATE payments SET
           receipt_document_id = $1,
           status = 'pending_verification',
           updated_at = $2
         WHERE id = $3
           AND status IN ('pending', 'pending_verification')
           AND receipt_document_id IS NULL
           AND financing_plan_id IS NULL
           AND NULLIF(BTRIM(COALESCE(gateway_provider, '')), '') IS NULL
           AND NULLIF(BTRIM(COALESCE(gateway_payment_id::text, '')), '') IS NULL
           AND LOWER(BTRIM(COALESCE(payment_method, ''))) IN ('bank_transfer', 'transfer')
         RETURNING *`,
        [documentRow.id, new Date().toISOString(), paymentId]
      );
      updatedPayment = updatedRows[0];
      if (!updatedPayment) {
        const error = new Error('لم تعد الدفعة مؤهلة لرفع وصل تحويل بنكي');
        error.statusCode = 409;
        error.code = 'PAYMENT_RECEIPT_NOT_ALLOWED';
        throw error;
      }
      await client.query('COMMIT');
      transactionOpen = false;
    } catch (error) {
      if (transactionOpen) {
        try {await client.query('ROLLBACK');} catch (_rollbackError) { /* preserve original */ }
      }
      throw error;
    } finally {
      client.release();
    }

    updatedPayment.receipt_url = getDocumentUrl(uploaded.path);

    log.info('Payment receipt uploaded and linked to documents', {
      paymentId,
      memberId: payment.payer_id,
      documentId: documentRow.id,
      filePath: uploaded.path
    });
    alertFinanceReviewersOfReceipt(updatedPayment, payment.payer_full_name?.trim(), memberId);

    res.json({
      success: true,
      data: updatedPayment,
      message: 'تم رفع الإيصال بنجاح وهو قيد المراجعة'
    });
  } catch (error) {
    // If the file was saved to disk but a subsequent DB step failed, roll the
    // file back so we don't leave orphaned files in the upload directory.
    if (savedFilePath) {
      try {
        await deleteDocumentFile(savedFilePath);
      } catch (cleanupErr) {
        log.warn('Failed to clean up orphaned receipt file after error', {
          filePath: savedFilePath,
          error: cleanupErr.message
        });
      }
    }

    log.error('uploadPaymentReceipt failed', { error: error.message });
    res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || 'فشل في رفع الإيصال',
      ...(error.code ? { code: error.code } : {})
    });
  }
};
