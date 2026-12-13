import { beforeEach, describe, expect, jest, test } from '@jest/globals';

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/moyasarService.js', () => ({
  sanitizeMoyasarPaymentEvidence: (payment) => payment,
}));

const { reverseSettledInitiativePayment } = await import(
  '../../../src/services/initiativeGatewayReversalService.js'
);

const PAYMENT = '77777777-7777-4777-8777-777777777777';
const DONATION = '88888888-8888-4888-8888-888888888888';
const REVERSAL = '99999999-9999-4999-8999-999999999999';
const MEMBER = '33333333-3333-4333-8333-333333333333';
const INITIATIVE = '11111111-1111-4111-8111-111111111111';

const paidPayment = (overrides = {}) => ({
  id: PAYMENT,
  payer_id: MEMBER,
  beneficiary_id: MEMBER,
  amount: '50.00',
  category: 'initiative',
  initiative_id: INITIATIVE,
  financing_plan_id: null,
  status: 'paid',
  gateway_provider: 'moyasar',
  gateway_payment_id: PAYMENT,
  gateway_status: 'paid',
  gateway_amount_minor: 5000,
  gateway_currency: 'SAR',
  gateway_verified_at: '2026-08-30T10:00:00.000Z',
  ...overrides,
});

const donation = (overrides = {}) => ({
  id: DONATION,
  payment_id: PAYMENT,
  initiative_id: INITIATIVE,
  member_id: MEMBER,
  amount: '50.00',
  payment_method: 'moyasar',
  status: 'confirmed',
  settlement_channel: 'gateway',
  ...overrides,
});

const refundEvidence = (overrides = {}) => ({
  id: PAYMENT,
  given_id: PAYMENT,
  amount: 5000,
  currency: 'SAR',
  status: 'refunded',
  refunded: 5000,
  refunded_at: '2026-08-30T10:02:00.000Z',
  ...overrides,
});

const voidEvidence = (overrides = {}) => ({
  id: PAYMENT,
  given_id: PAYMENT,
  amount: 5000,
  currency: 'SAR',
  status: 'voided',
  captured: 5000,
  voided_at: '2026-08-30T10:02:00.000Z',
  ...overrides,
});

const storedReversal = (overrides = {}) => ({
  id: REVERSAL,
  donation_id: DONATION,
  payment_id: PAYMENT,
  initiative_id: INITIATIVE,
  member_id: MEMBER,
  reversal_kind: 'refund',
  target_payment_status: 'refunded',
  gateway_provider: 'moyasar',
  gateway_payment_id: PAYMENT,
  provider_status: 'refunded',
  amount_minor: 5000,
  currency: 'SAR',
  ...overrides,
});

function makeClient({
  initiative = { id: INITIATIVE },
  payment = paidPayment(),
  gatewayDonation = donation(),
  existingReversal = null,
  insertedReversal = storedReversal(),
  updatedPayment = paidPayment({
    status: 'refunded',
    gateway_status: 'refunded',
    gateway_failure_reason: 'INITIATIVE_PROVIDER_FULL_REFUND',
  }),
  insertError = null,
} = {}) {
  const calls = [];
  return {
    calls,
    query: jest.fn((sql) => {
      const text = String(sql);
      calls.push(text);
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(text)) { return { rows: [] }; }
      if (/FROM initiatives/i.test(text)) { return { rows: initiative ? [initiative] : [] }; }
      if (/SELECT \* FROM payments/i.test(text)) { return { rows: payment ? [payment] : [] }; }
      if (/FROM initiative_donations WHERE/i.test(text)) {
        return { rows: gatewayDonation ? [gatewayDonation] : [] };
      }
      if (/SELECT \* FROM initiative_donation_reversals/i.test(text)) {
        return { rows: existingReversal ? [existingReversal] : [] };
      }
      if (/INSERT INTO initiative_donation_reversals/i.test(text)) {
        if (insertError) { throw insertError; }
        return { rows: insertedReversal ? [insertedReversal] : [] };
      }
      if (/UPDATE payments/i.test(text)) { return { rows: updatedPayment ? [updatedPayment] : [] }; }
      return { rows: [] };
    }),
    release: jest.fn(),
  };
}

const pointerQuery = jest.fn(() => ({ rows: [{ initiative_id: INITIATIVE }] }));

const reverse = (client, overrides = {}) => reverseSettledInitiativePayment({
  paymentId: PAYMENT,
  gatewayPaymentId: PAYMENT,
  gatewayProvider: 'moyasar',
  gatewayResponse: refundEvidence(),
  evidenceSource: 'reconciliation',
  ...overrides,
}, {
  getClient: () => client,
  query: pointerQuery,
  sanitizeEvidence: (payment) => payment,
  generateId: () => REVERSAL,
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('reverseSettledInitiativePayment', () => {
  test('locks initiative -> payment -> donation, appends reversal, then terminalizes payment', async () => {
    const client = makeClient();
    const result = await reverse(client);

    expect(result).toMatchObject({
      idempotentReplay: false,
      payment: { status: 'refunded', gateway_status: 'refunded' },
      donation: { id: DONATION, status: 'confirmed' },
      reversal: {
        payment_id: PAYMENT,
        donation_id: DONATION,
        reversal_kind: 'refund',
      },
    });
    const initiativeLock = client.calls.findIndex((sql) => /FROM initiatives/i.test(sql));
    const paymentLock = client.calls.findIndex((sql) => /SELECT \* FROM payments/i.test(sql));
    const donationLock = client.calls.findIndex((sql) => /FROM initiative_donations WHERE/i.test(sql));
    const reversalInsert = client.calls.findIndex((sql) => /INSERT INTO initiative_donation_reversals/i.test(sql));
    const paymentUpdate = client.calls.findIndex((sql) => /UPDATE payments/i.test(sql));
    const commit = client.calls.findIndex((sql) => /^\s*COMMIT/i.test(sql));
    expect(initiativeLock).toBeLessThan(paymentLock);
    expect(paymentLock).toBeLessThan(donationLock);
    expect(donationLock).toBeLessThan(reversalInsert);
    expect(reversalInsert).toBeLessThan(paymentUpdate);
    expect(paymentUpdate).toBeLessThan(commit);
    expect(client.calls.some((sql) => /UPDATE initiative_donations/i.test(sql))).toBe(false);
    expect(client.calls.some((sql) => /DELETE FROM initiative_donations/i.test(sql))).toBe(false);
  });

  test('supports exact full captured void evidence and maps it to cancelled', async () => {
    const reversal = storedReversal({
      reversal_kind: 'void',
      target_payment_status: 'cancelled',
      provider_status: 'voided',
    });
    const client = makeClient({
      insertedReversal: reversal,
      updatedPayment: paidPayment({
        status: 'cancelled',
        gateway_status: 'voided',
        gateway_failure_reason: 'INITIATIVE_PROVIDER_FULL_VOID',
      }),
    });
    const result = await reverse(client, { gatewayResponse: voidEvidence() });

    expect(result).toMatchObject({
      payment: { status: 'cancelled', gateway_status: 'voided' },
      reversal: { reversal_kind: 'void', target_payment_status: 'cancelled' },
    });
  });

  test('returns an exact stored reversal as a read-only replay', async () => {
    const payment = paidPayment({ status: 'refunded', gateway_status: 'refunded' });
    const existingReversal = storedReversal();
    const client = makeClient({
      payment,
      existingReversal,
      insertedReversal: null,
      updatedPayment: null,
    });
    const result = await reverse(client);

    expect(result).toEqual({
      payment,
      donation: expect.objectContaining({ id: DONATION }),
      reversal: existingReversal,
      idempotentReplay: true,
    });
    expect(client.calls.some((sql) => /INSERT INTO initiative_donation_reversals/i.test(sql))).toBe(false);
    expect(client.calls.some((sql) => /UPDATE payments/i.test(sql))).toBe(false);
  });

  test('marks partial or untimestamped terminal evidence for financial review before DB access', async () => {
    for (const gatewayResponse of [
      refundEvidence({ refunded: 4999 }),
      refundEvidence({ refunded_at: null }),
      voidEvidence({ captured: 4999 }),
      voidEvidence({ voided_at: null }),
    ]) {
      const client = makeClient();
      await expect(reverse(client, { gatewayResponse })).rejects.toMatchObject({
        reviewRequired: true,
        statusCode: 409,
      });
      expect(client.query).not.toHaveBeenCalled();
    }
  });

  test('rejects provider identity, amount and currency mismatch before financial writes', async () => {
    for (const gatewayResponse of [
      refundEvidence({ id: '66666666-6666-4666-8666-666666666666' }),
      refundEvidence({ amount: 4900, refunded: 4900 }),
      refundEvidence({ currency: 'KWD' }),
    ]) {
      const client = makeClient();
      await expect(reverse(client, { gatewayResponse })).rejects.toMatchObject({ statusCode: 409 });
      expect(client.calls.some((sql) => /INSERT INTO initiative_donation_reversals/i.test(sql))).toBe(false);
      expect(client.calls.some((sql) => /UPDATE payments/i.test(sql))).toBe(false);
    }
  });

  test('rejects a mismatched original donation without inserting a reversal', async () => {
    const client = makeClient({ gatewayDonation: donation({ member_id: 'other-member' }) });
    await expect(reverse(client)).rejects.toMatchObject({
      code: 'INITIATIVE_REVERSAL_DONATION_MISMATCH',
    });
    expect(client.calls.some((sql) => /INSERT INTO initiative_donation_reversals/i.test(sql))).toBe(false);
  });

  test('rolls back if the immutable reversal insert fails', async () => {
    const client = makeClient({
      insertError: Object.assign(new Error('reversal insert failed'), { code: '23514' }),
    });
    await expect(reverse(client)).rejects.toMatchObject({ code: '23514' });
    expect(client.calls.some((sql) => /^\s*ROLLBACK/i.test(sql))).toBe(true);
    expect(client.calls.some((sql) => /UPDATE payments/i.test(sql))).toBe(false);
    expect(client.calls.some((sql) => /^\s*COMMIT/i.test(sql))).toBe(false);
  });
});
