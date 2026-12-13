import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockCreateMemberNotification = jest.fn(() => Promise.resolve({ success: true }));

// adjustBalance runs its reads and writes on a transaction client; route that
// client's data statements through mockQuery so the call order stays the same.
const mockClient = {
  query: jest.fn((sql, params) => (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) ? Promise.resolve({ rows: [] }) : mockQuery(sql, params))),
  release: jest.fn(),
};
jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: jest.fn(() => Promise.resolve(mockClient)),
}));
jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  createMemberNotification: mockCreateMemberNotification,
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

const { adjustBalance } = await import('../../../src/controllers/balanceAdjustmentController.js');

const MEMBER_ID = '11111111-1111-4111-8111-111111111111';
const ADJUSTMENT_ID = '22222222-2222-4222-8222-222222222222';

const makeResponse = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};

const makeRequest = (body) => ({
  body: { member_id: MEMBER_ID, reason: 'تصحيح بعد المراجعة', ...body },
  user: { id: 'admin-1', email: 'admin@example.test', role: 'financial_manager' },
  headers: { 'user-agent': 'jest' },
  ip: '127.0.0.1',
});

const mockSuccessfulAdjustment = () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: MEMBER_ID, full_name: 'عضو', membership_number: '1', current_balance: '1000' }] })
    .mockResolvedValueOnce({ rows: [] }) // update member
    .mockResolvedValueOnce({ rows: [] }) // subscription lookup
    .mockResolvedValueOnce({ rows: [{ id: ADJUSTMENT_ID }] }) // audit row
    .mockResolvedValueOnce({ rows: [] }); // financial_audit_trail
};

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReset();
});

describe('single balance adjustment member notification', () => {
  test('credit writes a member notification with formatted amounts', async () => {
    mockSuccessfulAdjustment();
    const res = makeResponse();

    await adjustBalance(makeRequest({ adjustment_type: 'credit', amount: 500 }), res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(mockCreateMemberNotification).toHaveBeenCalledWith(MEMBER_ID, expect.objectContaining({
      title: 'تم تعديل رصيدك',
      body: 'إضافة 500 ر.س إلى رصيدك. الرصيد الحالي: 1,500 ر.س.',
      type: 'balance_adjustment',
      relatedId: ADJUSTMENT_ID,
      relatedType: 'balance_adjustment',
    }));
  });

  test('a failing notification does not fail the saved adjustment', async () => {
    mockSuccessfulAdjustment();
    mockCreateMemberNotification.mockRejectedValueOnce(new Error('notify down'));
    const res = makeResponse();

    await adjustBalance(makeRequest({ adjustment_type: 'debit', amount: 50 }), res);
    await new Promise((resolve) => setImmediate(resolve));

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  test('validation failures write no notification', async () => {
    const res = makeResponse();

    await adjustBalance(makeRequest({ adjustment_type: 'credit', amount: 0 }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockCreateMemberNotification).not.toHaveBeenCalled();
  });
});
