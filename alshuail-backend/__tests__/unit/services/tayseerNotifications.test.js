import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockPersist = jest.fn();
const mockPush = jest.fn();
jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  persistIdempotentMemberNotification: mockPersist,
  sendPushNotification: mockPush,
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const { notifyTayseerMember, TAYSEER_MEMBER_NOTICES, TAYSEER_STATUS_NOTICE } = await import(
  '../../../src/services/tayseerNotifications.js'
);

const db = { query: jest.fn() };
const request = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', member_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', request_number: 17 };

beforeEach(() => {
  jest.clearAllMocks();
  mockPersist.mockResolvedValue({ notificationId: 'n1', created: true });
  mockPush.mockResolvedValue({ success: true });
});

describe('notifyTayseerMember', () => {
  test.each(['received', 'needs_supplement', 'approved', 'contract_ready', 'installment_collected', 'cancelled', 'defaulted'])(
    'has an Arabic notice for %s', (key) => {
      const notice = TAYSEER_MEMBER_NOTICES[key](request);
      expect(notice.title).toMatch(/تيسير/);
      expect(notice.body).toContain('رقم 17');
      expect(notice.body).toMatch(/[؀-ۿ]/);
    });

  test('writes one idempotent member inbox row and pushes when newly created', async () => {
    await expect(notifyTayseerMember(db, request, 'approved')).resolves.toEqual({ notified: true });
    const [memberId, notice, opts] = mockPersist.mock.calls[0];
    expect(memberId).toBe(request.member_id);
    expect(notice).toMatchObject({ type: 'tayseer_approved', relatedId: request.id, relatedType: 'tayseer_request', priority: 'high' });
    expect(opts).toEqual({ client: db, idempotencyKey: `tayseer:${request.id}:approved` });
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  test('suffix keeps repeatable events distinct', async () => {
    await notifyTayseerMember(db, request, 'installment_collected', { suffix: 'inst-3' });
    expect(mockPersist.mock.calls[0][2].idempotencyKey).toBe(`tayseer:${request.id}:installment_collected:inst-3`);
  });

  test('a replay does not push again', async () => {
    mockPersist.mockResolvedValue({ notificationId: 'n1', created: false });
    await expect(notifyTayseerMember(db, request, 'approved')).resolves.toEqual({ notified: false });
    expect(mockPush).not.toHaveBeenCalled();
  });

  test('never throws into the business flow', async () => {
    mockPersist.mockRejectedValue(new Error('db down'));
    await expect(notifyTayseerMember(db, request, 'defaulted')).resolves.toEqual({ notified: false, reason: 'error' });
    mockPersist.mockResolvedValue({ created: true });
    mockPush.mockRejectedValue(new Error('fcm down'));
    await expect(notifyTayseerMember(db, request, 'defaulted')).resolves.toEqual({ notified: true });
  });

  test('rejects unknown events and incomplete requests without writing', async () => {
    await expect(notifyTayseerMember(db, request, 'toString')).resolves.toMatchObject({ notified: false });
    await expect(notifyTayseerMember(db, { id: request.id }, 'approved')).resolves.toMatchObject({ notified: false });
    expect(mockPersist).not.toHaveBeenCalled();
  });

  test('staff transitions map to member notices; internal recommendation is silent', () => {
    expect(TAYSEER_STATUS_NOTICE).toMatchObject({ needs_information: 'needs_supplement', approved: 'approved', rejected: 'rejected' });
    expect(TAYSEER_STATUS_NOTICE.recommended).toBeUndefined();
  });
});
