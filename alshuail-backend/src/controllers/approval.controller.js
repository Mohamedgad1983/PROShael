// Member Approval Controller
import { query } from '../services/database.js';
import { logAdminAction, ACTIONS, RESOURCE_TYPES } from '../utils/audit-logger.js';
import { log } from '../utils/logger.js';
import { createMemberNotification } from '../services/notificationService.js';
import { enqueueWhatsApp, whatsappQueueEnabled } from '../services/whatsappQueueService.js';

// Best-effort member notices after the status change is saved; never fail the request.
async function notifyRegistrationApproved(member) {
  try {
    await createMemberNotification(member.id, {
      title: 'تم قبول عضويتك',
      body: 'تمت الموافقة على طلب تسجيلك في صندوق عائلة شعيل. يمكنك الآن الدخول إلى التطبيق.',
      type: 'member_registration_approved',
      priority: 'high',
      relatedId: member.id,
      relatedType: 'member',
      actionUrl: '/dashboard',
    });
  } catch (error) {
    log.warn('Registration approval notice failed', { memberId: member.id, code: error.code || 'NOTIFY_FAILED' });
  }
}

// A rejected member is inactive, so the member-linked queue path would skip it;
// queue a phone-addressed message instead (idempotent per member).
async function notifyRegistrationRejected(member, reason) {
  try {
    const phone = member.whatsapp_number || member.phone;
    if (!phone || !whatsappQueueEnabled()) { return; }
    const details = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    await enqueueWhatsApp({
      phone,
      body: `لم تتم الموافقة على طلب التسجيل\nنعتذر، لم تتم الموافقة على طلب تسجيلك في صندوق عائلة شعيل.${details ? ` السبب: ${details}` : ''}`,
      eventType: 'member_registration_rejected',
      idempotencyKey: `registration-rejected:${member.id}`,
    });
  } catch (error) {
    log.warn('Registration rejection notice failed', { memberId: member.id, code: error.code || 'NOTIFY_FAILED' });
  }
}


/**
 * Get all pending member approvals
 * GET /api/approvals/pending
 */
export const getPendingApprovals = async (req, res) => {
  try {
    const { rows: members } = await query(
      `SELECT * FROM members
       WHERE membership_status = $1
       ORDER BY created_at DESC`,
      ['pending_approval']
    );

    res.json({
      success: true,
      count: members.length,
      data: members
    });
  } catch (error) {
    log.error('Failed to fetch pending approvals', { error: error.message, stack: error.stack });
    res.status(500).json({
      success: false,
      message: 'خطأ في الخادم'
    });
  }
};

/**
 * Get member details for approval review
 * GET /api/approvals/:memberId
 */
export const getMemberForApproval = async (req, res) => {
  try {
    const { memberId } = req.params;

    const { rows: memberRows } = await query(
      'SELECT * FROM members WHERE id = $1',
      [memberId]
    );

    if (!memberRows || memberRows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'العضو غير موجود'
      });
    }

    res.json({
      success: true,
      data: memberRows[0]
    });
  } catch (error) {
    log.error('Failed to get member for approval', { error: error.message, stack: error.stack });
    res.status(500).json({
      success: false,
      message: 'خطأ في الخادم'
    });
  }
};

/**
 * Approve a member
 * POST /api/approvals/:memberId/approve
 */
export const approveMember = async (req, res) => {
  try {
    const { memberId } = req.params;
    const adminId = req.user.id;
    const { notes } = req.body;

    // Update member status
    const { rows: memberRows } = await query(
      `UPDATE members
       SET membership_status = $1,
           is_active = $2,
           approved_by = $3,
           approved_at = $4,
           approval_notes = $5,
           updated_at = $6
       WHERE id = $7
       RETURNING *`,
      [
        'active',
        true,
        adminId,
        new Date().toISOString(),
        notes || null,
        new Date().toISOString(),
        memberId
      ]
    );

    if (!memberRows || memberRows.length === 0) {
      log.error('Member approval failed - no rows returned', { memberId });
      return res.status(500).json({
        success: false,
        message: 'خطأ في الموافقة على العضو'
      });
    }

    const member = memberRows[0];

    // Log audit event
    await logAdminAction({
      adminId: adminId,
      action: ACTIONS.MEMBER_APPROVED,
      resourceType: RESOURCE_TYPES.MEMBER,
      resourceId: memberId,
      changes: {
        member_name: member.full_name_ar,
        notes: notes
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent')
    });

    void notifyRegistrationApproved(member);

    res.json({
      success: true,
      message: 'تمت الموافقة على العضو بنجاح',
      data: member
    });
  } catch (error) {
    log.error('Failed to approve member', { error: error.message, stack: error.stack, memberId: req.params.memberId });
    res.status(500).json({
      success: false,
      message: 'خطأ في الخادم'
    });
  }
};

/**
 * Reject a member
 * POST /api/approvals/:memberId/reject
 */
export const rejectMember = async (req, res) => {
  try {
    const { memberId } = req.params;
    const adminId = req.user.id;
    const { reason } = req.body;

    if (!reason) {
      return res.status(400).json({
        success: false,
        message: 'يجب إدخال سبب الرفض'
      });
    }

    // Update member status
    const { rows: memberRows } = await query(
      `UPDATE members
       SET membership_status = $1,
           is_active = $2,
           rejected_by = $3,
           rejected_at = $4,
           rejection_reason = $5,
           updated_at = $6
       WHERE id = $7
       RETURNING *`,
      [
        'rejected',
        false,
        adminId,
        new Date().toISOString(),
        reason,
        new Date().toISOString(),
        memberId
      ]
    );

    if (!memberRows || memberRows.length === 0) {
      log.error('Member rejection failed - no rows returned', { memberId });
      return res.status(500).json({
        success: false,
        message: 'خطأ في رفض العضو'
      });
    }

    const member = memberRows[0];

    // Log audit event
    await logAdminAction({
      adminId: adminId,
      action: ACTIONS.MEMBER_REJECTED,
      resourceType: RESOURCE_TYPES.MEMBER,
      resourceId: memberId,
      changes: {
        member_name: member.full_name_ar,
        reason: reason
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent')
    });

    void notifyRegistrationRejected(member, reason);

    res.json({
      success: true,
      message: 'تم رفض العضو',
      data: member
    });
  } catch (error) {
    log.error('Failed to reject member', { error: error.message, stack: error.stack, memberId: req.params.memberId });
    res.status(500).json({
      success: false,
      message: 'خطأ في الخادم'
    });
  }
};

/**
 * Get approval statistics
 * GET /api/approvals/stats
 */
export const getApprovalStats = async (req, res) => {
  try {
    // Count by status
    const { rows: stats } = await query(
      'SELECT membership_status FROM members WHERE membership_status IS NOT NULL'
    );

    // Group by status
    const statusCounts = {
      pending_approval: 0,
      active: 0,
      rejected: 0,
      incomplete: 0
    };

    stats.forEach(member => {
      const status = member.membership_status || 'incomplete';
      statusCounts[status] = (statusCounts[status] || 0) + 1;
    });

    res.json({
      success: true,
      data: statusCounts
    });
  } catch (error) {
    log.error('Failed to fetch approval stats', { error: error.message, stack: error.stack });
    res.status(500).json({
      success: false,
      message: 'خطأ في الخادم'
    });
  }
};
