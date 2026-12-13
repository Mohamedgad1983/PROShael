import { beforeEach, describe, expect, jest, test } from '@jest/globals';

// The controller is the HTTP edge: it enforces the member-only contract, rejects
// identity overrides, gates protocol/amount shape, and returns only client-safe
// fields. The service and the public checkout config are mocked so we can assert
// exactly what the edge does (and does not leak).
const mockCreateInitiativeGatewayIntent = jest.fn();

jest.unstable_mockModule('../../../src/services/initiativeGatewayService.js', () => ({
  GATEWAY_PROTOCOL_VERSION: 2,
  createInitiativeGatewayIntent: mockCreateInitiativeGatewayIntent,
}));

jest.unstable_mockModule('../../../src/services/moyasarService.js', () => ({
  getMoyasarPublicCheckoutConfig: () => ({
    provider: 'moyasar',
    publishableKey: 'pk_test_visible',
    currency: 'SAR',
  }),
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { error: jest.fn() },
}));

const { createInitiativeGatewaySession, requireExactMember } = await import(
  '../../../src/controllers/initiativeGatewayController.js'
);

const makeResponse = () => {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
};

const makeReq = (overrides = {}) => ({
  params: { initiativeId: 'init-1' },
  user: { id: 'member-1', role: 'member' },
  body: { protocol_version: 2, amount_minor: 5000 },
  ...overrides,
});

const serviceError = (code, statusCode, message = 'msg') =>
  Object.assign(new Error(message), { code, statusCode });

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateInitiativeGatewayIntent.mockResolvedValue({
    payment: {
      id: 'pay-1',
      gateway_payment_id: 'pay-1',
      gateway_amount_minor: 5000,
      gateway_currency: 'SAR',
      status: 'pending',
      // Fields that must NEVER reach the client:
      gateway_response: { provider: 'moyasar', secret: 'sk_live_LEAK' },
      secret_column: 'do-not-leak',
    },
    initiative: { id: 'init-1' },
    reused: false,
  });
});

describe('requireExactMember middleware', () => {
  test('lets an exact member through', () => {
    const req = { user: { id: 'm1', role: 'member' } };
    const res = makeResponse();
    const next = jest.fn();
    requireExactMember(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  test.each(['admin', 'super_admin', 'financial_manager', 'operational_manager'])(
    'rejects role %s with 403',
    (role) => {
      const req = { user: { id: 'x', role } };
      const res = makeResponse();
      const next = jest.fn();
      requireExactMember(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'MEMBER_ONLY' }));
    },
  );

  test('rejects a missing user', () => {
    const res = makeResponse();
    const next = jest.fn();
    requireExactMember({}, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('identity override rejection', () => {
  test.each([
    'payer_id',
    'payerId',
    'member_id',
    'memberId',
    'beneficiary_id',
    'beneficiaryId',
  ])('rejects an own-property %s even when null, without calling the service', async (key) => {
    const req = makeReq({ body: { protocol_version: 2, amount_minor: 5000, [key]: null } });
    const res = makeResponse();
    await createInitiativeGatewaySession(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'IDENTITY_OVERRIDE_FORBIDDEN' }));
    expect(mockCreateInitiativeGatewayIntent).not.toHaveBeenCalled();
  });

  test('a normal body without identity keys is accepted', async () => {
    const req = makeReq();
    const res = makeResponse();
    await createInitiativeGatewaySession(req, res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(mockCreateInitiativeGatewayIntent).toHaveBeenCalledTimes(1);
  });
});

describe('protocol authority', () => {
  test.each([1, 3, undefined, null, '2.5', 'abc'])(
    'returns 426 with required_protocol_version for protocol %p',
    async (protocol) => {
      const req = makeReq({ body: { protocol_version: protocol, amount_minor: 5000 } });
      const res = makeResponse();
      await createInitiativeGatewaySession(req, res);
      expect(res.status).toHaveBeenCalledWith(426);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        code: 'PAYMENT_PROTOCOL_UPGRADE_REQUIRED',
        required_protocol_version: 2,
      }));
      expect(mockCreateInitiativeGatewayIntent).not.toHaveBeenCalled();
    },
  );

  test('accepts a numeric-string "2"', async () => {
    const req = makeReq({ body: { protocol_version: '2', amount_minor: 5000 } });
    const res = makeResponse();
    await createInitiativeGatewaySession(req, res);
    expect(res.status).toHaveBeenCalledWith(201);
  });
});

describe('amount authority', () => {
  test.each([0, -1, 1.5, '5000', Number.NaN, undefined, null])(
    'returns 400 for amount_minor %p without calling the service',
    async (amount) => {
      const req = makeReq({ body: { protocol_version: 2, amount_minor: amount } });
      const res = makeResponse();
      await createInitiativeGatewaySession(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_GATEWAY_AMOUNT' }));
      expect(mockCreateInitiativeGatewayIntent).not.toHaveBeenCalled();
    },
  );
});

describe('successful session (client-safe response only)', () => {
  test('returns 201 with the whitelisted publishable-key response and never leaks secrets', async () => {
    const req = makeReq();
    const res = makeResponse();
    await createInitiativeGatewaySession(req, res);

    expect(mockCreateInitiativeGatewayIntent).toHaveBeenCalledWith({
      initiativeId: 'init-1',
      memberId: 'member-1',
      amountMinor: 5000,
      protocolVersion: 2,
    });
    expect(res.status).toHaveBeenCalledWith(201);
    const payload = res.json.mock.calls[0][0];
    expect(payload.success).toBe(true);
    expect(Object.keys(payload.data).sort()).toEqual([
      'amount_minor',
      'checkout_url',
      'currency',
      'description',
      'description_ar',
      'gateway_session_id',
      'payment_id',
      'protocol_version',
      'provider',
      'publishable_key',
      'reused',
      'status',
    ]);
    expect(payload.data).toMatchObject({
      payment_id: 'pay-1',
      gateway_session_id: 'pay-1',
      provider: 'moyasar',
      publishable_key: 'pk_test_visible',
      amount_minor: 5000,
      currency: 'SAR',
      status: 'pending',
      protocol_version: 2,
      reused: false,
      checkout_url: null,
    });

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('sk_live_LEAK');
    expect(serialized).not.toContain('sk_test');
    expect(serialized).not.toContain('secret_column');
    expect(serialized).not.toContain('gateway_response');
  });

  test('returns 200 for a reused intent', async () => {
    mockCreateInitiativeGatewayIntent.mockResolvedValue({
      payment: { id: 'pay-1', gateway_payment_id: 'pay-1', gateway_amount_minor: 5000, gateway_currency: 'SAR', status: 'pending' },
      initiative: { id: 'init-1' },
      reused: true,
    });
    const req = makeReq();
    const res = makeResponse();
    await createInitiativeGatewaySession(req, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].data.reused).toBe(true);
  });
});

describe('service error mapping', () => {
  test.each([
    ['INITIATIVE_GATEWAY_DISABLED', 503],
    ['PAYMENT_GATEWAY_DISABLED', 503],
    ['PAYMENT_GATEWAY_CURRENCY_UNSUPPORTED', 503],
    ['PAYMENT_GATEWAY_WEBHOOK_NOT_CONFIGURED', 503],
    ['PAYMENT_GATEWAY_RECONCILIATION_DISABLED', 503],
    ['INITIATIVE_GATEWAY_SCHEMA_NOT_READY', 503],
    ['INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED', 503],
    ['PAYMENT_INTENT_IN_PROGRESS', 409],
    ['INITIATIVE_NOT_FOUND', 404],
    ['INITIATIVE_NOT_ACTIVE', 409],
    ['INITIATIVE_EXPIRED', 409],
    ['MEMBER_NOT_FOUND', 403],
    ['CONTRIBUTION_AMOUNT_BELOW_MIN', 400],
    ['CONTRIBUTION_AMOUNT_ABOVE_MAX', 400],
    ['INVALID_GATEWAY_AMOUNT', 400],
  ])('maps %s to HTTP %i with its code and message', async (code, status) => {
    mockCreateInitiativeGatewayIntent.mockRejectedValue(serviceError(code, status, 'sanitized-msg'));
    const req = makeReq();
    const res = makeResponse();
    await createInitiativeGatewaySession(req, res);
    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: false, code, error: 'sanitized-msg' }));
  });

  test('a protocol upgrade thrown by the service still includes required_protocol_version', async () => {
    mockCreateInitiativeGatewayIntent.mockRejectedValue(
      serviceError('PAYMENT_PROTOCOL_UPGRADE_REQUIRED', 426),
    );
    // Reach the service by passing a body the controller accepts.
    const req = makeReq();
    const res = makeResponse();
    await createInitiativeGatewaySession(req, res);
    expect(res.status).toHaveBeenCalledWith(426);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ required_protocol_version: 2 }));
  });

  test('an unknown error code is a sanitized 500 that leaks nothing', async () => {
    mockCreateInitiativeGatewayIntent.mockRejectedValue(
      Object.assign(new Error('relation "payments" does not exist'), { code: '42P01' }),
    );
    const req = makeReq();
    const res = makeResponse();
    await createInitiativeGatewaySession(req, res);
    expect(res.status).toHaveBeenCalledWith(500);
    const payload = res.json.mock.calls[0][0];
    expect(JSON.stringify(payload)).not.toContain('does not exist');
    expect(payload.code).toBeUndefined();
  });
});
