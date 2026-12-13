import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const query = jest.fn();
const validateFinancialOperation = jest.fn();
const logFinancialAccess = jest.fn(() => Promise.resolve());

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query }));
jest.unstable_mockModule('../../../src/utils/accessControl.js', () => ({
  hasFinancialAccess: jest.fn(() => true),
  logFinancialAccess,
  validateFinancialOperation,
  createFinancialAuditTrail: jest.fn(() => Promise.resolve()),
  checkSuspiciousActivity: jest.fn(() => Promise.resolve({ should_block: false }))
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn()
  }
}));
jest.unstable_mockModule('../../../src/controllers/fundBalanceController.js', () => ({
  getCurrentBalance: jest.fn()
}));

const { getExpenseById, updateExpense, approveExpense } = await import('../../../src/controllers/expensesController.js');

const expenseId = '2cc52c0e-6942-4d52-a8c7-7550cbf9479c';

const makeRequest = () => ({
  user: { id: 'a4ed9af4-6d4b-4d49-a552-40045e8a1b29', role: 'super_admin' },
  params: { expenseId },
  body: {},
  ip: '127.0.0.1'
});

const makeResponse = () => {
  const response = {};
  response.status = jest.fn(() => response);
  response.json = jest.fn(() => response);
  return response;
};

describe('expense controller authorization failures', () => {
  beforeEach(() => {
    query.mockReset();
    validateFinancialOperation.mockReset();
    logFinancialAccess.mockClear();
  });

  test.each([
    ['view', getExpenseById],
    ['update', updateExpense]
  ])('maps missing expense during %s to HTTP 404', async (_operation, handler) => {
    validateFinancialOperation.mockResolvedValue({
      valid: false,
      reason: 'Resource not found',
      code: 'RESOURCE_NOT_FOUND'
    });
    const response = makeResponse();

    await handler(makeRequest(), response);

    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      success: false,
      code: 'RESOURCE_NOT_FOUND'
    }));
    expect(query).not.toHaveBeenCalled();
  });

  test('preserves HTTP 403 for insufficient privileges', async () => {
    validateFinancialOperation.mockResolvedValue({
      valid: false,
      reason: 'Insufficient role privileges',
      code: 'INSUFFICIENT_PRIVILEGES'
    });
    const response = makeResponse();

    await getExpenseById(makeRequest(), response);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      code: 'INSUFFICIENT_PRIVILEGES'
    }));
  });
});

describe('expense approval notification stub', () => {
  beforeEach(() => {
    query.mockReset();
  });

  test.each(['approve', 'reject'])('returns 200 after %s instead of crashing in the notification stub', async (action) => {
    const current = { id: expenseId, status: 'pending', amount: '500.00' };
    query
      .mockResolvedValueOnce({ rows: [current] })
      .mockResolvedValueOnce({ rows: [{ ...current, status: action === 'approve' ? 'approved' : 'rejected' }] });
    const response = makeResponse();

    await approveExpense({
      user: { id: 'a4ed9af4-6d4b-4d49-a552-40045e8a1b29', role: 'financial_manager' },
      params: { expenseId },
      body: { action, notes: 'ملاحظة' },
      ip: '127.0.0.1'
    }, response);

    expect(response.status).not.toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });
});
