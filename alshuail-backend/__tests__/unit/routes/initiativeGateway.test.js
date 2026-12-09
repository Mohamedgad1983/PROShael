import { beforeEach, describe, expect, jest, test } from '@jest/globals';

// Route-level wiring test. The REAL initiatives router, the REAL initiative
// gateway controller and the REAL exact-member guard run; only the gateway
// service, the public checkout config and the heavy sibling handlers/middleware
// are mocked. The router is invoked directly as middleware (no listening socket,
// which the sandbox forbids) so the whole real middleware chain is exercised.
//
// This proves the member-only guard is applied to the new gateway-session route
// and is NOT applied to the untouched manual contribute route.
const mockCreateInitiativeGatewayIntent = jest.fn();
const mockAddContribution = jest.fn((_req, res) => res.status(200).json({ success: true, handler: 'addContribution' }));
const mockInitiativeContributionLimiter = jest.fn((_req, _res, next) => next());
const noOp = (_req, res) => res.status(200).json({ success: true });

jest.unstable_mockModule('../../../src/services/initiativeGatewayService.js', () => ({
  GATEWAY_PROTOCOL_VERSION: 2,
  createInitiativeGatewayIntent: mockCreateInitiativeGatewayIntent,
}));

jest.unstable_mockModule('../../../src/services/moyasarService.js', () => ({
  getMoyasarPublicCheckoutConfig: () => ({ provider: 'moyasar', publishableKey: 'pk_test', currency: 'SAR' }),
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

jest.unstable_mockModule('../../../src/controllers/initiativesController.js', () => ({
  getAllInitiatives: noOp,
  getInitiativeById: noOp,
  createInitiative: noOp,
  addContribution: mockAddContribution,
  updateContributionStatus: noOp,
  updateInitiative: noOp,
  getInitiativeStats: noOp,
}));

// Inject req.user from headers so we can exercise every role at the route edge.
jest.unstable_mockModule('../../../src/middleware/auth.js', () => ({
  authenticateToken: (req, _res, next) => {
    req.user = { id: req.headers['x-test-id'] || 'member-1', role: req.headers['x-test-role'] || 'member' };
    next();
  },
  authorize: () => (_req, _res, next) => next(),
}));

jest.unstable_mockModule('../../../src/config/documentStorage.js', () => ({
  upload: { single: () => (_req, _res, next) => next() },
}));

jest.unstable_mockModule('../../../src/middleware/apiRateLimiters.js', () => ({
  initiativeContributionLimiter: mockInitiativeContributionLimiter,
}));

const { default: initiativesRouter } = await import('../../../src/routes/initiatives.js');

// Invoke the router as plain middleware and capture the response. `out` is called
// only when no route matches, which we surface as a 404.
function invokeRoute(method, url, { role = 'member', id = 'member-1', body = {} } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (role !== null) { headers['x-test-role'] = role; }
    if (id !== null) { headers['x-test-id'] = id; }
    const req = { method: method.toUpperCase(), url, headers, body };
    let statusCode = 200;
    const res = {
      statusCode: 200,
      status(code) { statusCode = code; this.statusCode = code; return this; },
      set() { return this; },
      json(payload) { resolve({ status: statusCode, body: payload }); return this; },
      send(payload) { resolve({ status: statusCode, body: payload }); return this; },
      end() { resolve({ status: statusCode, body: undefined }); return this; },
    };
    try {
      initiativesRouter(req, res, (err) => {
        if (err) { return reject(err); }
        resolve({ status: 404, body: undefined });
      });
    } catch (error) {
      reject(error);
    }
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateInitiativeGatewayIntent.mockResolvedValue({
    payment: {
      id: 'pay-1',
      gateway_payment_id: 'pay-1',
      gateway_amount_minor: 5000,
      gateway_currency: 'SAR',
      status: 'pending',
    },
    initiative: { id: 'init-1' },
    reused: false,
  });
});

describe('POST /:initiativeId/gateway-session', () => {
  test('an exact member reaches the gateway session creator', async () => {
    const res = await invokeRoute('POST', '/init-1/gateway-session', {
      role: 'member',
      id: 'member-42',
      body: { protocol_version: 2, amount_minor: 5000 },
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ payment_id: 'pay-1', provider: 'moyasar', checkout_url: null });
    expect(mockCreateInitiativeGatewayIntent).toHaveBeenCalledWith(expect.objectContaining({
      initiativeId: 'init-1',
      memberId: 'member-42',
      amountMinor: 5000,
      protocolVersion: 2,
    }));
    expect(mockInitiativeContributionLimiter).toHaveBeenCalledTimes(1);
  });

  test.each(['admin', 'super_admin'])('rejects role %s before the controller runs', async (role) => {
    const res = await invokeRoute('POST', '/init-1/gateway-session', {
      role,
      body: { protocol_version: 2, amount_minor: 5000 },
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MEMBER_ONLY');
    expect(mockCreateInitiativeGatewayIntent).not.toHaveBeenCalled();
  });

  test('rejects a body identity override through the real controller', async () => {
    const res = await invokeRoute('POST', '/init-1/gateway-session', {
      role: 'member',
      body: { protocol_version: 2, amount_minor: 5000, beneficiary_id: 'someone-else' },
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IDENTITY_OVERRIDE_FORBIDDEN');
    expect(mockCreateInitiativeGatewayIntent).not.toHaveBeenCalled();
  });

  test('rejects a non-v2 protocol with 426', async () => {
    const res = await invokeRoute('POST', '/init-1/gateway-session', {
      role: 'member',
      body: { protocol_version: 1, amount_minor: 5000 },
    });

    expect(res.status).toBe(426);
    expect(res.body).toMatchObject({ code: 'PAYMENT_PROTOCOL_UPGRADE_REQUIRED', required_protocol_version: 2 });
  });

  test('the route is POST-only (GET is not defined)', async () => {
    const res = await invokeRoute('GET', '/init-1/gateway-session', { role: 'member' });
    expect(res.status).toBe(404);
  });
});

describe('the manual contribute route stays intact and member-open', () => {
  test('POST /:id/contribute still reaches addContribution', async () => {
    const res = await invokeRoute('POST', '/init-1/contribute', { role: 'member', body: { amount: 100 } });
    expect(res.status).toBe(200);
    expect(res.body.handler).toBe('addContribution');
    expect(mockAddContribution).toHaveBeenCalledTimes(1);
  });

  test('the exact-member gateway guard is NOT applied to the manual contribute route', async () => {
    // The manual route only requires authentication, so a non-member still reaches
    // its handler (its own bank-transfer evidence rules apply there, unchanged).
    const res = await invokeRoute('POST', '/init-1/contribute', { role: 'admin', body: { amount: 100 } });
    expect(res.status).toBe(200);
    expect(mockAddContribution).toHaveBeenCalledTimes(1);
  });
});
