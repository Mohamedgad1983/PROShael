// ===============================================
// NOTIFICATION API - BACKEND IMPLEMENTATION
// File: backend/controllers/notificationController.js
// ===============================================

import { query } from '../services/database.js';
import { log } from '../utils/logger.js';
import { getCategoryFromType, getDefaultIcon, formatTimeAgo } from '../utils/notificationHelpers.js';

const NOTIFICATION_PREFERENCE_COLUMNS = Object.freeze([
  'enable_push',
  'payment_reminders',
  'initiative_payment_receipts',
  'financing_updates',
  'document_signature_requests',
  'event_invitations',
  'general_announcements',
  'diya_updates'
]);

const getAuthenticatedMemberId = (req) => (
  req.user?.id || req.user?.memberId || req.user?.member_id || req.user?.user_id
);

/**
 * SQL predicate selecting the notifications that belong to a member and are
 * still visible. A member's inbox rows may be keyed by notifications.member_id,
 * by notifications.user_id holding the member id, or by user_id pointing at a
 * users row linked to the member (users.member_id). Soft-deleted rows
 * (deleted_at set) are never shown or modified.
 *
 * @param {string} ref - positional parameter holding the member id, e.g. '$1'
 */
export const memberNotificationScope = (ref) => `deleted_at IS NULL AND (
  member_id = ${ref} OR user_id = ${ref} OR user_id IN (
    SELECT id FROM users WHERE member_id = ${ref}
  )
)`;

const defaultNotificationPreferences = () => Object.fromEntries(
  NOTIFICATION_PREFERENCE_COLUMNS.map((column) => [column, true])
);

/**
 * Get all notifications for a member
 * Organizes by category and priority
 *
 * @route GET /api/member/notifications
 * @access Private (requires JWT token)
 */
export const getMemberNotifications = async (req, res) => {
  try {
    const memberId = getAuthenticatedMemberId(req);

    log.debug('Fetching notifications for member', { memberId });

    // Fetch notifications from database
    const { rows: notifications } = await query(
      `SELECT id, title, title_ar, message, message_ar, type, priority,
              is_read, created_at, related_id, related_type, icon, action_url,
              metadata
       FROM notifications
       WHERE ${memberNotificationScope('$1')}
       ORDER BY created_at DESC
       LIMIT 50`,
      [memberId]
    );

    // Organize notifications by category
    const organized = {
      news: [],
      initiatives: [],
      diyas: [],
      occasions: [],
      statements: [],
      other: []
    };

    notifications.forEach(notif => {
      const category = getCategoryFromType(notif.type);
      const formattedNotif = {
        id: notif.id,
        title: notif.title_ar || notif.title,
        body: notif.message_ar || notif.message,
        time: formatTimeAgo(notif.created_at),
        timestamp: notif.created_at,
        icon: notif.icon || getDefaultIcon(notif.type),
        priority: notif.priority || 'normal',
        type: notif.type,
        isRead: notif.is_read || false,
        category: category,
        actionUrl: notif.action_url,
        relatedId: notif.related_id,
        relatedType: notif.related_type,
        metadata: notif.metadata || {}
      };

      if (organized[category]) {
        organized[category].push(formattedNotif);
      } else {
        organized.other.push(formattedNotif);
      }
    });

    // Count unread notifications
    const unreadCount = notifications.filter(n => !n.is_read).length;

    log.debug('Notifications found', { total: notifications.length, unread: unreadCount });

    res.json({
      success: true,
      data: {
        notifications: organized,
        unreadCount,
        total: notifications.length
      }
    });

  } catch (error) {
    log.error('Notifications exception', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Internal server error',
      errorAr: 'خطأ في الخادم'
    });
  }
};

/**
 * Get notification categories with counts
 *
 * @route GET /api/member/notifications/summary
 * @access Private
 */
export const getNotificationSummary = async (req, res) => {
  try {
    const memberId = getAuthenticatedMemberId(req);

    const { rows: notifications } = await query(
      `SELECT type, is_read FROM notifications WHERE ${memberNotificationScope('$1')}`,
      [memberId]
    );

    // Count by category
    const summary = {
      news: { total: 0, unread: 0 },
      initiatives: { total: 0, unread: 0 },
      diyas: { total: 0, unread: 0 },
      occasions: { total: 0, unread: 0 },
      statements: { total: 0, unread: 0 }
    };

    notifications.forEach(notif => {
      const category = getCategoryFromType(notif.type);
      if (summary[category]) {
        summary[category].total++;
        if (!notif.is_read) {summary[category].unread++;}
      }
    });

    res.json({
      success: true,
      data: summary
    });

  } catch (error) {
    log.error('Notifications summary error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * Mark notification as read
 *
 * @route PUT /api/member/notifications/:id/read
 * @access Private
 */
export const markNotificationAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const memberId = getAuthenticatedMemberId(req);

    log.debug('Marking notification as read', { notificationId: id, memberId });

    // Update notification - only update own notifications (security)
    const { rows } = await query(
      `UPDATE notifications
       SET is_read = true, read = true, read_at = $1
       WHERE id = $2 AND ${memberNotificationScope('$3')}
       RETURNING *`,
      [new Date().toISOString(), id, memberId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Notification not found',
        errorAr: 'الإشعار غير موجود'
      });
    }

    res.json({
      success: true,
      message: 'Notification marked as read',
      messageAr: 'تم تحديث الإشعار'
    });

  } catch (error) {
    log.error('Notification mark read exception', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * Mark all notifications as read
 *
 * @route PUT /api/member/notifications/read-all
 * @access Private
 */
export const markAllNotificationsAsRead = async (req, res) => {
  try {
    const memberId = getAuthenticatedMemberId(req);

    log.debug('Marking all notifications as read', { memberId });

    const { rowCount } = await query(
      `UPDATE notifications
       SET is_read = true, read = true, read_at = $1
       WHERE ${memberNotificationScope('$2')} AND is_read = false`,
      [new Date().toISOString(), memberId]
    );

    res.json({
      success: true,
      message: 'All notifications marked as read',
      messageAr: 'تم تحديث جميع الإشعارات',
      count: rowCount || 0
    });

  } catch (error) {
    log.error('Mark all notifications read error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * Delete a notification
 *
 * @route DELETE /api/member/notifications/:id
 * @access Private
 */
export const deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const memberId = getAuthenticatedMemberId(req);

    // Soft delete: keep the row for audit/delivery history, hide it from the inbox.
    await query(
      `UPDATE notifications
          SET deleted_at = NOW()
        WHERE id = $1 AND ${memberNotificationScope('$2')}`,
      [id, memberId]
    );

    res.json({
      success: true,
      message: 'Notification deleted',
      messageAr: 'تم حذف الإشعار'
    });

  } catch (error) {
    log.error('Notification delete error', { error: error.message });
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * Get the authenticated member's canonical notification preferences.
 * The in-app inbox is never disabled by these switches; they control external
 * wake-ups and event-category delivery only.
 *
 * @route GET /api/member/notifications/preferences
 */
export const getNotificationPreferences = async (req, res) => {
  try {
    const memberId = getAuthenticatedMemberId(req);
    const { rows } = await query(
      `SELECT ${NOTIFICATION_PREFERENCE_COLUMNS.join(', ')}
         FROM user_notification_preferences
        WHERE member_id = $1
        LIMIT 1`,
      [memberId]
    );

    return res.json({
      success: true,
      data: rows[0] || defaultNotificationPreferences()
    });
  } catch (error) {
    log.error('Notification preferences fetch failed', { error: error.message });
    return res.status(500).json({
      success: false,
      error: 'NOTIFICATION_PREFERENCES_UNAVAILABLE',
      message: 'تعذر تحميل تفضيلات الإشعارات'
    });
  }
};

/**
 * Partially update the authenticated member's canonical preferences. Unknown
 * fields and non-boolean values are rejected so callers cannot mutate channel
 * configuration or SQL identifiers through this endpoint.
 *
 * @route PUT /api/member/notifications/preferences
 */
export const updateNotificationPreferences = async (req, res) => {
  const providedEntries = Object.entries(req.body || {});
  const unknownKeys = providedEntries
    .map(([key]) => key)
    .filter((key) => !NOTIFICATION_PREFERENCE_COLUMNS.includes(key));
  const invalidEntries = providedEntries
    .filter(([key]) => NOTIFICATION_PREFERENCE_COLUMNS.includes(key))
    .filter(([, value]) => typeof value !== 'boolean');

  if (providedEntries.length === 0 || unknownKeys.length > 0 || invalidEntries.length > 0) {
    return res.status(400).json({
      success: false,
      error: 'INVALID_NOTIFICATION_PREFERENCES',
      message: 'يجب إرسال تفضيلات إشعارات صحيحة'
    });
  }

  try {
    const memberId = getAuthenticatedMemberId(req);
    const values = NOTIFICATION_PREFERENCE_COLUMNS.map((column) => (
      Object.prototype.hasOwnProperty.call(req.body, column) ? req.body[column] : null
    ));
    const insertColumns = ['member_id', ...NOTIFICATION_PREFERENCE_COLUMNS];
    const placeholders = [
      '$1',
      ...NOTIFICATION_PREFERENCE_COLUMNS.map((_, index) => `COALESCE($${index + 2}, true)`)
    ].join(', ');
    const updates = NOTIFICATION_PREFERENCE_COLUMNS
      .map((column, index) => `${column} = COALESCE($${index + 2}, user_notification_preferences.${column})`)
      .join(', ');
    const { rows } = await query(
      `INSERT INTO user_notification_preferences (${insertColumns.join(', ')})
       VALUES (${placeholders})
       ON CONFLICT (member_id) DO UPDATE SET
         ${updates},
         updated_at = NOW()
       RETURNING ${NOTIFICATION_PREFERENCE_COLUMNS.join(', ')}`,
      [memberId, ...values]
    );

    return res.json({ success: true, data: rows[0] });
  } catch (error) {
    log.error('Notification preferences update failed', { error: error.message });
    return res.status(500).json({
      success: false,
      error: 'NOTIFICATION_PREFERENCES_UNAVAILABLE',
      message: 'تعذر حفظ تفضيلات الإشعارات'
    });
  }
};

// ===============================================
// HELPER FUNCTIONS
// ===============================================

/**
 * Map notification type to category
 */
// Helper functions moved to notificationHelpers.js for shared use

// ===============================================
// EXPORTS
// ===============================================

export default {
  getMemberNotifications,
  getNotificationSummary,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  deleteNotification,
  getNotificationPreferences,
  updateNotificationPreferences
};
