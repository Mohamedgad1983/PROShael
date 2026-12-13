import { expect, test } from '@jest/globals';
import {
  assessTayseerSubscriptions,
  quoteTayseerPurchase,
  tayseerRepaymentStatus,
  validateTayseerSchedule,
} from '../../../src/services/tayseerPolicy.js';

test('charges the fee once using the whole purchase amount', () => {
  expect(quoteTayseerPurchase(500_000)).toEqual({
    purchaseAmount: 500_000, serviceFee: 50_000, total: 550_000,
  });
  expect(quoteTayseerPurchase(500_001).serviceFee).toBe(70_000);
  expect(quoteTayseerPurchase(1_000_000).total).toBe(1_070_000);
  expect(() => quoteTayseerPurchase(1_000_001)).toThrow(RangeError);
});

test('requires an approved schedule to balance and fit the calendar limit', () => {
  const schedule = {
    contractDate: '2026-01-31',
    total: 550_000,
    installments: [{ dueDate: '2026-11-30', amount: 550_000 }],
  };
  expect(() => validateTayseerSchedule(schedule)).not.toThrow();
  expect(() => validateTayseerSchedule({ ...schedule, total: 550_001 })).toThrow(RangeError);
  expect(() => validateTayseerSchedule({
    ...schedule, installments: [{ dueDate: '2026-12-01', amount: 550_000 }],
  })).toThrow(RangeError);
});

test('defaults an unpaid balance after a full calendar month and completes after full payment', () => {
  const installment = { dueDate: '2026-01-31', amount: 10_000, paid: 9_999 };
  expect(tayseerRepaymentStatus([installment], '2026-01-31')).toBe('repaying');
  expect(tayseerRepaymentStatus([installment], '2026-02-28')).toBe('late');
  expect(tayseerRepaymentStatus([installment], '2026-03-01')).toBe('defaulted');
  expect(tayseerRepaymentStatus([{ ...installment, paid: 10_000 }], '2026-03-01')).toBe('completed');
});

test('flags subscriptions below the configured threshold for exception review', () => {
  expect(assessTayseerSubscriptions(299_999)).toEqual({
    requiresException: true,
    warning: expect.any(String),
  });
  expect(assessTayseerSubscriptions(300_000)).toEqual({
    requiresException: false,
    warning: null,
  });
});
