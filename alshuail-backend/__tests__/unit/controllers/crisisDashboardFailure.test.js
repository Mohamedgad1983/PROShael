import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: { isDevelopment: false },
}));

const { getCrisisDashboard } = await import('../../../src/controllers/crisisController.js');

const response = () => {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
};

beforeEach(() => jest.clearAllMocks());

describe('crisis dashboard data integrity', () => {
  test('returns retryable unavailable instead of fabricated member balances', async () => {
    mockQuery.mockRejectedValueOnce(new Error('database unavailable'));
    const res = response();

    await getCrisisDashboard({}, res);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: false,
      code: 'CRISIS_DATA_UNAVAILABLE',
      data_source: 'unavailable',
    }));
    const payload = res.json.mock.calls[0][0];
    expect(payload).not.toHaveProperty('data.members');
  });
});
