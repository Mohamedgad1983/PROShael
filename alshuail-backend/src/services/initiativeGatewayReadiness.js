/**
 * Initiative gateway checkout operational readiness (fail-closed DB probe).
 *
 * This is the authoritative, initiative-specific capability probe for the schema
 * created by `migrations/20260831_initiative_gateway_foundation.sql` (D02-A). It
 * exists so a later member-only session creator can PROVE, at runtime, that the
 * additive initiative gateway foundation is actually present and armed before it
 * ever creates or arms an initiative gateway session — instead of trusting a
 * caller-supplied truthy flag.
 *
 * It composes with, and never duplicates, the generic reconciliation checks in
 * `getMoyasarGatewayOperationalReadiness()`: initiative checkout is ready only
 * when BOTH the initiative-specific schema AND the shared gateway operational
 * readiness are ready. The shared probe is only ever READ here; this module can
 * neither enable nor disable it, and a failure of the initiative probe never
 * mutates subscription/financing configuration or readiness.
 *
 * Security / independence contract (mirrors moyasarService / otpChallengeService):
 *   • Returns ONLY strict booleans, a stable sanitized machine code, `checked_at`
 *     and a boolean-only `evidence` shape. It NEVER surfaces SQL errors, object
 *     names, credentials, connection details, or raw probe rows.
 *   • Fails closed on ANY missing object, disabled trigger, malformed probe row
 *     or query error — the schema is "ready" only when every required check is
 *     exactly `true`.
 *   • Initiative-specific failure codes are DISTINCT from the generic gateway
 *     reconciliation failure code, so a caller can tell the two apart.
 *   • Bounded TTL cache + single-flight refresh + `forceRefresh` + an exported
 *     reset helper for tests, exactly like the existing readiness probes.
 *   • The returned `evidence` ({ initiativeSchemaReady, gatewayOperationalReady })
 *     is shaped to be passed straight into the synchronous
 *     `rolloutReadiness.getInitiativeGatewayReadiness(...)` contract; this module
 *     performs the database I/O that the synchronous contract deliberately does
 *     not, and does not change that contract.
 *
 * It adds NO route, NO controller and turns NO feature flag on.
 */

import { getMoyasarGatewayOperationalReadiness } from './moyasarService.js';

const INITIATIVE_GATEWAY_READINESS_TTL_MS = 60_000;

// Distinct from the generic PAYMENT_GATEWAY_RECONCILIATION_SCHEMA_NOT_READY, and
// intentionally identical to the sanitized codes rolloutReadiness already surfaces
// so a downstream consumer can map them 1:1 without a translation table.
export const INITIATIVE_GATEWAY_READINESS_CODES = Object.freeze({
  SCHEMA_NOT_READY: 'INITIATIVE_GATEWAY_SCHEMA_NOT_READY',
  OPERATIONAL_READINESS_UNVERIFIED: 'INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED',
});

// req 1 — the exact D02-A objects a session creator depends on. These names are
// used ONLY as query parameters; they are never echoed into a result.
const REQUIRED_DONATION_COLUMNS = Object.freeze(['payment_id', 'settlement_channel']);
const REQUIRED_REVERSAL_COLUMNS = Object.freeze([
  'donation_id', 'payment_id', 'initiative_id', 'member_id',
  'reversal_kind', 'target_payment_status', 'gateway_provider', 'gateway_payment_id',
  'provider_status', 'amount_minor', 'currency', 'provider_response',
  'provider_verified_at', 'evidence_source', 'idempotency_key',
]);
// Both foreign keys must exist AND carry ON DELETE RESTRICT (pg confdeltype 'r').
const REQUIRED_DELETE_RESTRICT_FKS = Object.freeze([
  Object.freeze({ relation: 'payments', name: 'payments_initiative_id_fkey' }),
  Object.freeze({ relation: 'initiative_donations', name: 'initiative_donations_payment_id_fkey' }),
]);
// Partial UNIQUE indexes: one donation per gateway payment, one open v2 intent.
const REQUIRED_UNIQUE_INDEXES = Object.freeze([
  'uq_initiative_donations_payment',
  'uq_initiative_one_open_gateway_intent_per_payer',
]);
// Commit-time bijection triggers: must be enabled, deferrable constraint triggers.
const REQUIRED_DEFERRED_CONSTRAINT_TRIGGERS = Object.freeze([
  Object.freeze({ relation: 'payments', name: 'trg_enforce_initiative_gateway_payment_bijection' }),
  Object.freeze({
    relation: 'initiative_donations',
    name: 'trg_enforce_initiative_gateway_donation_bijection',
  }),
]);
// The critical initiative reversal / evidence / immutability / net-total triggers.
const REQUIRED_INITIATIVE_TRIGGERS = Object.freeze([
  Object.freeze({ relation: 'initiative_donations', name: 'trg_require_initiative_donation_evidence' }),
  Object.freeze({
    relation: 'initiative_donations',
    name: 'trg_protect_initiative_donation_review_audit',
  }),
  Object.freeze({ relation: 'initiative_donations', name: 'update_initiative_amount_trigger' }),
  Object.freeze({
    relation: 'initiative_donation_reversals',
    name: 'trg_validate_initiative_donation_reversal_insert',
  }),
  Object.freeze({
    relation: 'initiative_donation_reversals',
    name: 'trg_prevent_initiative_donation_reversal_mutation',
  }),
  Object.freeze({
    relation: 'initiative_donation_reversals',
    name: 'trg_recalculate_initiative_amount_after_reversal',
  }),
  Object.freeze({ relation: 'payments', name: 'trg_enforce_initiative_gateway_reversal_evidence' }),
]);
// The shared, already readiness-probed gateway guards must stay enabled: the
// initiative migration widens their bodies in place and must not have dropped
// or disabled them.
const REQUIRED_SHARED_GATEWAY_TRIGGERS = Object.freeze([
  Object.freeze({ relation: 'payments', name: 'trg_enforce_gateway_protocol_v2_state' }),
  Object.freeze({ relation: 'payments', name: 'trg_enforce_gateway_capture_after_abandonment' }),
  Object.freeze({ relation: 'payments', name: 'trg_prevent_gateway_managed_payment_delete' }),
]);
// Every trigger that simply has to be enabled (initiative-specific + shared).
const REQUIRED_ENABLED_TRIGGERS = Object.freeze([
  ...REQUIRED_INITIATIVE_TRIGGERS,
  ...REQUIRED_SHARED_GATEWAY_TRIGGERS,
]);
// The critical NEW initiative functions (bijection / reversal / net-total).
const REQUIRED_INITIATIVE_FUNCTIONS = Object.freeze([
  'recalculate_initiative_net_total',
  'recalculate_initiative_amount_after_reversal',
  'enforce_initiative_gateway_reversal_evidence',
  'validate_initiative_donation_reversal_insert',
  'prevent_initiative_donation_reversal_mutation',
  'enforce_initiative_gateway_payment_bijection',
  'enforce_initiative_gateway_donation_bijection',
]);

// A single read-only catalog probe. Each output column is a strict boolean; the
// schema is ready only when every one is exactly `true`. Object names live in the
// bound parameters, never in the returned rows.
const INITIATIVE_SCHEMA_PROBE_SQL = `
  WITH required_fks(relation_name, constraint_name) AS (
    SELECT * FROM UNNEST($5::text[], $6::text[])
  ),
  required_deferred(relation_name, trigger_name) AS (
    SELECT * FROM UNNEST($10::text[], $11::text[])
  ),
  required_enabled(relation_name, trigger_name) AS (
    SELECT * FROM UNNEST($13::text[], $14::text[])
  )
  SELECT
    (
      to_regclass('public.payments') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM pg_attribute a
         WHERE a.attrelid = to_regclass('public.payments')
           AND a.attname = 'initiative_id'
           AND a.attnum > 0
           AND NOT a.attisdropped
      )
    ) AS payments_initiative_id_ready,
    (
      SELECT COUNT(*) = $2::int
        FROM pg_attribute a
       WHERE a.attrelid = to_regclass('public.initiative_donations')
         AND a.attname = ANY($1::text[])
         AND a.attnum > 0
         AND NOT a.attisdropped
    ) AS donation_columns_ready,
    (to_regclass('public.initiative_donation_reversals') IS NOT NULL) AS reversal_table_ready,
    (
      SELECT COUNT(*) = $4::int
        FROM pg_attribute a
       WHERE a.attrelid = to_regclass('public.initiative_donation_reversals')
         AND a.attname = ANY($3::text[])
         AND a.attnum > 0
         AND NOT a.attisdropped
    ) AS reversal_columns_ready,
    (
      SELECT COUNT(*) = $7::int
        FROM required_fks required
        JOIN pg_namespace n ON n.nspname = 'public'
        JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = required.relation_name
        JOIN pg_constraint con ON con.conrelid = c.oid
                              AND con.conname = required.constraint_name
                              AND con.contype = 'f'
                              AND con.confdeltype = 'r'
    ) AS fk_delete_restrict_ready,
    (
      SELECT COUNT(*) = $9::int
        FROM pg_index i
        JOIN pg_class idx ON idx.oid = i.indexrelid
       WHERE idx.relname = ANY($8::text[])
         AND i.indisunique
         AND i.indpred IS NOT NULL
    ) AS unique_indexes_ready,
    (
      SELECT COUNT(*) = $12::int
        FROM required_deferred required
        JOIN pg_namespace n ON n.nspname = 'public'
        JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = required.relation_name
        JOIN pg_trigger t ON t.tgrelid = c.oid
                         AND t.tgname = required.trigger_name
                         AND NOT t.tgisinternal
                         AND t.tgenabled <> 'D'
                         AND t.tgconstraint <> 0
                         AND t.tgdeferrable
    ) AS deferred_triggers_ready,
    (
      SELECT COUNT(*) = $15::int
        FROM required_enabled required
        JOIN pg_namespace n ON n.nspname = 'public'
        JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = required.relation_name
        JOIN pg_trigger t ON t.tgrelid = c.oid
                         AND t.tgname = required.trigger_name
                         AND NOT t.tgisinternal
                         AND t.tgenabled <> 'D'
    ) AS enabled_triggers_ready,
    (
      SELECT COUNT(DISTINCT p.proname) = $17::int
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
       WHERE p.proname = ANY($16::text[])
    ) AS functions_ready`;

const INITIATIVE_SCHEMA_PROBE_PARAMS = Object.freeze([
  REQUIRED_DONATION_COLUMNS,
  REQUIRED_DONATION_COLUMNS.length,
  REQUIRED_REVERSAL_COLUMNS,
  REQUIRED_REVERSAL_COLUMNS.length,
  REQUIRED_DELETE_RESTRICT_FKS.map((fk) => fk.relation),
  REQUIRED_DELETE_RESTRICT_FKS.map((fk) => fk.name),
  REQUIRED_DELETE_RESTRICT_FKS.length,
  REQUIRED_UNIQUE_INDEXES,
  REQUIRED_UNIQUE_INDEXES.length,
  REQUIRED_DEFERRED_CONSTRAINT_TRIGGERS.map((trigger) => trigger.relation),
  REQUIRED_DEFERRED_CONSTRAINT_TRIGGERS.map((trigger) => trigger.name),
  REQUIRED_DEFERRED_CONSTRAINT_TRIGGERS.length,
  REQUIRED_ENABLED_TRIGGERS.map((trigger) => trigger.relation),
  REQUIRED_ENABLED_TRIGGERS.map((trigger) => trigger.name),
  REQUIRED_ENABLED_TRIGGERS.length,
  REQUIRED_INITIATIVE_FUNCTIONS,
  REQUIRED_INITIATIVE_FUNCTIONS.length,
]);

let initiativeReadinessCache = null;
let initiativeReadinessRefresh = null;

const toIsoTimestamp = (nowMs) => new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString();

/**
 * Run the read-only catalog probe and collapse it to a single strict boolean.
 * Fails closed on a malformed row or ANY query error, and never lets an
 * underlying error escape (so object names / SQL detail can never leak).
 */
const probeInitiativeSchema = async ({ executeQuery }) => {
  try {
    const runQuery = executeQuery || (await import('./database.js')).query;
    const { rows } = await runQuery(INITIATIVE_SCHEMA_PROBE_SQL, [...INITIATIVE_SCHEMA_PROBE_PARAMS]);
    const probe = (rows && rows[0]) || {};
    return probe.payments_initiative_id_ready === true
      && probe.donation_columns_ready === true
      && probe.reversal_table_ready === true
      && probe.reversal_columns_ready === true
      && probe.fk_delete_restrict_ready === true
      && probe.unique_indexes_ready === true
      && probe.deferred_triggers_ready === true
      && probe.enabled_triggers_ready === true
      && probe.functions_ready === true;
  } catch {
    // Fail closed; never surface the underlying error detail.
    return false;
  }
};

/**
 * Read the shared gateway operational readiness without duplicating its checks.
 * Any throw or malformed shape collapses to a fail-closed `false`.
 */
const probeSharedGatewayOperational = async ({ forceRefresh, executeQuery, now }) => {
  try {
    const operational = await getMoyasarGatewayOperationalReadiness({ forceRefresh, executeQuery, now });
    return operational?.ready === true;
  } catch {
    return false;
  }
};

/**
 * Fail-closed operational readiness for starting new initiative gateway
 * checkouts. Ready ONLY when the initiative-specific D02-A schema is fully
 * present AND the shared Moyasar reconciliation operational probe is ready.
 *
 * The result is cached for a bounded TTL and refreshed single-flight, mirroring
 * `getMoyasarGatewayOperationalReadiness`. `forceRefresh` is propagated to the
 * shared probe so a startup/verification caller re-checks both layers at once.
 *
 * @param {{ forceRefresh?: boolean, executeQuery?: Function, now?: number }} [options]
 * @returns {Promise<{
 *   ready: boolean,
 *   code: string|null,
 *   checked_at: string,
 *   evidence: { initiativeSchemaReady: boolean, gatewayOperationalReady: boolean },
 * }>}
 */
export const getInitiativeGatewayOperationalReadiness = async ({
  forceRefresh = false,
  executeQuery = null,
  now = Date.now(),
} = {}) => {
  const nowMs = Number(now);
  const cacheAgeMs = initiativeReadinessCache
    ? nowMs - initiativeReadinessCache.checkedAtMs
    : null;
  if (
    !forceRefresh
    && initiativeReadinessCache
    && Number.isFinite(nowMs)
    && cacheAgeMs >= 0
    && cacheAgeMs < INITIATIVE_GATEWAY_READINESS_TTL_MS
  ) {
    return initiativeReadinessCache.result;
  }
  if (initiativeReadinessRefresh) {
    return initiativeReadinessRefresh;
  }

  const refresh = (async () => {
    const checkedAtMs = Number.isFinite(nowMs) ? nowMs : Date.now();
    const initiativeSchemaReady = await probeInitiativeSchema({ executeQuery });
    const gatewayOperationalReady = await probeSharedGatewayOperational({
      forceRefresh,
      executeQuery,
      now: checkedAtMs,
    });

    const ready = initiativeSchemaReady && gatewayOperationalReady;
    let code = null;
    if (!ready) {
      code = !initiativeSchemaReady
        ? INITIATIVE_GATEWAY_READINESS_CODES.SCHEMA_NOT_READY
        : INITIATIVE_GATEWAY_READINESS_CODES.OPERATIONAL_READINESS_UNVERIFIED;
    }

    const result = Object.freeze({
      ready,
      code,
      checked_at: toIsoTimestamp(checkedAtMs),
      evidence: Object.freeze({
        initiativeSchemaReady,
        gatewayOperationalReady,
      }),
    });

    initiativeReadinessCache = { checkedAtMs, result };
    return result;
  })();

  initiativeReadinessRefresh = refresh;
  try {
    return await refresh;
  } finally {
    if (initiativeReadinessRefresh === refresh) {
      initiativeReadinessRefresh = null;
    }
  }
};

export const resetInitiativeGatewayReadinessCache = () => {
  initiativeReadinessCache = null;
  initiativeReadinessRefresh = null;
};

export default {
  INITIATIVE_GATEWAY_READINESS_CODES,
  getInitiativeGatewayOperationalReadiness,
  resetInitiativeGatewayReadinessCache,
};
