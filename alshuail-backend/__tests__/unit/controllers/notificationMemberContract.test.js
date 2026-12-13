import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query: mockQuery }));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.unstable_mockModule('../../../src/utils/notificationHelpers.js', () => ({
  getCategoryFromType: jest.fn(() => 'other'),
  getDefaultIcon: jest.fn(() => 'bell'),
  formatTimeAgo: jest.fn(() => 'الآن'),
}));

const {
  getMemberNotifications,
  markNotificationAsRead,
  getNotificationPreferences,
  updateNotificationPreferences,
} = await import('../../../src/controllers/notificationController.js');

const responseRecorder = () => {
  const res = {
    statusCode: 200,
    body: null,
    status: jest.fn((statusCode) => {
      res.statusCode = statusCode;
      return res;
    }),
    json: jest.fn((body) => {
      res.body = body;
      return res;
    }),
  };
  return res;
};

describe('native iOS member notification contract', () => {
  beforeEach(() => jest.clearAllMocks());

  test('reads canonical member_id inbox rows while retaining legacy user_id compatibility', async () => {
    mockQuery.mockResolvedValue({ rows: [{
      id: 'notification-id',
      title_ar: 'تم تأكيد المساهمة',
      message_ar: 'تم السداد',
      type: 'initiative_payment_confirmed',
      priority: 'high',
      is_read: false,
      created_at: '2026-08-30T12:00:00.000Z',
      action_url: '/legal-documents/22222222-2222-4222-8222-222222222222',
      related_id: '22222222-2222-4222-8222-222222222222',
      related_type: 'legal_document',
      metadata: { participant_role: 'witness_1' },
    }] });
    const res = responseRecorder();

    await getMemberNotifications({ user: { memberId: 'member-id' } }, res);

    expect(mockQuery.mock.calls[0][0]).toContain('member_id = $1 OR user_id = $1');
    expect(mockQuery.mock.calls[0][0]).toContain('SELECT id FROM users WHERE member_id = $1');
    expect(mockQuery.mock.calls[0][0]).toContain('deleted_at IS NULL');
    expect(mockQuery.mock.calls[0][1]).toEqual(['member-id']);
    expect(res.body.data.notifications.other).toHaveLength(1);
    expect(res.body.data.notifications.other[0]).toEqual(expect.objectContaining({
      type: 'initiative_payment_confirmed',
      actionUrl: '/legal-documents/22222222-2222-4222-8222-222222222222',
      relatedId: '22222222-2222-4222-8222-222222222222',
      relatedType: 'legal_document',
      metadata: { participant_role: 'witness_1' },
    }));
    expect(res.body.data.unreadCount).toBe(1);
  });

  test('marks both canonical read columns and enforces member ownership', async () => {
    mockQuery.mockResolvedValue({ rows: [{ id: 'notification-id' }] });
    const res = responseRecorder();

    await markNotificationAsRead({
      user: { id: 'member-id' },
      params: { id: 'notification-id' },
    }, res);

    expect(mockQuery.mock.calls[0][0]).toContain('SET is_read = true, read = true');
    expect(mockQuery.mock.calls[0][0]).toContain('member_id = $3 OR user_id = $3');
    expect(mockQuery.mock.calls[0][0]).toContain('deleted_at IS NULL');
    expect(mockQuery.mock.calls[0][1].slice(1)).toEqual(['notification-id', 'member-id']);
    expect(res.body.success).toBe(true);
  });

  test('returns fail-safe defaults when no preference row exists', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = responseRecorder();

    await getNotificationPreferences({ user: { id: 'member-id' } }, res);

    expect(res.body.data).toEqual(expect.objectContaining({
      enable_push: true,
      financing_updates: true,
      diya_updates: true,
      document_signature_requests: true,
    }));
  });

  test('persists one boolean preference with an idempotent member upsert', async () => {
    mockQuery.mockResolvedValue({ rows: [{
      enable_push: true,
      payment_reminders: false,
      initiative_payment_receipts: true,
      financing_updates: true,
      document_signature_requests: true,
      event_invitations: true,
      general_announcements: true,
      diya_updates: true,
    }] });
    const res = responseRecorder();

    await updateNotificationPreferences({
      user: { id: 'member-id' },
      body: { payment_reminders: false },
    }, res);

    expect(mockQuery.mock.calls[0][0]).toContain('ON CONFLICT (member_id) DO UPDATE');
    expect(mockQuery.mock.calls[0][1][0]).toBe('member-id');
    expect(mockQuery.mock.calls[0][1][2]).toBe(false);
    expect(res.body.data.payment_reminders).toBe(false);
  });

  test('rejects unknown or non-boolean preference values before the database', async () => {
    const res = responseRecorder();

    await updateNotificationPreferences({
      user: { id: 'member-id' },
      body: { enable_push: 'yes', administrator: true },
    }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('INVALID_NOTIFICATION_PREFERENCES');
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
