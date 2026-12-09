import { describe, expect, test } from '@jest/globals';
import {
  SUBSCRIPTION_POLICY,
  clampSubscriptionBalance,
  remainingSubscriptionBalance,
  subscriptionMonthsFromBalance,
  subscriptionStatusFromBalance
} from '../../../src/constants/subscriptionPolicy.js';

describe('2021-2025 subscription policy', () => {
  test('defines exactly five years, 60 months, and SAR 3,000', () => {
    expect(SUBSCRIPTION_POLICY).toEqual(expect.objectContaining({
      START_YEAR: 2021,
      END_YEAR: 2025,
      MONTHLY_FEE: 50,
      ANNUAL_FEE: 600,
      MAX_MONTHS: 60,
      MAX_BALANCE: 3000
    }));
  });

  test.each([
    [null, 0],
    [-50, 0],
    [1250, 1250],
    [3000, 3000],
    [15000, 3000]
  ])('clamps balance %p to %p', (input, expected) => {
    expect(clampSubscriptionBalance(input)).toBe(expected);
  });

  test('never exposes more than 60 months', () => {
    expect(subscriptionMonthsFromBalance(15000)).toBe(60);
    expect(subscriptionMonthsFromBalance(2950)).toBe(59);
  });

  test('calculates remaining balance and compliance at the fixed ceiling', () => {
    expect(remainingSubscriptionBalance(2950)).toBe(50);
    expect(remainingSubscriptionBalance(15000)).toBe(0);
    expect(subscriptionStatusFromBalance(2950)).toBe('overdue');
    expect(subscriptionStatusFromBalance(3000)).toBe('active');
  });
});
