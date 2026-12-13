import { beforeEach, describe, expect, jest, test } from '@jest/globals';

// The initiative readiness service does its own initiative-specific catalog probe
// (via database.js `query`) and COMPOSES the shared reconciliation probe from
// moyasarService. Both are mocked here so every fail-closed branch is exercised
// without a database, and so we can prove the two probes stay independent.
const mockQuery = jest.fn();
const mockGatewayOperational = jest.fn();
const mockResetMoyasarCache = jest.fn();
let mockMoyasarEnabled = true;

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
}));

jest.unstable_mockModule('../../../src/services/moyasarService.js', () => ({
  getMoyasarGatewayOperationalReadiness: mockGatewayOperational,
  isMoyasarEnabledForIos: () => mockMoyasarEnabled,
  resetMoyasarGatewayOperationalReadinessCache: mockResetMoyasarCache,
}));

// rolloutReadiness reads this same config + the mocked isMoyasarEnabledForIos, so
// we can prove the evidence shape feeds its synchronous contract untouched.
const mockConfig = {
  initiativeGateway: { enabled: true },
  paymentGateway: {
    enabled: true,
    iosEnabled: true,
    provider: 'moyasar',
    currency: 'SAR',
    moyasar: { publishableKey: 'pk_test', secretKey: 'sk_test' },
  },
  financingRepayment: { enabled: false, gatewayEnabled: false },
};
jest.unstable_mockModule('../../../src/config/env.js', () => ({ config: mockConfig }));

const {
  getInitiativeGatewayOperationalReadiness,
  resetInitiativeGatewayReadinessCache,
  INITIATIVE_GATEWAY_READINESS_CODES,
} = await import('../../../src/services/initiativeGatewayReadiness.js');

const { getInitiativeGatewayReadiness, ROLLOUT_READINESS_CODES } = await import(
  '../../../src/services/rolloutReadiness.js'
);

const GENERIC_GATEWAY_CODE = 'PAYMENT_GATEWAY_RECONCILIATION_SCHEMA_NOT_READY';

const readySchemaRow = Object.freeze({
  payments_initiative_id_ready: true,
  donation_columns_ready: true,
  reversal_table_ready: true,
  reversal_columns_ready: true,
  fk_delete_restrict_ready: true,
  unique_indexes_ready: true,
  deferred_triggers_ready: true,
  enabled_triggers_ready: true,
  functions_ready: true,
});

const readyOperational = Object.freeze({ ready: true, code: null, checked_at: 'shared-ts' });

beforeEach(() => {
  jest.clearAllMocks();
  resetInitiativeGatewayReadinessCache();
  mockMoyasarEnabled = true;
  mockConfig.initiativeGateway.enabled = true;
  mockQuery.mockResolvedValue({ rows: [{ ...readySchemaRow }] });
  mockGatewayOperational.mockResolvedValue({ ...readyOperational });
});

describe('initiative gateway operational readiness — happy path + bounded cache', () => {
  test('is ready only when BOTH the initiative schema and the shared probe are ready', async () => {
    const first = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });
    const cached = await getInitiativeGatewayOperationalReadiness({ now: 30_000 });

    expect(first).toMatchObject({
      ready: true,
      code: null,
      evidence: { initiativeSchemaReady: true, gatewayOperationalReady: true },
    });
    expect(first.checked_at).toBe(new Date(1_000).toISOString());
    // Bounded TTL cache: the second call inside the window is served from cache.
    expect(cached).toEqual(first);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockGatewayOperational).toHaveBeenCalledTimes(1);
  });

  test('probes the real D02-A objects, delete-restrict FKs and enabled triggers', async () => {
    await getInitiativeGatewayOperationalReadiness({ now: 1_000 });
    const [sql, params] = mockQuery.mock.calls[0];

    // Delete-restrict FK semantics + deferrable constraint triggers + enabled flag.
    expect(sql).toContain("con.confdeltype = 'r'");
    expect(sql).toContain('t.tgdeferrable');
    expect(sql).toContain("t.tgenabled <> 'D'");
    expect(sql).toContain('t.tgconstraint <> 0');
    expect(sql).toContain('i.indpred IS NOT NULL');

    const flat = params.flat();
    for (const name of [
      'payment_id',
      'settlement_channel',
      'donation_id',
      'idempotency_key',
      'payments_initiative_id_fkey',
      'initiative_donations_payment_id_fkey',
      'uq_initiative_donations_payment',
      'uq_initiative_one_open_gateway_intent_per_payer',
      'trg_enforce_initiative_gateway_payment_bijection',
      'trg_enforce_initiative_gateway_donation_bijection',
      'trg_validate_initiative_donation_reversal_insert',
      'trg_prevent_initiative_donation_reversal_mutation',
      'trg_recalculate_initiative_amount_after_reversal',
      'trg_require_initiative_donation_evidence',
      'trg_protect_initiative_donation_review_audit',
      'trg_enforce_initiative_gateway_reversal_evidence',
      // The existing shared, readiness-probed guards must also be verified enabled.
      'trg_enforce_gateway_protocol_v2_state',
      'trg_enforce_gateway_capture_after_abandonment',
      'trg_prevent_gateway_managed_payment_delete',
      // Critical initiative functions.
      'recalculate_initiative_net_total',
      'enforce_initiative_gateway_payment_bijection',
      'enforce_initiative_gateway_donation_bijection',
      'validate_initiative_donation_reversal_insert',
    ]) {
      expect(flat).toContain(name);
    }
  });

  test('forwards forceRefresh to the shared operational probe', async () => {
    await getInitiativeGatewayOperationalReadiness({ forceRefresh: true, now: 5_000 });
    expect(mockGatewayOperational).toHaveBeenCalledWith(
      expect.objectContaining({ forceRefresh: true, now: 5_000 }),
    );
  });

  test('refreshes after TTL and on forceRefresh, failing closed on an incomplete schema', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ ...readySchemaRow }] })
      .mockResolvedValueOnce({ rows: [{ ...readySchemaRow, enabled_triggers_ready: false }] })
      .mockResolvedValueOnce({ rows: [{ ...readySchemaRow, deferred_triggers_ready: false }] });

    await expect(getInitiativeGatewayOperationalReadiness({ now: 1_000 }))
      .resolves.toMatchObject({ ready: true });
    await expect(getInitiativeGatewayOperationalReadiness({ now: 61_001 }))
      .resolves.toMatchObject({
        ready: false,
        code: INITIATIVE_GATEWAY_READINESS_CODES.SCHEMA_NOT_READY,
        evidence: { initiativeSchemaReady: false, gatewayOperationalReady: true },
      });
    await expect(getInitiativeGatewayOperationalReadiness({ forceRefresh: true, now: 62_000 }))
      .resolves.toMatchObject({
        ready: false,
        code: INITIATIVE_GATEWAY_READINESS_CODES.SCHEMA_NOT_READY,
      });
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  test('coalesces concurrent probes into one schema query and one shared probe', async () => {
    let resolveProbe;
    mockQuery.mockReturnValue(new Promise((resolve) => { resolveProbe = resolve; }));

    const first = getInitiativeGatewayOperationalReadiness({ forceRefresh: true, now: 1_000 });
    const second = getInitiativeGatewayOperationalReadiness({ now: 1_000 });
    resolveProbe({ rows: [{ ...readySchemaRow }] });

    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ ready: true }),
      expect.objectContaining({ ready: true }),
    ]);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockGatewayOperational).toHaveBeenCalledTimes(1);
  });

  test('the reset helper clears the cache so the next call re-probes', async () => {
    await getInitiativeGatewayOperationalReadiness({ now: 1_000 });
    resetInitiativeGatewayReadinessCache();
    await getInitiativeGatewayOperationalReadiness({ now: 1_500 });
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });
});

describe('initiative gateway operational readiness — fail-closed', () => {
  test('a schema query error fails closed as SCHEMA_NOT_READY without leaking the error', async () => {
    mockQuery.mockRejectedValue(new Error('relation "initiative_donation_reversals" does not exist'));

    const result = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });

    expect(result).toMatchObject({
      ready: false,
      code: INITIATIVE_GATEWAY_READINESS_CODES.SCHEMA_NOT_READY,
      evidence: { initiativeSchemaReady: false, gatewayOperationalReady: true },
    });
    expect(JSON.stringify(result)).not.toContain('does not exist');
  });

  test('an empty/malformed probe row fails closed', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await expect(getInitiativeGatewayOperationalReadiness({ now: 1_000 }))
      .resolves.toMatchObject({ ready: false, code: INITIATIVE_GATEWAY_READINESS_CODES.SCHEMA_NOT_READY });
  });

  test('non-boolean truthy probe values are not trusted (strict boolean only)', async () => {
    mockQuery.mockResolvedValue({
      rows: [{
        payments_initiative_id_ready: 'yes',
        donation_columns_ready: 1,
        reversal_table_ready: 'true',
        reversal_columns_ready: {},
        fk_delete_restrict_ready: 't',
        unique_indexes_ready: 'true',
        deferred_triggers_ready: 1,
        enabled_triggers_ready: 'true',
        functions_ready: 'true',
      }],
    });
    await expect(getInitiativeGatewayOperationalReadiness({ now: 1_000 }))
      .resolves.toMatchObject({ ready: false, code: INITIATIVE_GATEWAY_READINESS_CODES.SCHEMA_NOT_READY });
  });

  test('a ready schema but unready shared probe reports the OPERATIONAL code (distinct from generic)', async () => {
    mockGatewayOperational.mockResolvedValue({ ready: false, code: GENERIC_GATEWAY_CODE, checked_at: 'x' });

    const result = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });

    expect(result).toMatchObject({
      ready: false,
      code: INITIATIVE_GATEWAY_READINESS_CODES.OPERATIONAL_READINESS_UNVERIFIED,
      evidence: { initiativeSchemaReady: true, gatewayOperationalReady: false },
    });
    // Initiative-specific failure codes are distinct from the generic gateway one.
    expect(result.code).not.toBe(GENERIC_GATEWAY_CODE);
  });

  test('a thrown shared probe fails closed as unverified operational readiness', async () => {
    mockGatewayOperational.mockRejectedValue(new Error('postgres://user:pw@host/secret unreachable'));

    const result = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });

    expect(result).toMatchObject({
      ready: false,
      code: INITIATIVE_GATEWAY_READINESS_CODES.OPERATIONAL_READINESS_UNVERIFIED,
      evidence: { initiativeSchemaReady: true, gatewayOperationalReady: false },
    });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  test('schema failure takes precedence over an unready shared probe', async () => {
    mockQuery.mockResolvedValue({ rows: [{ ...readySchemaRow, reversal_table_ready: false }] });
    mockGatewayOperational.mockResolvedValue({ ready: false, code: GENERIC_GATEWAY_CODE, checked_at: 'x' });

    await expect(getInitiativeGatewayOperationalReadiness({ now: 1_000 }))
      .resolves.toMatchObject({
        ready: false,
        code: INITIATIVE_GATEWAY_READINESS_CODES.SCHEMA_NOT_READY,
      });
  });
});

describe('initiative gateway operational readiness — sanitized surface', () => {
  test('exposes only strict booleans, a sanitized code, checked_at and boolean evidence', async () => {
    mockGatewayOperational.mockResolvedValue({
      ready: true,
      code: null,
      checked_at: 'shared-ts',
      // A future shared probe field must never bleed into the initiative result.
      leaked_secret: 'sk_live_LEAK',
    });

    const result = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });

    expect(Object.keys(result).sort()).toEqual(['checked_at', 'code', 'evidence', 'ready']);
    expect(Object.keys(result.evidence).sort()).toEqual(['gatewayOperationalReady', 'initiativeSchemaReady']);
    expect(typeof result.ready).toBe('boolean');
    expect(typeof result.evidence.initiativeSchemaReady).toBe('boolean');
    expect(typeof result.evidence.gatewayOperationalReady).toBe('boolean');

    const serialized = JSON.stringify(result);
    for (const forbidden of [
      'sk_live_LEAK',
      'initiative_donation_reversals',
      'settlement_channel',
      'payments_initiative_id_fkey',
      'uq_initiative_one_open_gateway_intent_per_payer',
      'trg_validate_initiative_donation_reversal_insert',
      'pg_trigger',
      'confdeltype',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  test('the result object is frozen (immutable snapshot)', async () => {
    const result = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.evidence)).toBe(true);
  });
});

describe('initiative gateway operational readiness — evidence feeds the rollout contract', () => {
  test('ready evidence makes the synchronous rollout contract ready', async () => {
    const result = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });
    expect(getInitiativeGatewayReadiness(result.evidence)).toMatchObject({ ready: true, code: null });
  });

  test('a schema failure maps to the rollout SCHEMA_NOT_READY code', async () => {
    mockQuery.mockResolvedValue({ rows: [{ ...readySchemaRow, functions_ready: false }] });
    const result = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });
    expect(getInitiativeGatewayReadiness(result.evidence).code)
      .toBe(ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_SCHEMA_NOT_READY);
  });

  test('an operational failure maps to the rollout OPERATIONAL code', async () => {
    mockGatewayOperational.mockResolvedValue({ ready: false, code: GENERIC_GATEWAY_CODE, checked_at: 'x' });
    const result = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });
    expect(getInitiativeGatewayReadiness(result.evidence).code)
      .toBe(ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED);
  });
});

describe('initiative gateway operational readiness — independence', () => {
  test('a failing initiative probe never disables the shared readiness or mutates config', async () => {
    const configBefore = structuredClone(mockConfig);
    mockQuery.mockRejectedValue(new Error('initiative schema missing'));

    const result = await getInitiativeGatewayOperationalReadiness({ now: 1_000 });

    // The initiative failure is isolated: the shared probe was still consulted and
    // stays true, and nothing turned a flag on or reset the shared cache.
    expect(result.evidence).toEqual({ initiativeSchemaReady: false, gatewayOperationalReady: true });
    expect(mockResetMoyasarCache).not.toHaveBeenCalled();
    expect(mockConfig).toEqual(configBefore);
    expect(mockConfig.initiativeGateway.enabled).toBe(true);
    expect(mockConfig.financingRepayment).toEqual({ enabled: false, gatewayEnabled: false });
  });

  test('reading readiness never turns the initiative flag on when it is off', async () => {
    mockConfig.initiativeGateway.enabled = false;
    await getInitiativeGatewayOperationalReadiness({ now: 1_000 });
    expect(mockConfig.initiativeGateway.enabled).toBe(false);
  });
});
