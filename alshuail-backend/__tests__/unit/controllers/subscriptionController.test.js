/**
 * Subscription Controller Unit Tests
 * Current controller implementation uses direct PostgreSQL queries and
 * explicit transactions for payment recording.
 */

import { jest, describe, test, expect, beforeEach } from '@jest/globals';

const mockQuery = jest.fn();
const mockClient = {
  query: jest.fn(),
  release: jest.fn()
};
const mockGetClient = jest.fn(async () => mockClient);
const MEMBER_ID = '11111111-1111-4111-8111-111111111111';

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient
}));

const mockCreateMemberNotification = jest.fn(() => Promise.resolve({ success: true }));
jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  createMemberNotification: mockCreateMemberNotification
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: {
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn()
  }
}));

const {
  getSubscriptionPlans,
  getMemberSubscription,
  getPaymentHistory,
  getAllSubscriptions,
  getSubscriptionStats,
  getOverdueMembers,
  recordPayment,
  sendPaymentReminder
} = await import('../../../src/controllers/subscriptionController.js');

const createMockRequest = (overrides = {}) => ({
  user: { id: 'admin-1', user_id: 'admin-user', member_id: MEMBER_ID, phone: '0500000000', role: 'admin' },
  query: {},
  body: {},
  params: {},
  ...overrides
});

const createMockResponse = () => {
  const res = {
    status: jest.fn(() => res),
    json: jest.fn(() => res)
  };
  return res;
};

describe('Subscription Controller Unit Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQuery.mockReset();
    mockClient.query.mockReset();
    mockClient.release.mockClear();
    mockGetClient.mockClear();
    mockQuery.mockResolvedValue({ rows: [] });
    mockClient.query.mockResolvedValue({ rows: [] });
  });

  describe('getSubscriptionPlans()', () => {
    test('returns active plans ordered by amount', async () => {
      const plans = [
        { id: 1, name: 'Basic', is_active: true, base_amount: 50 },
        { id: 2, name: 'Premium', is_active: true, base_amount: 100 }
      ];
      mockQuery.mockResolvedValueOnce({ rows: plans });

      const res = createMockResponse();
      await getSubscriptionPlans(createMockRequest(), res);

      expect(mockQuery).toHaveBeenCalledWith(
        'SELECT * FROM subscription_plans WHERE is_active = $1 ORDER BY base_amount ASC',
        [true]
      );
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        plans
      });
    });

    test('returns 500 when plans query fails', async () => {
      mockQuery.mockRejectedValueOnce(new Error('plans failed'));

      const res = createMockResponse();
      await getSubscriptionPlans(createMockRequest(), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: 'plans failed'
      }));
    });
  });

  describe('getMemberSubscription()', () => {
    test('uses member current_balance and beneficiary payments to build subscription summary', async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [{ id: MEMBER_ID, phone: '0500000000', current_balance: '700', full_name_ar: 'محمد' }]
        })
        .mockResolvedValueOnce({
          rows: [{ total_paid: '600', payment_count: '2', last_payment_date: '2026-01-15' }]
        })
        .mockResolvedValueOnce({
          rows: [{ plan_name: 'اشتراك سنوي', next_payment_due: '2026-02-01' }]
        });

      const res = createMockResponse();
      await getMemberSubscription(createMockRequest(), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: true,
        subscription: expect.objectContaining({
          id: MEMBER_ID,
          current_balance: '700',
          total_paid: '700',
          amount_due: '2300',
          plan_name: 'اشتراك سنوي'
        })
      }));
    });

    test('caps legacy balances at 3,000 SAR and 60 months', async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [{ id: MEMBER_ID, current_balance: '15000', full_name_ar: 'محمد' }]
        })
        .mockResolvedValueOnce({
          rows: [{ total_paid: '15000', payment_count: '1', last_payment_date: '2025-01-01' }]
        })
        .mockResolvedValueOnce({ rows: [{}] });

      const res = createMockResponse();
      await getMemberSubscription(createMockRequest(), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        subscription: expect.objectContaining({
          current_balance: '3000',
          total_paid: '3000',
          total_required: '3000',
          months_paid_ahead: 60,
          amount_due: '0'
        })
      }));
    });

    test('returns 401 when no member id is available', async () => {
      const res = createMockResponse();
      await getMemberSubscription(createMockRequest({ user: {} }), res);

      expect(mockQuery).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
    });
  });

  describe('getPaymentHistory()', () => {
    test('returns payment history using beneficiary_id strategy', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ count: '1' }] })
        .mockResolvedValueOnce({
          rows: [{
            id: 'payment-1',
            amount: '50',
            payment_date: '2026-01-01',
            status: 'approved',
            subscription_year: 2026,
            receipt_number: 'R-1',
            notes_ar: 'دفعة اشتراك',
            payment_method: 'cash'
          }]
        });

      const res = createMockResponse();
      await getPaymentHistory(createMockRequest({ query: { page: '1', limit: '10' } }), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: true,
        total: 1,
        page: 1,
        limit: 10,
        payments: [expect.objectContaining({
          id: 'payment-1',
          amount: 50,
          payment_date: '2026-01-01'
        })]
      }));
    });
  });

  describe('getAllSubscriptions()', () => {
    test('returns paginated subscriptions with payment balance overrides and stats', async () => {
      const subscriptions = [{
        member_id: 'member-1', member_name: 'محمد', current_balance: 15000,
        member_current_balance: '250', status: 'overdue'
      }];
      mockQuery
        .mockResolvedValueOnce({ rows: subscriptions })
        .mockResolvedValueOnce({
          rows: [{ member_current_balance: '3000' }, { member_current_balance: '250' }]
        });

      const res = createMockResponse();
      await getAllSubscriptions(createMockRequest({
        query: { page: '1', limit: '20', status: 'overdue', search: 'محمد' }
      }), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: true,
        total: 1,
        subscriptions: [expect.objectContaining({
          member_id: 'member-1',
          current_balance: 250
        })],
        stats: {
          total_members: 2,
          active: 1,
          overdue: 1
        }
      }));
    });
  });

  describe('getSubscriptionStats()', () => {
    test('calculates dashboard stats from subscription overview rows', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { member_current_balance: '3000' },
          { member_current_balance: '100' },
          { member_current_balance: '50' }
        ]
      });

      const res = createMockResponse();
      await getSubscriptionStats(createMockRequest(), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: true,
        total_members: 3,
        active: 1,
        overdue: 2,
        monthly_revenue: 150,
        overdue_amount: 5850,
        avg_months_ahead: 21
      }));
    });
  });

  describe('getOverdueMembers()', () => {
    test('returns overdue members and total due', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { member_id: 'member-1', member_current_balance: '2900' },
          { member_id: 'member-2', member_current_balance: '2950' }
        ]
      });

      const res = createMockResponse();
      await getOverdueMembers(createMockRequest(), res);

      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining('COALESCE(m.current_balance, 0) < $1'),
        [3000]
      );
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        overdue_members: [
          expect.objectContaining({ member_id: 'member-1', amount_due: 100 }),
          expect.objectContaining({ member_id: 'member-2', amount_due: 50 })
        ],
        total_due: 150
      });
    });
  });

  describe('recordPayment()', () => {
    test('rejects missing beneficiary/member payment fields', async () => {
      const res = createMockResponse();

      await recordPayment(createMockRequest({ body: { amount: 50, months: 1 } }), res);

      expect(mockQuery).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        message: 'البيانات المطلوبة: member_id أو beneficiary_id, amount, months'
      }));
    });

    test('rejects payments below the minimum amount', async () => {
      const res = createMockResponse();

      await recordPayment(createMockRequest({
        body: { member_id: 'member-1', amount: 25, months: 1 }
      }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        message: 'الحد الأدنى للدفع 50 ريال'
      }));
    });

    test('returns 404 when the beneficiary subscription is missing', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });

      const res = createMockResponse();
      await recordPayment(createMockRequest({
        body: { member_id: 'member-1', amount: 50, months: 1 }
      }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        message: 'لم يتم العثور على اشتراك للعضو المستفيد'
      }));
    });

    test('records a payment in a transaction and updates subscription/member balance', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ id: 'sub-1', member_id: 'member-2', current_balance: 100 }] })
        .mockResolvedValueOnce({ rows: [{ user_id: 'beneficiary-user', full_name: 'المستفيد' }] })
        .mockResolvedValueOnce({ rows: [{ user_id: 'payer-user', full_name: 'الدافع' }] });

      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [{ current_balance: '100' }] }) // member lock
        .mockResolvedValueOnce({ rows: [{ id: 'payment-1' }] }) // insert payment
        .mockResolvedValueOnce({ rows: [] }) // update subscription
        .mockResolvedValueOnce({ rows: [] }) // update member balance
        .mockResolvedValue({ rows: [] }); // subscription sync + COMMIT

      const res = createMockResponse();
      await recordPayment(createMockRequest({
        user: { id: 'admin-1', user_id: 'admin-user' },
        body: {
          payer_id: 'member-1',
          beneficiary_id: 'member-2',
          amount: 150,
          months: 3,
          payment_method: 'cash',
          notes: 'اختبار'
        }
      }), res);

      expect(mockGetClient).toHaveBeenCalled();
      expect(mockClient.query).toHaveBeenNthCalledWith(1, 'BEGIN');
      expect(mockClient.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO payments'), expect.arrayContaining([
        'sub-1',
        'member-1',
        'member-2',
        true,
        150,
        3
      ]));
      expect(mockClient.query).toHaveBeenCalledWith(expect.stringContaining('UPDATE subscriptions SET'), expect.arrayContaining([
        250,
        5
      ]));
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE members'),
        [250, 3000, 'member-2']
      );
      expect(mockClient.query).toHaveBeenLastCalledWith('COMMIT');
      expect(mockClient.release).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: true,
        new_balance: 250,
        months_ahead: 5,
        payment_id: 'payment-1',
        is_on_behalf: true
      }));
      expect(mockClient.query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO notifications')))
        .toBe(false);
      expect(mockCreateMemberNotification).toHaveBeenCalledWith('member-2', expect.objectContaining({
        title: 'تم استلام دفعة نيابة عنك',
        body: 'تم تسجيل دفعة اشتراك بمبلغ 150 ر.س من الدافع نيابة عنك. شكراً لك!',
        type: 'subscription_payment_confirmed',
        relatedId: 'payment-1',
        data: expect.objectContaining({ payment_id: 'payment-1', on_behalf: true })
      }));
    });

    test('a failing member notification does not fail a committed payment', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ id: 'sub-1', member_id: 'member-1', current_balance: 0 }] })
        .mockResolvedValueOnce({ rows: [{ user_id: null, full_name: 'محمد' }] });
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [{ current_balance: '0' }] }) // member lock
        .mockResolvedValueOnce({ rows: [{ id: 'payment-2' }] }) // insert payment
        .mockResolvedValue({ rows: [] });
      mockCreateMemberNotification.mockRejectedValueOnce(new Error('notify down'));

      const res = createMockResponse();
      await recordPayment(createMockRequest({
        body: { member_id: 'member-1', amount: 50, months: 1, payment_method: 'cash' }
      }), res);
      await new Promise((resolve) => setImmediate(resolve));

      expect(res.status).not.toHaveBeenCalled();
      expect(mockCreateMemberNotification).toHaveBeenCalledWith('member-1', expect.objectContaining({
        title: 'تم استلام دفعتك',
        body: 'تم تسجيل دفعة اشتراك بمبلغ 50 ر.س. شكراً لك!'
      }));
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, payment_id: 'payment-2' }));
    });

    test('rejects a payment that would exceed the 3,000 SAR cap', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ id: 'sub-1', member_id: 'member-1', current_balance: 2950 }] })
        .mockResolvedValueOnce({
          rows: [{ user_id: 'beneficiary-user', full_name: 'محمد', current_balance: 2950 }]
        });

      const res = createMockResponse();
      await recordPayment(createMockRequest({
        body: { member_id: 'member-1', amount: 100, months: 2 }
      }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(mockGetClient).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        current_balance: 2950,
        remaining_balance: 50,
        maximum_balance: 3000
      }));
    });

    test('rolls back and returns 500 when the transaction fails', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ id: 'sub-1', member_id: 'member-1', current_balance: 0 }] })
        .mockResolvedValueOnce({ rows: [{ user_id: 'beneficiary-user', full_name: 'محمد' }] });

      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockRejectedValueOnce(new Error('insert failed'))
        .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

      const res = createMockResponse();
      await recordPayment(createMockRequest({
        body: { member_id: 'member-1', amount: 50, months: 1 }
      }), res);

      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.release).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe('sendPaymentReminder()', () => {
    test('requires explicit members or send_to_all', async () => {
      const res = createMockResponse();

      await sendPaymentReminder(createMockRequest({ body: {} }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        message: 'يجب تحديد member_ids أو send_to_all'
      }));
    });

    test('returns success with zero sent when no targets are found', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });

      const res = createMockResponse();
      await sendPaymentReminder(createMockRequest({ body: { send_to_all: true } }), res);

      expect(res.json).toHaveBeenCalledWith({
        success: true,
        sent: 0,
        failed: 0,
        message: 'لا يوجد أعضاء للإرسال إليهم'
      });
    });

    test('delivers member-owned reminders even without a linked user account', async () => {
      mockQuery
        .mockResolvedValueOnce({
          rows: [
            { id: 'member-1', user_id: 'user-1', full_name: 'محمد', phone: '0500000000' },
            { id: 'member-2', user_id: null, full_name: 'أحمد', phone: '0500000001' }
          ]
        })
        .mockResolvedValueOnce({ rows: [] });

      const res = createMockResponse();
      await sendPaymentReminder(createMockRequest({
        body: { member_ids: ['member-1', 'member-2'] },
        query: { verbose: 'true' }
      }), res);

      expect(mockQuery).toHaveBeenNthCalledWith(1, 'SELECT id, user_id, full_name, phone FROM members WHERE id = ANY($1)', [['member-1', 'member-2']]);
      expect(mockQuery).toHaveBeenNthCalledWith(2, expect.stringContaining('INSERT INTO notifications'), expect.any(Array));
      expect(mockQuery.mock.calls[2][1].slice(0, 2)).toEqual(['member-2', null]);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: true,
        sent: 2,
        failed: 0,
        details: expect.arrayContaining([
          expect.objectContaining({ member_id: 'member-1', status: 'sent' }),
          expect.objectContaining({ member_id: 'member-2', status: 'sent' })
        ])
      }));
    });
  });
});
