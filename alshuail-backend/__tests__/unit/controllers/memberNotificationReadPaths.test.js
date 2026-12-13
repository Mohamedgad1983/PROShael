/**
 * Member notification READ paths.
 *
 * A member's inbox rows may be keyed by notifications.member_id, by
 * notifications.user_id holding the member id, or by user_id of a users row
 * linked to the member (users.member_id). Soft-deleted rows (deleted_at set)
 * must never be listed, counted or modified, and delete is a soft delete.
 */
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const MEMBER_ID = '11111111-1111-4111-8111-111111111111';
const NOTIFICATION_ID = '22222222-2222-4222-8222-222222222222';

const mockQuery = jest.fn();
const mockVerify = jest.fn(() => ({ id: MEMBER_ID, role: 'member' }));

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query: mockQuery }));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn(), http: jest.fn() },
}));
jest.unstable_mockModule('jsonwebtoken', () => ({ default: { verify: mockVerify } }));
jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: { isDevelopment: true, isProduction: false, jwt: { secret: 'test-secret' } },
}));

const {
  getMemberNotifications,
  getNotificationSummary,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  deleteNotification,
  memberNotificationScope,
} = await import('../../../src/controllers/notificationController.js');
const { getMemberNotifications: getMemberNotificationsLegacy } =
  await import('../../../src/controllers/membersController.js');

const responseRecorder = () => {
  const res = {
    statusCode: 200,
    body: null,
    status: jest.fn((statusCode) => { res.statusCode = statusCode; return res; }),
    json: jest.fn((body) => { res.body = body; return res; }),
  };
  return res;
};

function expectMemberScope(sql, ref) {
  const text = String(sql);
  expect(text).toContain('deleted_at IS NULL');
  expect(text).toContain(`member_id = ${ref}`);
  expect(text).toContain(`user_id = ${ref}`);
  expect(text).toMatch(new RegExp(`user_id IN \\(\\s*SELECT id FROM users WHERE member_id = \\${ref}`));
}

describe('memberNotificationScope', () => {
  test('covers member_id, user_id and the users.member_id link, excluding soft-deleted rows', () => {
    expectMemberScope(memberNotificationScope('$4'), '$4');
  });
});

describe('notificationController read paths', () => {
  beforeEach(() => jest.clearAllMocks());

  test('inbox list resolves all member links and hides soft-deleted rows', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = responseRecorder();

    await getMemberNotifications({ user: { id: MEMBER_ID } }, res);

    expectMemberScope(mockQuery.mock.calls[0][0], '$1');
    expect(mockQuery.mock.calls[0][1]).toEqual([MEMBER_ID]);
    expect(res.body.success).toBe(true);
  });

  test('summary counts use the same member scope', async () => {
    mockQuery.mockResolvedValue({ rows: [{ type: 'news', is_read: false }] });
    const res = responseRecorder();

    await getNotificationSummary({ user: { id: MEMBER_ID } }, res);

    expectMemberScope(mockQuery.mock.calls[0][0], '$1');
    expect(mockQuery.mock.calls[0][1]).toEqual([MEMBER_ID]);
  });

  test('mark-read only touches visible rows owned through any member link', async () => {
    mockQuery.mockResolvedValue({ rows: [{ id: NOTIFICATION_ID }] });
    const res = responseRecorder();

    await markNotificationAsRead({ user: { id: MEMBER_ID }, params: { id: NOTIFICATION_ID } }, res);

    expectMemberScope(mockQuery.mock.calls[0][0], '$3');
    expect(mockQuery.mock.calls[0][1].slice(1)).toEqual([NOTIFICATION_ID, MEMBER_ID]);
    expect(res.body.success).toBe(true);
  });

  test('mark-read returns 404 for a soft-deleted or foreign notification', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = responseRecorder();

    await markNotificationAsRead({ user: { id: MEMBER_ID }, params: { id: NOTIFICATION_ID } }, res);

    expect(res.statusCode).toBe(404);
  });

  test('mark-all-read uses the member scope', async () => {
    mockQuery.mockResolvedValue({ rowCount: 3 });
    const res = responseRecorder();

    await markAllNotificationsAsRead({ user: { id: MEMBER_ID } }, res);

    expectMemberScope(mockQuery.mock.calls[0][0], '$2');
    expect(String(mockQuery.mock.calls[0][0])).toContain('is_read = false');
    expect(res.body.count).toBe(3);
  });

  test('delete is a soft delete scoped to the member', async () => {
    mockQuery.mockResolvedValue({ rowCount: 1 });
    const res = responseRecorder();

    await deleteNotification({ user: { id: MEMBER_ID }, params: { id: NOTIFICATION_ID } }, res);

    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).not.toMatch(/DELETE\s+FROM\s+notifications/i);
    expect(sql).toContain('SET deleted_at = NOW()');
    expectMemberScope(sql, '$2');
    expect(mockQuery.mock.calls[0][1]).toEqual([NOTIFICATION_ID, MEMBER_ID]);
    expect(res.body.success).toBe(true);
  });
});

describe('membersController.getMemberNotifications', () => {
  beforeEach(() => jest.clearAllMocks());

  test('no longer filters on user_id alone', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = responseRecorder();

    await getMemberNotificationsLegacy({
      headers: { authorization: 'Bearer test-token' },
      query: {},
    }, res);

    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain('deleted_at IS NULL');
    expect(sql).toContain('member_id = $1 OR user_id = $1');
    expect(sql).toContain('SELECT id FROM users WHERE member_id = $1');
    expect(mockQuery.mock.calls[0][1]).toEqual([MEMBER_ID, 20, 0]);
    expect(res.body.success).toBe(true);
  });

  test('keeps the unread filter alongside the member scope', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = responseRecorder();

    await getMemberNotificationsLegacy({
      headers: { authorization: 'Bearer test-token' },
      query: { unread_only: 'true' },
    }, res);

    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain('AND is_read = $2');
    expect(mockQuery.mock.calls[0][1]).toEqual([MEMBER_ID, false, 20, 0]);
  });
});
