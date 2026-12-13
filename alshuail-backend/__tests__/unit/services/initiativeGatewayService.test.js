import { beforeEach, describe, expect, jest, test } from '@jest/globals';

// The service PREPARES a canonical protocol-v2 initiative intent. Its readiness
// composition, checkout config and transaction client are injectable, so every
// fail-closed branch and the whole prepare/reuse/race flow is exercised here with
// no database and no network. database.js is mocked only to avoid a real pg pool;
// the transaction client is always injected explicitly.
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
let mockMoyasarEnabledForIos = true;

jest.unstable_mockModule('../../../src/config/env.js', () => ({ config: mockConfig }));

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
}));

jest.unstable_mockModule('../../../src/services/moyasarService.js', () => ({
  getMoyasarPublicCheckoutConfig: () => ({
    provider: 'moyasar',
    publishableKey: 'pk_test',
    currency: 'SAR',
  }),
  isMoyasarEnabledForIos: () => mockMoyasarEnabledForIos,
  sanitizeMoyasarPaymentEvidence: (payment) => payment,
}));

jest.unstable_mockModule('../../../src/services/initiativeGatewayReadiness.js', () => ({
  getInitiativeGatewayOperationalReadiness: jest.fn(),
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const { createInitiativeGatewayIntent, INITIATIVE_GATEWAY_CODES } = await import(
  '../../../src/services/initiativeGatewayService.js'
);
// The REAL rollout contract is used for the composition proofs so we know the
// probe evidence genuinely flows into the synchronous gate.
const { getInitiativeGatewayReadiness, ROLLOUT_READINESS_CODES } = await import(
  '../../../src/services/rolloutReadiness.js'
);

const MEMBER = '33333333-3333-4333-8333-333333333333';
const INITIATIVE = '11111111-1111-4111-8111-111111111111';
const NEW_PAYMENT_ID = '99999999-9999-4999-8999-999999999999';
const OPEN_PAYMENT_ID = '77777777-7777-4777-8777-777777777777';
const READY_EVIDENCE = { initiativeSchemaReady: true, gatewayOperationalReady: true };

function activeInitiative(overrides = {}) {
  return {
    id: INITIATIVE,
    status: 'active',
    end_date: null,
    min_contribution: null,
    max_contribution: null,
    target_amount: null,
    title_ar: 'مبادرة',
    title_en: 'Initiative',
    ...overrides,
  };
}

function compatibleOpenIntent(overrides = {}) {
  return {
    id: OPEN_PAYMENT_ID,
    category: 'initiative',
    financing_plan_id: null,
    payer_id: MEMBER,
    beneficiary_id: MEMBER,
    initiative_id: INITIATIVE,
    gateway_provider: 'moyasar',
    gateway_currency: 'SAR',
    gateway_amount_minor: 5000,
    amount: '50.00',
    gateway_protocol_version: 2,
    gateway_payment_id: OPEN_PAYMENT_ID,
    status: 'pending',
    gateway_status: 'prepared_v2',
    ...overrides,
  };
}

/**
 * A transaction client that answers by SQL shape and records every statement in
 * order, so lock order and the exact prepared INSERT can be asserted.
 */
function makeClient({ initiative = activeInitiative(), member = { id: MEMBER }, openIntent = null,
  inserted = null, insertError = null } = {}) {
  const calls = [];
  const client = {
    calls,
    query: jest.fn((sql, params) => {
      const text = String(sql);
      calls.push({ sql: text, params });
      if (/^\s*BEGIN/i.test(text) || /^\s*COMMIT/i.test(text) || /^\s*ROLLBACK/i.test(text)) {
        return { rows: [] };
      }
      if (/INSERT INTO payments/i.test(text)) {
        if (insertError) { throw insertError; }
        return { rows: [inserted || { id: NEW_PAYMENT_ID }] };
      }
      if (/FROM initiatives/i.test(text)) { return { rows: initiative ? [initiative] : [] }; }
      if (/FROM members/i.test(text)) { return { rows: member ? [member] : [] }; }
      if (/FROM payments/i.test(text)) { return { rows: openIntent ? [openIntent] : [] }; }
      return { rows: [] };
    }),
    release: jest.fn(),
  };
  return client;
}

function baseDeps(client, overrides = {}) {
  return {
    getClient: jest.fn(() => client),
    query: jest.fn(() => ({ rows: [] })),
    getOperationalReadiness: jest.fn(() => ({ ready: true, evidence: { ...READY_EVIDENCE } })),
    evaluateRolloutReadiness: jest.fn(() => ({ ready: true, code: null, message: null })),
    getCheckoutConfig: jest.fn(() => ({ provider: 'moyasar', currency: 'SAR', publishableKey: 'pk_test' })),
    getGatewayConfig: jest.fn(() => ({
      currency: 'SAR',
      reconciliationEnabled: true,
      moyasar: { webhookSecret: 'whsec_test' },
    })),
    generateId: jest.fn(() => NEW_PAYMENT_ID),
    now: () => new Date('2026-08-30T10:00:00.000Z'),
    ...overrides,
  };
}

const call = (initiativeId = INITIATIVE, memberId = MEMBER, amountMinor = 5000, protocolVersion = 2) =>
  ({ initiativeId, memberId, amountMinor, protocolVersion });

beforeEach(() => {
  jest.clearAllMocks();
  mockConfig.initiativeGateway.enabled = true;
  mockConfig.paymentGateway.iosEnabled = true;
  mockConfig.paymentGateway.currency = 'SAR';
  mockConfig.paymentGateway.reconciliationEnabled = true;
  mockConfig.paymentGateway.moyasar.webhookSecret = 'whsec_test';
  mockMoyasarEnabledForIos = true;
});

describe('protocol authority (defense in depth)', () => {
  test.each([1, 3, undefined, null, '2.5', Number.NaN])(
    'rejects protocol %p before any readiness probe or transaction',
    async (protocol) => {
      const client = makeClient();
      const deps = baseDeps(client);
      const input = { initiativeId: INITIATIVE, memberId: MEMBER, amountMinor: 5000, protocolVersion: protocol };
      await expect(createInitiativeGatewayIntent(input, deps))
        .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.PROTOCOL_UPGRADE_REQUIRED, statusCode: 426 });
      expect(deps.getOperationalReadiness).not.toHaveBeenCalled();
      expect(deps.getClient).not.toHaveBeenCalled();
    },
  );
});

describe('readiness / feature isolation (fail-closed, before any write)', () => {
  test('a not-ready rollout throws a 503 with its code and never opens a transaction', async () => {
    const client = makeClient();
    const deps = baseDeps(client, {
      evaluateRolloutReadiness: jest.fn(() => ({
        ready: false,
        code: 'INITIATIVE_GATEWAY_SCHEMA_NOT_READY',
        message: 'مخطط قاعدة بيانات المبادرات غير جاهز للسداد الإلكتروني',
      })),
    });

    await expect(createInitiativeGatewayIntent(call(), deps)).rejects.toMatchObject({
      code: 'INITIATIVE_GATEWAY_SCHEMA_NOT_READY',
      statusCode: 503,
    });
    expect(deps.getOperationalReadiness).toHaveBeenCalledTimes(1);
    expect(deps.getClient).not.toHaveBeenCalled();
    expect(client.query).not.toHaveBeenCalled();
  });

  test('a thrown operational probe is treated as all-false evidence and fails closed', async () => {
    const client = makeClient();
    const deps = baseDeps(client, {
      getOperationalReadiness: jest.fn(() => { throw new Error('postgres://secret unreachable'); }),
      evaluateRolloutReadiness: getInitiativeGatewayReadiness,
    });

    const promise = createInitiativeGatewayIntent(call(), deps);
    await expect(promise).rejects.toMatchObject({
      code: ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_SCHEMA_NOT_READY,
      statusCode: 503,
    });
    await expect(promise).rejects.not.toThrow('secret');
    expect(deps.getClient).not.toHaveBeenCalled();
  });

  test('composes real evidence into the rollout contract: disabled flag is not mutated', async () => {
    mockConfig.initiativeGateway.enabled = false;
    const client = makeClient();
    const deps = baseDeps(client, {
      getOperationalReadiness: jest.fn(() => ({ ready: true, evidence: { ...READY_EVIDENCE } })),
      evaluateRolloutReadiness: getInitiativeGatewayReadiness,
    });

    await expect(createInitiativeGatewayIntent(call(), deps)).rejects.toMatchObject({
      code: ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_DISABLED,
      statusCode: 503,
    });
    // Reading readiness must never enable the flag.
    expect(mockConfig.initiativeGateway.enabled).toBe(false);
    expect(deps.getClient).not.toHaveBeenCalled();
  });

  test('a disabled shared iOS gateway maps to the base gateway code', async () => {
    mockMoyasarEnabledForIos = false;
    const client = makeClient();
    const deps = baseDeps(client, {
      getOperationalReadiness: jest.fn(() => ({ ready: true, evidence: { ...READY_EVIDENCE } })),
      evaluateRolloutReadiness: getInitiativeGatewayReadiness,
    });

    await expect(createInitiativeGatewayIntent(call(), deps)).rejects.toMatchObject({
      code: ROLLOUT_READINESS_CODES.PAYMENT_GATEWAY_DISABLED,
      statusCode: 503,
    });
    expect(deps.getClient).not.toHaveBeenCalled();
  });

  test('unproven schema/operational evidence stays fail-closed via the real contract', async () => {
    const client = makeClient();
    const schemaDown = baseDeps(client, {
      getOperationalReadiness: jest.fn(() => ({
        ready: false,
        evidence: { initiativeSchemaReady: false, gatewayOperationalReady: true },
      })),
      evaluateRolloutReadiness: getInitiativeGatewayReadiness,
    });
    await expect(createInitiativeGatewayIntent(call(), schemaDown)).rejects.toMatchObject({
      code: ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_SCHEMA_NOT_READY,
    });

    const operationalDown = baseDeps(client, {
      getOperationalReadiness: jest.fn(() => ({
        ready: false,
        evidence: { initiativeSchemaReady: true, gatewayOperationalReady: false },
      })),
      evaluateRolloutReadiness: getInitiativeGatewayReadiness,
    });
    await expect(createInitiativeGatewayIntent(call(), operationalDown)).rejects.toMatchObject({
      code: ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED,
    });
  });

  test('a non-SAR / non-moyasar server checkout config fails closed', async () => {
    const client = makeClient();
    const deps = baseDeps(client, {
      getCheckoutConfig: jest.fn(() => ({ provider: 'moyasar', currency: 'USD', publishableKey: 'pk_test' })),
    });
    await expect(createInitiativeGatewayIntent(call(), deps)).rejects.toMatchObject({
      code: INITIATIVE_GATEWAY_CODES.GATEWAY_DISABLED,
      statusCode: 503,
    });
    expect(deps.getClient).not.toHaveBeenCalled();
  });

  test.each([
    [
      'unsupported currency',
      { currency: 'USD', reconciliationEnabled: true, moyasar: { webhookSecret: 'whsec_test' } },
      'PAYMENT_GATEWAY_CURRENCY_UNSUPPORTED',
    ],
    [
      'missing webhook secret',
      { currency: 'SAR', reconciliationEnabled: true, moyasar: { webhookSecret: '   ' } },
      'PAYMENT_GATEWAY_WEBHOOK_NOT_CONFIGURED',
    ],
    [
      'disabled reconciliation',
      { currency: 'SAR', reconciliationEnabled: false, moyasar: { webhookSecret: 'whsec_test' } },
      'PAYMENT_GATEWAY_RECONCILIATION_DISABLED',
    ],
  ])('fails closed for %s before acquiring a DB client', async (_label, gatewayConfig, code) => {
    const client = makeClient();
    const deps = baseDeps(client, { getGatewayConfig: jest.fn(() => gatewayConfig) });
    await expect(createInitiativeGatewayIntent(call(), deps)).rejects.toMatchObject({ code, statusCode: 503 });
    expect(deps.getClient).not.toHaveBeenCalled();
    expect(JSON.stringify(gatewayConfig)).not.toContain('sk_live');
  });
});

describe('amount authority (exact positive safe integer minor units)', () => {
  test.each([0, -1, -5000, 1.5, '5000', Number.NaN, Number.MAX_SAFE_INTEGER + 1, null, undefined])(
    'rejects amount_minor %p without opening a transaction',
    async (amount) => {
      const client = makeClient();
      const deps = baseDeps(client);
      const input = { initiativeId: INITIATIVE, memberId: MEMBER, amountMinor: amount, protocolVersion: 2 };
      await expect(createInitiativeGatewayIntent(input, deps))
        .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INVALID_AMOUNT, statusCode: 400 });
      expect(deps.getClient).not.toHaveBeenCalled();
    },
  );
});

describe('canonical initiative gating (initiatives only, never activities)', () => {
  test('a missing initiative is a 404 and the legacy activities table is never touched', async () => {
    const client = makeClient({ initiative: null });
    const deps = baseDeps(client);
    await expect(createInitiativeGatewayIntent(call(), deps))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INITIATIVE_NOT_FOUND, statusCode: 404 });
    expect(client.calls.some((c) => /activities/i.test(c.sql))).toBe(false);
    expect(client.calls.some((c) => /INSERT INTO payments/i.test(c.sql))).toBe(false);
  });

  test('an inactive initiative is rejected', async () => {
    const client = makeClient({ initiative: activeInitiative({ status: 'draft' }) });
    await expect(createInitiativeGatewayIntent(call(), baseDeps(client)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INITIATIVE_NOT_ACTIVE, statusCode: 409 });
  });

  test('an expired initiative is rejected', async () => {
    const client = makeClient({ initiative: activeInitiative({ end_date: '2026-08-29' }) });
    await expect(createInitiativeGatewayIntent(call(), baseDeps(client)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INITIATIVE_EXPIRED, statusCode: 409 });
  });

  test('an initiative ending in the future is allowed', async () => {
    const client = makeClient({ initiative: activeInitiative({ end_date: '2026-09-30' }) });
    const result = await createInitiativeGatewayIntent(call(), baseDeps(client));
    expect(result.reused).toBe(false);
  });

  test('a reached soft target does not block a new contribution', async () => {
    const client = makeClient({
      initiative: activeInitiative({ target_amount: '100.00' }),
    });
    const result = await createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 20000, 2), baseDeps(client));
    expect(result.reused).toBe(false);
    expect(client.calls.some((c) => /INSERT INTO payments/i.test(c.sql))).toBe(true);
  });
});

describe('amount bounds (defaults only when a stored bound is absent)', () => {
  test('default minimum SAR 50 rejects a smaller amount', async () => {
    const client = makeClient();
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 4999, 2), baseDeps(client)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.AMOUNT_BELOW_MIN, statusCode: 400 });
  });

  test('default maximum SAR 50,000 rejects a larger amount', async () => {
    const client = makeClient();
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5_000_001, 2), baseDeps(client)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.AMOUNT_ABOVE_MAX, statusCode: 400 });
  });

  test('exact default boundaries are inclusive', async () => {
    const atMin = makeClient();
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), baseDeps(atMin)))
      .resolves.toMatchObject({ reused: false });
    const atMax = makeClient();
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5_000_000, 2), baseDeps(atMax)))
      .resolves.toMatchObject({ reused: false });
  });

  test('a stored bound overrides the default', async () => {
    const belowStored = makeClient({
      initiative: activeInitiative({ min_contribution: '100.00', max_contribution: '200.00' }),
    });
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 9999, 2), baseDeps(belowStored)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.AMOUNT_BELOW_MIN });

    const withinStored = makeClient({
      initiative: activeInitiative({ min_contribution: '100.00', max_contribution: '200.00' }),
    });
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 20000, 2), baseDeps(withinStored)))
      .resolves.toMatchObject({ reused: false });
  });
});

describe('member existence (fail-closed)', () => {
  test('a member JWT whose members row is missing is rejected', async () => {
    const client = makeClient({ member: null });
    await expect(createInitiativeGatewayIntent(call(), baseDeps(client)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.MEMBER_NOT_FOUND, statusCode: 403 });
    expect(client.calls.some((c) => /INSERT INTO payments/i.test(c.sql))).toBe(false);
  });
});

describe('lock order and the canonical prepared INSERT', () => {
  test('locks the initiative before the open payment and preserves order', async () => {
    const client = makeClient();
    await createInitiativeGatewayIntent(call(), baseDeps(client));

    const sqls = client.calls.map((c) => c.sql);
    expect(/^\s*BEGIN/i.test(sqls[0])).toBe(true);
    const initiativeLockIdx = sqls.findIndex((s) => /FROM initiatives/i.test(s) && /FOR UPDATE/i.test(s));
    const paymentLockIdx = sqls.findIndex((s) => /FROM payments/i.test(s) && /FOR UPDATE/i.test(s));
    expect(initiativeLockIdx).toBeGreaterThanOrEqual(0);
    expect(paymentLockIdx).toBeGreaterThan(initiativeLockIdx);
  });

  test('inserts exactly one moyasar/SAR protocol-v2 prepared row with payer=beneficiary and no submitted timestamp', async () => {
    const inserted = { id: NEW_PAYMENT_ID, gateway_payment_id: NEW_PAYMENT_ID, status: 'pending' };
    const client = makeClient({ inserted });
    const result = await createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 12345, 2), baseDeps(client));

    expect(result).toMatchObject({ reused: false, payment: inserted });
    const insert = client.calls.find((c) => /INSERT INTO payments/i.test(c.sql));
    expect(insert).toBeDefined();
    // payer and beneficiary are both the JWT member ($2 twice), gateway_payment_id
    // equals the local UUID ($1), and no submission/abandon timestamps are set.
    expect(insert.sql).toContain('$1::uuid, $2, $2,');
    expect(insert.sql).toContain("'moyasar', 'initiative', 'pending'");
    expect(insert.sql).toContain("'prepared_v2'");
    expect(insert.sql).not.toMatch(/gateway_verified_at/i);
    expect((insert.sql.match(/NULL/g) || []).length).toBeGreaterThanOrEqual(3);

    const p = insert.params;
    expect(p[0]).toBe(NEW_PAYMENT_ID); // local id == gateway given_id
    expect(p[1]).toBe(MEMBER);
    expect(p[2]).toBe('123.45'); // exact major unit derived from minor
    expect(p[6]).toBe(INITIATIVE);
    expect(p[7]).toBe('moyasar');
    expect(p[8]).toBe(12345); // exact gateway_amount_minor
    expect(p[9]).toBe('SAR');
    expect(p[11]).toBe(2);

    const identity = JSON.parse(p[10]);
    expect(identity).toEqual({
      provider: 'moyasar',
      gateway_payment_id: NEW_PAYMENT_ID,
      initiative_id: INITIATIVE,
      protocol_version: 2,
    });
    // No secret material anywhere in the persisted identity.
    expect(JSON.stringify(identity)).not.toContain('sk_');
    expect(client.calls.some((c) => /^\s*COMMIT/i.test(c.sql))).toBe(true);
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('open-intent reuse vs conflict', () => {
  test('reuses an exactly compatible open intent without inserting or mutating it', async () => {
    const open = compatibleOpenIntent();
    const client = makeClient({ openIntent: open });
    const result = await createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), baseDeps(client));

    expect(result).toMatchObject({ reused: true, payment: open });
    expect(client.calls.some((c) => /INSERT INTO payments/i.test(c.sql))).toBe(false);
    expect(client.calls.some((c) => /^\s*COMMIT/i.test(c.sql))).toBe(true);
  });

  test('a submission_started open intent is still reusable', async () => {
    const open = compatibleOpenIntent({
      status: 'pending_verification',
      gateway_status: 'submission_started',
      gateway_submission_started_at: '2026-08-30T10:01:00.000Z',
    });
    const client = makeClient({ openIntent: open });
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), baseDeps(client)))
      .resolves.toMatchObject({ reused: true });
  });

  test.each([
    ['inactive initiative', { status: 'closed' }],
    ['expired initiative', { end_date: '2026-08-29' }],
    ['changed bounds', { min_contribution: '100.00', max_contribution: '200.00' }],
  ])('reuses an exact armed intent after %s', async (_label, initiativeOverrides) => {
    const open = compatibleOpenIntent({
      status: 'pending_verification',
      gateway_status: 'submission_started',
      gateway_submission_started_at: '2026-08-30T10:01:00.000Z',
    });
    const client = makeClient({
      initiative: activeInitiative(initiativeOverrides),
      openIntent: open,
    });
    await expect(createInitiativeGatewayIntent(call(), baseDeps(client)))
      .resolves.toMatchObject({ reused: true, payment: open });
  });

  test.each([
    ['inactive initiative', { status: 'closed' }, INITIATIVE_GATEWAY_CODES.INITIATIVE_NOT_ACTIVE],
    ['expired initiative', { end_date: '2026-08-29' }, INITIATIVE_GATEWAY_CODES.INITIATIVE_EXPIRED],
    [
      'changed bounds',
      { min_contribution: '100.00', max_contribution: '200.00' },
      INITIATIVE_GATEWAY_CODES.AMOUNT_BELOW_MIN,
    ],
  ])('does not reuse a merely prepared intent after %s', async (_label, initiativeOverrides, code) => {
    const client = makeClient({
      initiative: activeInitiative(initiativeOverrides),
      openIntent: compatibleOpenIntent(),
    });
    await expect(createInitiativeGatewayIntent(call(), baseDeps(client)))
      .rejects.toMatchObject({ code });
  });

  test('does not treat submission_started without its timestamp as armed', async () => {
    const client = makeClient({
      initiative: activeInitiative({ status: 'closed' }),
      openIntent: compatibleOpenIntent({
        status: 'pending_verification',
        gateway_status: 'submission_started',
        gateway_submission_started_at: null,
      }),
    });
    await expect(createInitiativeGatewayIntent(call(), baseDeps(client)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INTENT_IN_PROGRESS, statusCode: 409 });
  });

  test('an open intent with a different amount is a 409, not a silent reuse', async () => {
    const open = compatibleOpenIntent({ gateway_amount_minor: 6000, amount: '60.00' });
    const client = makeClient({ openIntent: open });
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), baseDeps(client)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INTENT_IN_PROGRESS, statusCode: 409 });
    expect(client.calls.some((c) => /INSERT INTO payments/i.test(c.sql))).toBe(false);
  });

  test('an open intent whose identity differs is a 409', async () => {
    const open = compatibleOpenIntent({ payer_id: 'someone-else', beneficiary_id: 'someone-else' });
    const client = makeClient({ openIntent: open });
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), baseDeps(client)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INTENT_IN_PROGRESS });
  });

  test('an open intent whose gateway_payment_id does not equal its local id is a 409', async () => {
    const open = compatibleOpenIntent({ gateway_payment_id: 'mismatched-given-id' });
    const client = makeClient({ openIntent: open });
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), baseDeps(client)))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INTENT_IN_PROGRESS });
  });
});

describe('D02 unique-race resolution', () => {
  const uniqueError = Object.assign(new Error('duplicate key'), {
    code: '23505',
    constraint: 'uq_initiative_one_open_gateway_intent_per_payer',
  });

  test('reloads and reuses the winning row only when it is exactly compatible', async () => {
    const client = makeClient({ insertError: uniqueError });
    const deps = baseDeps(client, {
      query: jest.fn(() => ({ rows: [compatibleOpenIntent()] })),
    });
    const result = await createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), deps);
    expect(result).toMatchObject({ reused: true });
    expect(deps.query).toHaveBeenCalledTimes(1);
    expect(client.calls.some((c) => /^\s*ROLLBACK/i.test(c.sql))).toBe(true);
  });

  test('a winning row that is not exactly compatible becomes a 409', async () => {
    const client = makeClient({ insertError: uniqueError });
    const deps = baseDeps(client, {
      query: jest.fn(() => ({ rows: [compatibleOpenIntent({ gateway_amount_minor: 7000, amount: '70.00' })] })),
    });
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), deps))
      .rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INTENT_IN_PROGRESS, statusCode: 409 });
  });

  test('no winning row after the race is still a 409 and never leaks the constraint', async () => {
    const client = makeClient({ insertError: uniqueError });
    const deps = baseDeps(client, { query: jest.fn(() => ({ rows: [] })) });
    const promise = createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), deps);
    await expect(promise).rejects.toMatchObject({ code: INITIATIVE_GATEWAY_CODES.INTENT_IN_PROGRESS });
    await expect(promise).rejects.not.toThrow('uq_initiative_one_open_gateway_intent_per_payer');
  });

  test('an unrelated database error is not swallowed as a conflict', async () => {
    const client = makeClient({ insertError: Object.assign(new Error('boom'), { code: '23514' }) });
    const deps = baseDeps(client);
    await expect(createInitiativeGatewayIntent(call(INITIATIVE, MEMBER, 5000, 2), deps))
      .rejects.toMatchObject({ code: '23514' });
    expect(deps.query).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
