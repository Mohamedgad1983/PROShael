import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockWarn = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
}));
jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: { isDevelopment: false },
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: mockWarn,
  },
}));

const { updateMemberBalance } = await import('../../../src/controllers/crisisController.js');

function response() {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('retired crisis balance mutation boundary', () => {
  test.each(['online', 'card', 'credit_card', 'apple_pay', 'moyasar'])(
    'rejects a client-supplied %s payment without any database write',
    async (type) => {
      const res = response();

      await updateMemberBalance({
        user: { id: 'admin-1', role: 'financial_manager' },
        body: { memberId: 'member-1', amount: 500, type },
      }, res);

      expect(res.status).toHaveBeenCalledWith(410);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        code: 'CRISIS_BALANCE_UPDATE_RETIRED',
        data: { replacement: '/api/balance-adjustments' },
      }));
      expect(mockQuery).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledWith(
        'Rejected retired crisis balance mutation endpoint',
        { code: 'CRISIS_BALANCE_UPDATE_RETIRED' }
      );
    }
  );
});
