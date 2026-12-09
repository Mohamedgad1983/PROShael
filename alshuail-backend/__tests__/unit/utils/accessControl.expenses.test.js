import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const query = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query }));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn()
  }
}));

const { validateFinancialOperation } = await import('../../../src/utils/accessControl.js');

const userId = 'a4ed9af4-6d4b-4d49-a552-40045e8a1b29';
const expenseId = '2cc52c0e-6942-4d52-a8c7-7550cbf9479c';

describe('expense financial access validation', () => {
  beforeEach(() => {
    query.mockReset();
  });

  test('uses the production users name columns and authorizes the owning super admin', async () => {
    query
      .mockResolvedValueOnce({
        rows: [{
          id: userId,
          role: 'super_admin',
          status: 'active',
          permissions: {},
          full_name: 'مدير النظام'
        }]
      })
      .mockResolvedValueOnce({
        rows: [{ id: expenseId, created_by: userId, approved_by: null, status: 'pending' }]
      })
      .mockResolvedValueOnce({ rows: [{ role: 'super_admin' }] });

    const result = await validateFinancialOperation(userId, 'expense_view', expenseId);

    expect(result.valid).toBe(true);
    expect(query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('COALESCE(full_name_ar, full_name_en) AS full_name'),
      [userId]
    );
    expect(query.mock.calls[0][0]).not.toMatch(/permissions,\s*full_name\s+FROM users/i);
  });

  test('returns RESOURCE_NOT_FOUND for an authenticated super admin and missing expense', async () => {
    query
      .mockResolvedValueOnce({
        rows: [{ id: userId, role: 'super_admin', status: 'active', permissions: {} }]
      })
      .mockResolvedValueOnce({ rows: [] });

    const result = await validateFinancialOperation(userId, 'expense_update', expenseId);

    expect(result).toEqual(expect.objectContaining({
      valid: false,
      code: 'RESOURCE_NOT_FOUND'
    }));
    expect(query).toHaveBeenCalledTimes(2);
  });

  test('still rejects an unprivileged authenticated user before resource access', async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: userId, role: 'member', status: 'active', permissions: {} }]
    });

    const result = await validateFinancialOperation(userId, 'expense_view', expenseId);

    expect(result).toEqual(expect.objectContaining({
      valid: false,
      code: 'INSUFFICIENT_PRIVILEGES'
    }));
    expect(query).toHaveBeenCalledTimes(1);
  });
});
