import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';

// This rehearsal proves the initiative gateway readiness probe on real
// PostgreSQL: against a fully-migrated disposable database it reports ready, then
// — inside a single transaction — it DISABLES one initiative-only trigger and
// proves initiative readiness flips to false while the shared Moyasar operational
// probe stays true, then rolls back and proves readiness recovers. It is
// hard-gated to a codex disposable database and skips cleanly (no connection)
// during a normal unit run, so it never touches a real server.
const enabled = process.env.INITIATIVE_GATEWAY_READINESS_PG_REHEARSAL === '1';
const databaseName = process.env.DATABASE_URL
  ? new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '')
  : process.env.DB_NAME || '';

if (enabled && !/^codex_gateway_reconciliation_[a-z0-9_]+$/.test(databaseName)) {
  throw new Error(
    'Refusing initiative gateway readiness rehearsal outside a codex disposable database'
  );
}

// A brand-new, initiative-only guard from the D02-A migration. Disabling it can
// never affect the shared subscription/financing gateway guards.
const INITIATIVE_ONLY_TRIGGER = 'trg_validate_initiative_donation_reversal_insert';
const INITIATIVE_ONLY_TRIGGER_TABLE = 'public.initiative_donation_reversals';

const describeRehearsal = enabled ? describe : describe.skip;

describeRehearsal('initiative gateway readiness on real PostgreSQL', () => {
  let client;
  let pool;
  let executeQuery;
  let getInitiativeGatewayOperationalReadiness;
  let resetInitiativeGatewayReadinessCache;
  let getMoyasarGatewayOperationalReadiness;
  let resetMoyasarGatewayOperationalReadinessCache;

  beforeAll(async () => {
    const database = await import('../../../src/services/database.js');
    ({ pool } = database);
    client = await database.getClient();
    // Pin every readiness probe to this single connection so the uncommitted
    // DISABLE TRIGGER below is actually visible to the probe queries.
    executeQuery = (text, params) => client.query(text, params);

    ({
      getInitiativeGatewayOperationalReadiness,
      resetInitiativeGatewayReadinessCache,
    } = await import('../../../src/services/initiativeGatewayReadiness.js'));
    ({
      getMoyasarGatewayOperationalReadiness,
      resetMoyasarGatewayOperationalReadinessCache,
    } = await import('../../../src/services/moyasarService.js'));

    resetInitiativeGatewayReadinessCache();
    resetMoyasarGatewayOperationalReadinessCache();
  });

  afterAll(async () => {
    if (client) {
      // Best-effort: make sure no rehearsal transaction is left open.
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
    if (pool) { await pool.end(); }
  });

  test('reports ready against the fully-migrated disposable database', async () => {
    const readiness = await getInitiativeGatewayOperationalReadiness({
      forceRefresh: true,
      executeQuery,
    });
    expect(readiness).toMatchObject({
      ready: true,
      code: null,
      evidence: { initiativeSchemaReady: true, gatewayOperationalReady: true },
    });

    // The shared operational probe is independently ready on the same database.
    await expect(getMoyasarGatewayOperationalReadiness({ forceRefresh: true, executeQuery }))
      .resolves.toMatchObject({ ready: true, code: null });
  });

  test('a disabled initiative-only trigger flips initiative readiness false but not the shared probe', async () => {
    await client.query('BEGIN');
    try {
      await client.query(
        `ALTER TABLE ${INITIATIVE_ONLY_TRIGGER_TABLE} DISABLE TRIGGER ${INITIATIVE_ONLY_TRIGGER}`
      );

      const duringDisable = await getInitiativeGatewayOperationalReadiness({
        forceRefresh: true,
        executeQuery,
      });
      expect(duringDisable).toMatchObject({
        ready: false,
        code: 'INITIATIVE_GATEWAY_SCHEMA_NOT_READY',
        evidence: { initiativeSchemaReady: false, gatewayOperationalReady: true },
      });

      // The shared Moyasar operational readiness is unaffected by an
      // initiative-only trigger being disabled.
      await expect(getMoyasarGatewayOperationalReadiness({ forceRefresh: true, executeQuery }))
        .resolves.toMatchObject({ ready: true, code: null });
    } finally {
      // Roll back so the disposable database is left exactly as migrated.
      await client.query('ROLLBACK');
    }

    const recovered = await getInitiativeGatewayOperationalReadiness({
      forceRefresh: true,
      executeQuery,
    });
    expect(recovered).toMatchObject({
      ready: true,
      code: null,
      evidence: { initiativeSchemaReady: true, gatewayOperationalReady: true },
    });
  });
});
