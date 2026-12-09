import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockUnsubscribe = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.unstable_mockModule('../../../src/utils/firebase-admin.js', () => ({
  default: {
    unsubscribeFromTopic: mockUnsubscribe,
  },
}));

const { unregisterDeviceToken } = await import(
  '../../../src/controllers/push-notifications.controller.js'
);

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUnsubscribe.mockResolvedValue({ success: true });
});

describe('push token unregister ownership', () => {
  test('deactivates only the token bound to the authenticated member', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'device-1' }], rowCount: 1 });
    const req = {
      user: { id: 'member-authenticated' },
      body: {
        token: 'opaque-fcm-token',
        memberId: 'member-authenticated',
        platform: 'ios',
      },
    };
    const res = responseRecorder();

    await unregisterDeviceToken(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('WHERE token = $1 AND member_id = $2'),
      ['opaque-fcm-token', 'member-authenticated'],
    );
    expect(mockUnsubscribe).toHaveBeenCalledWith(['opaque-fcm-token'], 'all_members');
  });

  test('returns not found and never touches Firebase when ownership does not match', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const req = {
      user: { id: 'member-authenticated' },
      body: { token: 'token-owned-by-another-member', memberId: 'member-authenticated' },
    };
    const res = responseRecorder();

    await unregisterDeviceToken(req, res);

    expect(res.statusCode).toBe(404);
    expect(res.body.success).toBe(false);
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });
});
