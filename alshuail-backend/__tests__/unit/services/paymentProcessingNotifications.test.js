import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockSendPush = jest.fn(() => Promise.resolve({ success: true, devicesReached: 1 }));
const mockCreateMemberNotification = jest.fn(() => Promise.resolve({ success: true, deliveredVia: 'push' }));

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  sendPushNotification: mockSendPush,
  createMemberNotification: mockCreateMemberNotification,
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const { PaymentProcessingService } = await import('../../../src/services/paymentProcessingService.js');

const PAYMENT_ID = '11111111-1111-4111-8111-111111111111';
const PAYER_ID = '22222222-2222-4222-8222-222222222222';
const BENEFICIARY_ID = '33333333-3333-4333-8333-333333333333';

const payment = (overrides = {}) => ({
  id: PAYMENT_ID,
  payer_id: PAYER_ID,
  beneficiary_id: PAYER_ID,
  amount: '500.00',
  category: 'subscription',
  payer: { full_name: 'سعد' },
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [] });
});

describe('payment approval notifications', () => {
  test('self payment adds no member row: the payments trigger sends the payer receipt', async () => {
    await PaymentProcessingService.sendApprovalNotification(payment());

    expect(mockSendPush).toHaveBeenCalledWith(PAYER_ID, expect.any(Object), expect.any(Object));
    expect(mockCreateMemberNotification).not.toHaveBeenCalled();
  });

  test('on-behalf payment writes a payment-keyed row for the beneficiary only', async () => {
    await PaymentProcessingService.sendApprovalNotification(payment({ beneficiary_id: BENEFICIARY_ID }));

    expect(mockCreateMemberNotification).toHaveBeenCalledTimes(1);
    expect(mockCreateMemberNotification).toHaveBeenCalledWith(BENEFICIARY_ID, expect.objectContaining({
      title: 'تم استلام دفعة نيابة عنك',
      body: 'سدّد سعد مبلغ 500 ر.س نيابة عنك.',
      type: 'payment_receipt',
      relatedId: PAYMENT_ID,
      data: expect.objectContaining({ payment_id: PAYMENT_ID }),
    }));
  });

  test('beneficiary notification failure never throws', async () => {
    mockCreateMemberNotification.mockRejectedValueOnce(new Error('down'));

    await expect(PaymentProcessingService.sendApprovalNotification(payment({ beneficiary_id: BENEFICIARY_ID })))
      .resolves.toBeUndefined();
  });
});

describe('payment rejection notifications', () => {
  test('writes a payer member row with the reason and no receipt idempotency key', async () => {
    await PaymentProcessingService.sendRejectionNotification(payment({ beneficiary_id: BENEFICIARY_ID }), ' الإيصال غير واضح ');

    expect(mockSendPush).not.toHaveBeenCalled();
    expect(mockCreateMemberNotification).toHaveBeenCalledTimes(1);
    const [memberId, notification] = mockCreateMemberNotification.mock.calls[0];
    expect(memberId).toBe(PAYER_ID);
    expect(notification).toEqual(expect.objectContaining({
      title: 'تم رفض دفعتك',
      body: 'تم رفض دفعتك بمبلغ 500 ر.س. السبب: الإيصال غير واضح',
      relatedId: PAYMENT_ID,
    }));
    expect(notification.data.payment_id).toBeUndefined();
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO notification_logs'), expect.arrayContaining(['sent']));
  });

  test('records a failed audit entry when the member row cannot be written', async () => {
    mockCreateMemberNotification.mockRejectedValueOnce(new Error('down'));

    await PaymentProcessingService.sendRejectionNotification(payment(), null);

    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO notification_logs'), expect.arrayContaining(['failed', 'down']));
  });

  test('updatePaymentStatus pending -> cancelled triggers the rejection row', async () => {
    const row = payment({ status: 'pending', payment_method: 'cash' });
    mockQuery
      .mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [{ ...row, status: 'cancelled' }] })
      .mockResolvedValueOnce({ rows: [{ id: PAYER_ID, full_name: 'سعد' }] })
      .mockResolvedValue({ rows: [] });

    const result = await PaymentProcessingService.updatePaymentStatus(PAYMENT_ID, 'cancelled', { reason: 'مبلغ خاطئ' });
    await new Promise((resolve) => setImmediate(resolve));

    expect(result.success).toBe(true);
    expect(mockCreateMemberNotification).toHaveBeenCalledWith(PAYER_ID, expect.objectContaining({
      body: expect.stringContaining('السبب: مبلغ خاطئ'),
    }));
  });
});
