import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockConfig = {
  initiativeGateway: { enabled: true },
  paymentGateway: {
    enabled: true,
    iosEnabled: true,
    reconciliationEnabled: true,
    provider: 'moyasar',
    currency: 'SAR',
    moyasar: {
      publishableKey: 'pk_test',
      secretKey: 'sk_test',
      webhookSecret: 'whsec_test',
    },
  },
};

jest.unstable_mockModule('../../../src/config/env.js', () => ({ config: mockConfig }));
jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/moyasarService.js', () => ({
  getMoyasarPublicCheckoutConfig: () => ({
    provider: 'moyasar',
    currency: 'SAR',
    publishableKey: 'pk_test',
  }),
  sanitizeMoyasarPaymentEvidence: (payment) => payment,
  isMoyasarEnabledForIos: () => true,
}));
jest.unstable_mockModule('../../../src/services/initiativeGatewayReadiness.js', () => ({
  getInitiativeGatewayOperationalReadiness: jest.fn(),
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const {
  armInitiativeGatewayIntent,
  settleInitiativeGatewayPayment,
  INITIATIVE_GATEWAY_CODES,
} = await import('../../../src/services/initiativeGatewayService.js');

const PAYMENT = '77777777-7777-4777-8777-777777777777';
const DONATION = '88888888-8888-4888-8888-888888888888';
const MEMBER = '33333333-3333-4333-8333-333333333333';
const INITIATIVE = '11111111-1111-4111-8111-111111111111';

const activeInitiative = (overrides = {}) => ({
  id: INITIATIVE,
  status: 'active',
  end_date: null,
  min_contribution: '50.00',
  max_contribution: '50000.00',
  ...overrides,
});

const preparedPayment = (overrides = {}) => ({
  id: PAYMENT,
  payer_id: MEMBER,
  beneficiary_id: MEMBER,
  amount: '50.00',
  category: 'initiative',
  initiative_id: INITIATIVE,
  financing_plan_id: null,
  status: 'pending',
  payment_method: 'moyasar',
  gateway_provider: 'moyasar',
  gateway_payment_id: PAYMENT,
  gateway_status: 'prepared_v2',
  gateway_amount_minor: 5000,
  gateway_currency: 'SAR',
  gateway_protocol_version: 2,
  gateway_submission_started_at: null,
  ...overrides,
});

const submittedPayment = (overrides = {}) => preparedPayment({
  status: 'pending_verification',
  gateway_status: 'submission_started',
  gateway_submission_started_at: '2026-08-30T10:00:00.000Z',
  ...overrides,
});

const paidPayment = (overrides = {}) => submittedPayment({
  status: 'paid',
  gateway_status: 'paid',
  gateway_verified_at: '2026-08-30T10:01:00.000Z',
  ...overrides,
});

const exactDonation = (payment = paidPayment(), overrides = {}) => ({
  id: DONATION,
  payment_id: payment.id,
  initiative_id: payment.initiative_id,
  member_id: payment.payer_id,
  amount: payment.amount,
  payment_method: 'moyasar',
  status: 'confirmed',
  settlement_channel: 'gateway',
  receipt_document_id: null,
  approved_by: null,
  approval_date: null,
  ...overrides,
});

const providerCapture = (overrides = {}) => ({
  id: PAYMENT,
  given_id: PAYMENT,
  amount: 5000,
  currency: 'SAR',
  status: 'paid',
  created_at: '2026-08-30T10:01:00.000Z',
  ...overrides,
});

const readinessDeps = (overrides = {}) => ({
  getOperationalReadiness: jest.fn(() => ({
    ready: true,
    evidence: { initiativeSchemaReady: true, gatewayOperationalReady: true },
  })),
  evaluateRolloutReadiness: jest.fn(() => ({ ready: true })),
  getCheckoutConfig: jest.fn(() => ({ provider: 'moyasar', currency: 'SAR' })),
  getGatewayConfig: jest.fn(() => ({
    currency: 'SAR',
    reconciliationEnabled: true,
    moyasar: { webhookSecret: 'whsec_test' },
  })),
  now: () => new Date('2026-08-30T10:00:00.000Z'),
  ...overrides,
});

function makeArmClient({
  initiative = activeInitiative(),
  payment = preparedPayment(),
  updatedPayment = submittedPayment(),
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
      if (/UPDATE payments/i.test(text)) { return { rows: updatedPayment ? [updatedPayment] : [] }; }
      return { rows: [] };
    }),
    release: jest.fn(),
  };
}

function makeSettlementClient({
  initiative = { id: INITIATIVE },
  payment = submittedPayment(),
  updatedPayment = paidPayment(),
  existingDonation = null,
  insertedDonation = exactDonation(updatedPayment),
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
      if (/SELECT \* FROM initiative_donations/i.test(text)) {
        return { rows: existingDonation ? [existingDonation] : [] };
      }
      if (/UPDATE payments/i.test(text)) { return { rows: updatedPayment ? [updatedPayment] : [] }; }
      if (/INSERT INTO initiative_donations/i.test(text)) {
        if (insertError) { throw insertError; }
        return { rows: insertedDonation ? [insertedDonation] : [] };
      }
      return { rows: [] };
    }),
    release: jest.fn(),
  };
}

const pointerQuery = jest.fn(() => ({ rows: [{ initiative_id: INITIATIVE }] }));

beforeEach(() => {
  jest.clearAllMocks();
  mockConfig.initiativeGateway.enabled = true;
  mockConfig.paymentGateway.currency = 'SAR';
  mockConfig.paymentGateway.reconciliationEnabled = true;
  mockConfig.paymentGateway.moyasar.webhookSecret = 'whsec_test';
});

describe('armInitiativeGatewayIntent', () => {
  test('locks initiative then payment and atomically arms an exact prepared intent', async () => {
    const client = makeArmClient();
    const result = await armInitiativeGatewayIntent({
      paymentId: PAYMENT,
      memberId: MEMBER,
      gatewayPaymentId: PAYMENT,
      protocolVersion: 2,
    }, readinessDeps({ getClient: () => client, query: pointerQuery }));

    expect(result.idempotentReplay).toBe(false);
    expect(result.payment).toMatchObject({
      status: 'pending_verification',
      gateway_status: 'submission_started',
    });
    const initiativeLock = client.calls.findIndex((sql) => /FROM initiatives/i.test(sql));
    const paymentLock = client.calls.findIndex((sql) => /SELECT \* FROM payments/i.test(sql));
    const marker = client.calls.findIndex((sql) => /UPDATE payments/i.test(sql));
    const commit = client.calls.findIndex((sql) => /^\s*COMMIT/i.test(sql));
    expect(initiativeLock).toBeLessThan(paymentLock);
    expect(paymentLock).toBeLessThan(marker);
    expect(marker).toBeLessThan(commit);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('rejects a prepared intent if the initiative closes before the marker', async () => {
    const client = makeArmClient({ initiative: activeInitiative({ status: 'closed' }) });
    await expect(armInitiativeGatewayIntent({
      paymentId: PAYMENT,
      memberId: MEMBER,
      gatewayPaymentId: PAYMENT,
      protocolVersion: 2,
    }, readinessDeps({ getClient: () => client, query: pointerQuery }))).rejects.toMatchObject({
      code: INITIATIVE_GATEWAY_CODES.INITIATIVE_NOT_ACTIVE,
      statusCode: 409,
    });
    expect(client.calls.some((sql) => /UPDATE payments/i.test(sql))).toBe(false);
    expect(client.calls.some((sql) => /^\s*ROLLBACK/i.test(sql))).toBe(true);
  });

  test('replays an already-armed intent even if the initiative later closes', async () => {
    const armed = submittedPayment();
    const client = makeArmClient({
      initiative: activeInitiative({ status: 'closed' }),
      payment: armed,
      updatedPayment: null,
    });
    const result = await armInitiativeGatewayIntent({
      paymentId: PAYMENT,
      memberId: MEMBER,
      gatewayPaymentId: PAYMENT,
      protocolVersion: 2,
    }, readinessDeps({ getClient: () => client, query: pointerQuery }));

    expect(result).toMatchObject({ payment: armed, idempotentReplay: true });
    expect(client.calls.some((sql) => /UPDATE payments/i.test(sql))).toBe(false);
  });

  test('rejects beneficiary-only ownership instead of using the broad shared owner rule', async () => {
    const client = makeArmClient({
      payment: preparedPayment({ payer_id: '44444444-4444-4444-8444-444444444444' }),
    });
    await expect(armInitiativeGatewayIntent({
      paymentId: PAYMENT,
      memberId: MEMBER,
      gatewayPaymentId: PAYMENT,
      protocolVersion: 2,
    }, readinessDeps({ getClient: () => client, query: pointerQuery }))).rejects.toMatchObject({
      code: INITIATIVE_GATEWAY_CODES.PAYMENT_IDENTITY_MISMATCH,
    });
  });
});

describe('settleInitiativeGatewayPayment', () => {
  const settle = (client, overrides = {}, depOverrides = {}) => settleInitiativeGatewayPayment({
    paymentId: PAYMENT,
    gatewayPaymentId: PAYMENT,
    gatewayProvider: 'moyasar',
    gatewayResponse: providerCapture(),
    evidenceSource: 'provider_api',
    ...overrides,
  }, {
    getClient: () => client,
    query: pointerQuery,
    generateId: () => DONATION,
    sanitizeEvidence: (payment) => payment,
    enqueueSettlementNotification: jest.fn().mockResolvedValue({
      notificationId: '99999999-9999-4999-8999-999999999999',
    }),
    enqueueContributorAnnouncement: jest.fn().mockResolvedValue({
      recipientCount: 2,
    }),
    ...depOverrides,
  });

  test('updates payment then inserts exactly one donation before the same commit', async () => {
    const client = makeSettlementClient();
    const enqueueSettlementNotification = jest.fn((transactionClient, event) => {
      expect(transactionClient).toBe(client);
      expect(event).toEqual(expect.objectContaining({
        payment: expect.objectContaining({ id: PAYMENT, status: 'paid' }),
        donation: expect.objectContaining({ id: DONATION, payment_id: PAYMENT }),
        evidenceSource: 'provider_api',
      }));
      client.calls.push('INSERT INTO notification_outbox');
    });
    const result = await settle(client, {}, { enqueueSettlementNotification });

    expect(result.idempotentReplay).toBe(false);
    expect(result.payment.status).toBe('paid');
    expect(result.donation).toMatchObject({
      payment_id: PAYMENT,
      settlement_channel: 'gateway',
      status: 'confirmed',
      approved_by: null,
      receipt_document_id: null,
    });
    const initiativeLock = client.calls.findIndex((sql) => /FROM initiatives/i.test(sql));
    const paymentLock = client.calls.findIndex((sql) => /SELECT \* FROM payments/i.test(sql));
    const paymentUpdate = client.calls.findIndex((sql) => /UPDATE payments/i.test(sql));
    const donationInsert = client.calls.findIndex((sql) => /INSERT INTO initiative_donations/i.test(sql));
    const donationInsertSql = client.calls[donationInsert];
    const outboxInsert = client.calls.findIndex((sql) => /INSERT INTO notification_outbox/i.test(sql));
    const commit = client.calls.findIndex((sql) => /^\s*COMMIT/i.test(sql));
    expect(initiativeLock).toBeLessThan(paymentLock);
    expect(paymentLock).toBeLessThan(paymentUpdate);
    expect(paymentUpdate).toBeLessThan(donationInsert);
    expect(donationInsert).toBeLessThan(outboxInsert);
    expect(outboxInsert).toBeLessThan(commit);
    expect(donationInsertSql).not.toMatch(/\breceipt_path\b/i);
    expect(donationInsertSql).not.toMatch(/\bupdated_at\b/i);
    expect(donationInsertSql).toMatch(/\breceipt_url\b/i);
    expect(donationInsertSql).toMatch(/\breceipt_document_id\b/i);
    expect(enqueueSettlementNotification).toHaveBeenCalledTimes(1);
  });

  test('does not revalidate mutable initiative state after submission has started', async () => {
    const client = makeSettlementClient({ initiative: { id: INITIATIVE, status: 'closed' } });
    await expect(settle(client)).resolves.toMatchObject({
      payment: expect.objectContaining({ status: 'paid' }),
    });
  });

  test('does not make a committed payment look failed when the public thank-you queue is unavailable', async () => {
    const client = makeSettlementClient();
    const result = await settle(client, {}, {
      enqueueContributorAnnouncement: jest.fn().mockRejectedValue(new Error('temporary notification failure')),
    });

    expect(result).toMatchObject({
      payment: expect.objectContaining({ status: 'paid' }),
      donation: expect.objectContaining({ status: 'confirmed' }),
      idempotentReplay: false,
    });
    expect(client.calls.some((sql) => /^\s*COMMIT/i.test(sql))).toBe(true);
  });

  test('replays an exact paid payment/donation pair without another write', async () => {
    const payment = paidPayment();
    const donation = exactDonation(payment);
    const client = makeSettlementClient({
      payment,
      updatedPayment: null,
      existingDonation: donation,
      insertedDonation: null,
    });
    const enqueueSettlementNotification = jest.fn().mockResolvedValue({ inboxCreated: false });
    const result = await settle(client, {}, { enqueueSettlementNotification });

    expect(result).toEqual({ payment, donation, idempotentReplay: true });
    expect(client.calls.some((sql) => /UPDATE payments/i.test(sql))).toBe(false);
    expect(client.calls.some((sql) => /INSERT INTO initiative_donations/i.test(sql))).toBe(false);
    expect(enqueueSettlementNotification).toHaveBeenCalledTimes(1);
  });

  test('rejects a paid replay whose donation identity is not exact', async () => {
    const payment = paidPayment();
    const client = makeSettlementClient({
      payment,
      existingDonation: exactDonation(payment, { amount: '49.00' }),
    });
    await expect(settle(client)).rejects.toMatchObject({
      code: INITIATIVE_GATEWAY_CODES.DONATION_EVIDENCE_MISMATCH,
      statusCode: 409,
    });
  });

  test('rejects capture before the atomic submission marker', async () => {
    const client = makeSettlementClient({ payment: preparedPayment() });
    await expect(settle(client)).rejects.toMatchObject({
      code: INITIATIVE_GATEWAY_CODES.SUBMISSION_NOT_STARTED,
      statusCode: 409,
    });
    expect(client.calls.some((sql) => /UPDATE payments/i.test(sql))).toBe(false);
  });

  test('rejects provider amount/currency/identity evidence before financial writes', async () => {
    for (const gatewayResponse of [
      providerCapture({ amount: 4900 }),
      providerCapture({ currency: 'KWD' }),
      providerCapture({ id: '99999999-9999-4999-8999-999999999999' }),
      providerCapture({ status: 'captured', captured: 4999 }),
    ]) {
      const client = makeSettlementClient();
      await expect(settle(client, { gatewayResponse })).rejects.toMatchObject({
        code: INITIATIVE_GATEWAY_CODES.PROVIDER_CAPTURE_INVALID,
        statusCode: 409,
      });
      expect(client.calls.some((sql) => /UPDATE payments/i.test(sql))).toBe(false);
    }
  });

  test('rolls back and stays retryable if donation insertion has a transient serialization failure', async () => {
    const client = makeSettlementClient({ insertError: Object.assign(new Error('retry transaction'), { code: '40001' }) });
    await expect(settle(client)).rejects.toMatchObject({ code: '40001' });
    const update = client.calls.findIndex((sql) => /UPDATE payments/i.test(sql));
    const rollback = client.calls.findIndex((sql) => /^\s*ROLLBACK/i.test(sql));
    expect(update).toBeGreaterThan(-1);
    expect(rollback).toBeGreaterThan(update);
    expect(client.calls.some((sql) => /^\s*COMMIT/i.test(sql))).toBe(false);
  });

  test('turns a deterministic uncreditable exact capture into a refund obligation without a donation', async () => {
    const client = makeSettlementClient({
      insertError: Object.assign(new Error('donation invariant failed'), { code: '23514' }),
    });
    const pendingRefund = submittedPayment({
      status: 'pending_refund',
      gateway_status: 'paid',
      gateway_verified_at: '2026-08-30T10:02:00.000Z',
      gateway_failure_reason: 'INITIATIVE_CAPTURE_UNCREDITED',
    });
    const runQuery = jest.fn((sql) => {
      if (/SELECT initiative_id/i.test(String(sql))) {
        return { rows: [{ initiative_id: INITIATIVE }] };
      }
      if (/UPDATE payments/i.test(String(sql))) {
        return { rows: [pendingRefund] };
      }
      return { rows: [] };
    });

    const result = await settle(client, {}, { query: runQuery });

    expect(result).toEqual({
      payment: pendingRefund,
      donation: null,
      idempotentReplay: false,
      captureUncredited: true,
    });
    expect(runQuery.mock.calls[1][0]).toContain("gateway_failure_reason = 'INITIATIVE_CAPTURE_UNCREDITED'");
    expect(runQuery.mock.calls[1][0]).toContain("status = 'pending_refund'");
    expect(client.calls.some((sql) => /^\s*ROLLBACK/i.test(sql))).toBe(true);
    expect(client.calls.some((sql) => /^\s*COMMIT/i.test(sql))).toBe(false);
  });
});
