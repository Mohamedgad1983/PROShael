import { subscriptionSinceAddition } from '../services/newMemberSubscriptionPolicy.js';
import { query } from '../services/database.js';
import { log } from '../utils/logger.js';
import { SUBSCRIPTION_POLICY, clampSubscriptionBalance } from '../constants/subscriptionPolicy.js';

/**
 * Simple Member Statement Search Controller
 * Search by name or phone number and return payment history
 */

// Search for member and get their statement
export const searchMemberStatement = async (req, res) => {
  try {
    const { query: searchQuery } = req.query;

    if (!searchQuery || searchQuery.length < 3) {
      return res.status(400).json({
        success: false,
        message: 'يرجى إدخال 3 أحرف على الأقل للبحث'
      });
    }

    // Detect if query is phone number or name
    const isPhone = /^[0-9]+$/.test(searchQuery);

    let members;

    if (isPhone) {
      // Search by phone number
      const { rows } = await query(
        'SELECT * FROM members WHERE phone ILIKE $1 LIMIT 10',
        [`%${searchQuery}%`]
      );
      members = rows;
    } else {
      // Search by name (Arabic)
      const { rows } = await query(
        'SELECT * FROM members WHERE full_name ILIKE $1 LIMIT 10',
        [`%${searchQuery}%`]
      );
      members = rows;
    }

    // For each member, get their payment history
    const membersWithPayments = await Promise.all(
      members.map(async (member) => {
        // Get all payments for this member
        const { rows: payments } = await query(
          `SELECT amount, payment_date FROM payments
           WHERE payer_id = $1 AND status = 'paid'
           ORDER BY payment_date ASC`,
          [member.id]
        );

        // Organize payments by year
        const paymentsByYear = {
          2021: 0,
          2022: 0,
          2023: 0,
          2024: 0,
          2025: 0
        };

        if (payments) {
          payments.forEach(payment => {
            const year = new Date(payment.payment_date).getFullYear();
            if (Object.hasOwn(paymentsByYear, year)) {
              paymentsByYear[year] += parseFloat(payment.amount);
            }
          });
        }

        // Calculate total
        const total = clampSubscriptionBalance(member.current_balance);

        return {
          id: member.id,
          member_id: member.member_id,
          name: member.full_name,
          phone: member.phone,
          payments: paymentsByYear,
          total,
          status: total >= (subscriptionSinceAddition(member.subscription_started_on)?.total_required ?? SUBSCRIPTION_POLICY.MAX_BALANCE) ? 'sufficient' : 'insufficient'
        };
      })
    );

    res.json({
      success: true,
      results: membersWithPayments,
      count: membersWithPayments.length
    });

  } catch (error) {
    log.error('Error in searchMemberStatement', { error: error.message });
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء البحث',
      error: error.message
    });
  }
};

// Get statement for a specific member by ID
export const getMemberStatement = async (req, res) => {
  try {
    const { memberId } = req.params;

    // Get member details
    const { rows: memberRows } = await query(
      'SELECT * FROM members WHERE id = $1',
      [memberId]
    );
    const member = memberRows[0];

    if (!member) {
      return res.status(404).json({
        success: false,
        message: 'العضو غير موجود'
      });
    }

    // Get payment history
    const { rows: payments } = await query(
      `SELECT * FROM payments
       WHERE payer_id = $1 AND status = 'paid'
       ORDER BY payment_date DESC`,
      [memberId]
    );

    // Organize by year
    const paymentsByYear = {
      2021: 0,
      2022: 0,
      2023: 0,
      2024: 0,
      2025: 0
    };

    const paymentDetails = [];

    payments.forEach(payment => {
      const year = new Date(payment.payment_date).getFullYear();
      if (Object.hasOwn(paymentsByYear, year)) {
        paymentsByYear[year] += parseFloat(payment.amount);
      }

      paymentDetails.push({
        id: payment.id,
        amount: payment.amount,
        date: payment.payment_date,
        type: payment.payment_type,
        description: payment.description
      });
    });

    const total = clampSubscriptionBalance(member.current_balance);

    res.json({
      success: true,
      member: {
        id: member.id,
        member_id: member.member_id,
        name: member.full_name,
        phone: member.phone,
        tribal_section: member.tribal_section,
        subscription_type: member.subscription_type
      },
      statement: {
        yearly: paymentsByYear,
        total,
        status: total >= (subscriptionSinceAddition(member.subscription_started_on)?.total_required ?? SUBSCRIPTION_POLICY.MAX_BALANCE) ? 'sufficient' : 'insufficient',
        details: paymentDetails
      }
    });

  } catch (error) {
    log.error('Error in getMemberStatement', { error: error.message });
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء جلب كشف الحساب',
      error: error.message
    });
  }
};

// Get all members with their balances (for Crisis Dashboard)
export const getAllMembersWithBalances = async (req, res) => {
  try {
    // Get all members
    const { rows: members } = await query(
      'SELECT * FROM members ORDER BY full_name'
    );

    // Combine members with the authoritative reconciled balance.
    const membersWithBalances = members.map(member => ({
      id: member.id,
      member_id: member.member_id,
      name: member.full_name,
      phone: member.phone,
      balance: clampSubscriptionBalance(member.current_balance),
      status: clampSubscriptionBalance(member.current_balance) >= (subscriptionSinceAddition(member.subscription_started_on)?.total_required ?? SUBSCRIPTION_POLICY.MAX_BALANCE) ? 'sufficient' : 'insufficient'
    }));

    // Calculate statistics
    const totalMembers = membersWithBalances.length;
    const sufficientMembers = membersWithBalances.filter(m => m.status === 'sufficient').length;
    const insufficientMembers = totalMembers - sufficientMembers;

    res.json({
      success: true,
      statistics: {
        total: totalMembers,
        sufficient: sufficientMembers,
        insufficient: insufficientMembers,
        complianceRate: ((sufficientMembers / totalMembers) * 100).toFixed(1)
      },
      members: membersWithBalances
    });

  } catch (error) {
    log.error('Error in getAllMembersWithBalances', { error: error.message });
    res.status(500).json({
      success: false,
      message: 'حدث خطأ أثناء جلب البيانات',
      error: error.message
    });
  }
};

export default {
  searchMemberStatement,
  getMemberStatement,
  getAllMembersWithBalances
};
