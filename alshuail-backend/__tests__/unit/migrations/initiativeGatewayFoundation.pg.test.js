import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const { Client } = pg;

// This rehearsal proves the additive migration on real PostgreSQL: it applies
// and RE-APPLIES the forward-only file (repeat-safe), then exercises the
// commit-time bijection, manual-vs-gateway separation, immutability, exact
// reversal ledger, one-open-intent uniqueness, the widened alias boundary and
// idempotent net totals. It skips cleanly unless explicitly pointed at a codex
// disposable database, so a normal unit run never touches a real server.
const enabled = process.env.INITIATIVE_GATEWAY_FOUNDATION_PG_REHEARSAL === '1';
const databaseName = process.env.DATABASE_URL
  ? new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '')
  : process.env.DB_NAME || '';

if (enabled && !/^codex_gateway_reconciliation_[a-z0-9_]+$/.test(databaseName)) {
  throw new Error(
    'Refusing initiative gateway foundation rehearsal outside a codex disposable database'
  );
}

const describeRehearsal = enabled ? describe : describe.skip;

const migrationUrl = new URL(
  '../../../migrations/20260831_initiative_gateway_foundation.sql',
  import.meta.url
);

describeRehearsal('initiative gateway foundation on real PostgreSQL', () => {
  let client;
  const payer = randomUUID();
  const otherMember = randomUUID();
  const initiativeId = randomUUID();
  const otherInitiativeId = randomUUID();
  const receiptId = randomUUID();
  const cleanupPaymentIds = [];
  const cleanupDonationIds = [];
  const cleanupInitiativeIds = [initiativeId, otherInitiativeId];

  const providerPaid = (paymentId, amountMinor) => JSON.stringify({
    id: paymentId,
    given_id: paymentId,
    status: 'paid',
    amount: amountMinor,
    captured: amountMinor,
    refunded: 0,
    currency: 'SAR',
  });

  async function insertPrepared(runner, paymentId, initiative, amountMinor, member = payer) {
    cleanupPaymentIds.push(paymentId);
    await runner.query(
      `INSERT INTO payments (
         id, payer_id, beneficiary_id, amount, currency, category, initiative_id,
         payment_method, status, gateway_provider, gateway_payment_id,
         gateway_status, gateway_amount_minor, gateway_currency, gateway_response,
         gateway_protocol_version
       ) VALUES (
         $1, $2, $2, $3, 'SAR', 'initiative', $4,
         'moyasar', 'pending', 'moyasar', $1::uuid::text,
         'prepared_v2', $5, 'SAR', '{}'::jsonb, 2
       )`,
      [paymentId, member, amountMinor / 100, initiative, amountMinor]
    );
  }

  async function driveToPaid(runner, paymentId, amountMinor) {
    await runner.query(
      `UPDATE payments SET status = 'pending_verification',
              gateway_status = 'submission_started',
              gateway_submission_started_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [paymentId]
    );
    await runner.query(
      `UPDATE payments SET status = 'paid', gateway_status = 'paid',
              gateway_verified_at = NOW(), gateway_response = $2::jsonb,
              processed_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [paymentId, providerPaid(paymentId, amountMinor)]
    );
  }

  async function insertGatewayDonation(runner, donationId, paymentId, initiative, amountMinor, member = payer) {
    cleanupDonationIds.push(donationId);
    await runner.query(
      `INSERT INTO initiative_donations (
         id, initiative_id, member_id, amount, payment_method, status,
         settlement_channel, payment_id
       ) VALUES ($1, $2, $3, $4, 'moyasar', 'confirmed', 'gateway', $5)`,
      [donationId, initiative, member, amountMinor / 100, paymentId]
    );
  }

  async function settle(runner, paymentId, donationId, initiative, amountMinor, member = payer) {
    await insertPrepared(runner, paymentId, initiative, amountMinor, member);
    await driveToPaid(runner, paymentId, amountMinor);
    await insertGatewayDonation(runner, donationId, paymentId, initiative, amountMinor, member);
  }

  beforeAll(async () => {
    client = new Client(
      process.env.DATABASE_URL
        ? { connectionString: process.env.DATABASE_URL }
        : {
            host: process.env.DB_HOST,
            port: Number(process.env.DB_PORT || 5432),
            database: process.env.DB_NAME,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
          }
    );
    await client.connect();

    // Apply, then RE-APPLY: the forward-only file must be repeat-safe.
    const migration = await readFile(migrationUrl, 'utf8');
    await client.query(migration);
    await client.query(migration);

    await client.query(
      `INSERT INTO members (id, full_name, status, current_balance)
       VALUES ($1, 'Codex initiative gateway payer', 'active', 500)`,
      [payer]
    );
    await client.query(
      `INSERT INTO members (id, full_name, status, current_balance)
       VALUES ($1, 'Codex initiative gateway other', 'active', 0)`,
      [otherMember]
    );
    await client.query(
      `INSERT INTO initiatives (id, title, status, current_amount, collected_amount)
       VALUES ($1, 'Codex initiative gateway', 'active', 0, 0)`,
      [initiativeId]
    );
    await client.query(
      `INSERT INTO initiatives (id, title, status, current_amount, collected_amount)
       VALUES ($1, 'Codex initiative gateway other', 'active', 0, 0)`,
      [otherInitiativeId]
    );
    await client.query(
      `INSERT INTO documents_metadata (
         id, member_id, uploaded_by, title, category, file_path, file_size,
         file_type, original_name, status
       ) VALUES ($1, $2, $2, 'Codex receipt', 'receipts', $3,
                 20, 'image/jpeg', 'receipt.jpg', 'active')`,
      [receiptId, payer, `${payer}/receipts/gateway.jpg`]
    );
  });

  afterAll(async () => {
    if (client) {
      try {
        await client.query('BEGIN');
        await client.query("SET LOCAL session_replication_role = 'replica'");
        await client.query('DELETE FROM initiative_donation_reversals WHERE payment_id = ANY($1::uuid[])', [cleanupPaymentIds]);
        await client.query('DELETE FROM initiative_donations WHERE id = ANY($1::uuid[])', [cleanupDonationIds]);
        await client.query('DELETE FROM payments WHERE id = ANY($1::uuid[])', [cleanupPaymentIds]);
        await client.query('DELETE FROM documents_metadata WHERE id = $1', [receiptId]);
        await client.query('DELETE FROM initiatives WHERE id = ANY($1::uuid[])', [cleanupInitiativeIds]);
        await client.query('DELETE FROM members WHERE id = ANY($1::uuid[])', [[payer, otherMember]]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
      await client.end();
    }
  });

  test('installs the additive objects and stays repeat-safe on re-apply', async () => {
    const probe = await client.query(
      `SELECT
         (SELECT COUNT(*)::int FROM information_schema.columns
           WHERE table_name = 'payments' AND column_name = 'initiative_id') AS payments_initiative_id,
         (SELECT COUNT(*)::int FROM information_schema.columns
           WHERE table_name = 'initiative_donations' AND column_name = 'payment_id') AS donation_payment_id,
         (SELECT COUNT(*)::int FROM information_schema.columns
           WHERE table_name = 'initiative_donations' AND column_name = 'settlement_channel') AS settlement_channel,
         (SELECT COUNT(*)::int FROM information_schema.tables
           WHERE table_name = 'initiative_donation_reversals') AS reversal_table,
         (SELECT COUNT(*)::int FROM pg_trigger
           WHERE tgname = 'trg_enforce_initiative_gateway_payment_bijection'
             AND tgconstraint <> 0 AND tgdeferrable) AS deferred_payment_bijection,
         (SELECT COUNT(*)::int FROM pg_trigger
           WHERE tgname = 'trg_enforce_initiative_gateway_donation_bijection'
             AND tgconstraint <> 0 AND tgdeferrable) AS deferred_donation_bijection,
         (SELECT COUNT(*)::int FROM pg_indexes
           WHERE indexname = 'uq_initiative_one_open_gateway_intent_per_payer') AS open_intent_index`
    );
    expect(probe.rows[0]).toEqual({
      payments_initiative_id: 1,
      donation_payment_id: 1,
      settlement_channel: 1,
      reversal_table: 1,
      deferred_payment_bijection: 1,
      deferred_donation_bijection: 1,
      open_intent_index: 1,
    });

    // The readiness-probed trigger names are preserved untouched.
    const readiness = await client.query(
      `SELECT tgname FROM pg_trigger
        WHERE tgname IN (
          'trg_enforce_gateway_protocol_v2_state',
          'trg_enforce_gateway_capture_after_abandonment',
          'trg_prevent_gateway_managed_payment_delete'
        )
        ORDER BY tgname`
    );
    expect(readiness.rows.map((r) => r.tgname)).toEqual([
      'trg_enforce_gateway_capture_after_abandonment',
      'trg_enforce_gateway_protocol_v2_state',
      'trg_prevent_gateway_managed_payment_delete',
    ]);
  });

  test('settles a gateway contribution atomically and nets the initiative total', async () => {
    const paymentId = randomUUID();
    const donationId = randomUUID();
    await client.query('BEGIN');
    await settle(client, paymentId, donationId, initiativeId, 15000);
    await client.query('COMMIT');

    const state = await client.query(
      `SELECT
         (SELECT status FROM payments WHERE id = $1) AS payment_status,
         (SELECT status FROM initiative_donations WHERE id = $2) AS donation_status,
         (SELECT settlement_channel FROM initiative_donations WHERE id = $2) AS channel,
         (SELECT current_amount FROM initiatives WHERE id = $3) AS current_amount,
         (SELECT collected_amount FROM initiatives WHERE id = $3) AS collected_amount,
         (SELECT current_balance FROM members WHERE id = $4) AS member_balance`,
      [paymentId, donationId, initiativeId, payer]
    );
    expect(state.rows[0]).toEqual(expect.objectContaining({
      payment_status: 'paid',
      donation_status: 'confirmed',
      channel: 'gateway',
      current_amount: '150.00',
      collected_amount: '150.00',
      // An initiative contribution must never touch the subscription balance.
      member_balance: '500.00',
    }));
  });

  test('commit-time bijection rejects a paid payment with no donation', async () => {
    const paymentId = randomUUID();
    await client.query('BEGIN');
    await insertPrepared(client, paymentId, initiativeId, 8000);
    await driveToPaid(client, paymentId, 8000);
    await expect(client.query('COMMIT')).rejects.toMatchObject({ code: '23514' });
  });

  test('commit-time bijection rejects a gateway donation with no paid payment', async () => {
    const paymentId = randomUUID();
    const donationId = randomUUID();
    await client.query('BEGIN');
    await insertPrepared(client, paymentId, initiativeId, 9000); // stays pending
    await insertGatewayDonation(client, donationId, paymentId, initiativeId, 9000);
    await expect(client.query('COMMIT')).rejects.toMatchObject({ code: '23514' });
  });

  test('commit-time bijection rejects an amount mismatch', async () => {
    const paymentId = randomUUID();
    const donationId = randomUUID();
    await client.query('BEGIN');
    await insertPrepared(client, paymentId, initiativeId, 12000);
    await driveToPaid(client, paymentId, 12000);
    // Donation amount does not match the paid payment.
    await insertGatewayDonation(client, donationId, paymentId, initiativeId, 11900);
    await expect(client.query('COMMIT')).rejects.toMatchObject({ code: '23514' });
  });

  test('commit-time bijection rejects a cross-member donation', async () => {
    const paymentId = randomUUID();
    const donationId = randomUUID();
    await client.query('BEGIN');
    // The payer settles the payment...
    await insertPrepared(client, paymentId, initiativeId, 12000, payer);
    await driveToPaid(client, paymentId, 12000);
    // ...but the gateway donation is recorded for a different member.
    await insertGatewayDonation(client, donationId, paymentId, initiativeId, 12000, otherMember);
    await expect(client.query('COMMIT')).rejects.toMatchObject({ code: '23514' });
  });

  test('manual donations require a receipt; gateway donations must not carry one', async () => {
    await client.query('BEGIN');
    await expect(client.query(
      `INSERT INTO initiative_donations (id, initiative_id, member_id, amount, payment_method, status)
       VALUES ($1, $2, $3, 100, 'bank_transfer', 'pending')`,
      [randomUUID(), initiativeId, payer]
    )).rejects.toMatchObject({ code: '23514' });
    await client.query('ROLLBACK');

    const paymentId = randomUUID();
    await client.query('BEGIN');
    await insertPrepared(client, paymentId, initiativeId, 7000);
    await driveToPaid(client, paymentId, 7000);
    await expect(client.query(
      `INSERT INTO initiative_donations (
         id, initiative_id, member_id, amount, payment_method, status,
         settlement_channel, payment_id, receipt_document_id
       ) VALUES ($1, $2, $3, 70, 'moyasar', 'confirmed', 'gateway', $4, $5)`,
      [randomUUID(), initiativeId, payer, paymentId, receiptId]
    )).rejects.toMatchObject({ code: '23514' });
    await client.query('ROLLBACK');
  });

  test('enforces one open protocol-v2 gateway intent per payer/initiative', async () => {
    const first = randomUUID();
    const second = randomUUID();
    await client.query('BEGIN');
    await insertPrepared(client, first, otherInitiativeId, 5000);
    await expect(insertPrepared(client, second, otherInitiativeId, 6000))
      .rejects.toMatchObject({ code: '23505' });
    await client.query('ROLLBACK');
  });

  test('widens the electronic alias boundary for initiative only', async () => {
    // Initiative canonical prepared session is accepted.
    const initiativePayment = randomUUID();
    await client.query('BEGIN');
    await insertPrepared(client, initiativePayment, otherInitiativeId, 4000);
    await client.query('ROLLBACK');

    // Diya and general electronic aliases stay rejected.
    for (const category of ['diya', 'general']) {
      await client.query('BEGIN');
      await expect(client.query(
        `INSERT INTO payments (
           id, payer_id, beneficiary_id, amount, currency, category,
           payment_method, status, gateway_provider, gateway_payment_id,
           gateway_status, gateway_amount_minor, gateway_currency,
           gateway_response, gateway_protocol_version
         ) VALUES (
           $1, $2, $2, 40, 'SAR', $3,
           'apple_pay', 'pending', 'moyasar', $1::uuid::text,
           'prepared_v2', 4000, 'SAR', '{}'::jsonb, 2
         )`,
        [randomUUID(), payer, category]
      )).rejects.toMatchObject({ code: '23514' });
      await client.query('ROLLBACK');
    }
  });

  test('reverses exactly once, nets to zero, and freezes the reversed evidence', async () => {
    const paymentId = randomUUID();
    const donationId = randomUUID();
    await client.query('BEGIN');
    await settle(client, paymentId, donationId, initiativeId, 20000);
    await client.query('COMMIT');

    const idempotencyKey = `initiative-payment:${paymentId}:provider-reversal`;
    const partialEvidence = JSON.stringify({
      id: paymentId, given_id: paymentId, status: 'refunded', amount: 20000,
      currency: 'SAR', refunded: 5000, refunded_at: new Date().toISOString(),
    });
    const fullEvidence = JSON.stringify({
      id: paymentId, given_id: paymentId, status: 'refunded', amount: 20000,
      currency: 'SAR', refunded: 20000, refunded_at: new Date().toISOString(),
    });

    // A partial refund can never be recorded as a full reversal.
    await client.query('BEGIN');
    await expect(client.query(
      `INSERT INTO initiative_donation_reversals (
         id, donation_id, payment_id, initiative_id, member_id, reversal_kind,
         target_payment_status, gateway_provider, gateway_payment_id,
         provider_status, amount_minor, currency, provider_response,
         provider_verified_at, evidence_source, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, 'refund', 'refunded', 'moyasar', $3::uuid::text,
                 'refunded', 20000, 'SAR', $6::jsonb, NOW(), 'reconciliation', $7)`,
      [randomUUID(), donationId, paymentId, initiativeId, payer, partialEvidence, idempotencyKey]
    )).rejects.toMatchObject({ code: '23514' });
    await client.query('ROLLBACK');

    // Exact full reversal: insert the ledger, then move the payment to refunded.
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO initiative_donation_reversals (
         id, donation_id, payment_id, initiative_id, member_id, reversal_kind,
         target_payment_status, gateway_provider, gateway_payment_id,
         provider_status, amount_minor, currency, provider_response,
         provider_verified_at, evidence_source, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, 'refund', 'refunded', 'moyasar', $3::uuid::text,
                 'refunded', 20000, 'SAR', $6::jsonb, NOW(), 'reconciliation', $7)`,
      [randomUUID(), donationId, paymentId, initiativeId, payer, fullEvidence, idempotencyKey]
    );
    await client.query(
      `UPDATE payments SET status = 'refunded', gateway_status = 'refunded',
              gateway_verified_at = NOW(), gateway_response = $2::jsonb, updated_at = NOW()
        WHERE id = $1`,
      [paymentId, fullEvidence]
    );
    await client.query('COMMIT');

    const afterReversal = await client.query(
      `SELECT
         (SELECT status FROM payments WHERE id = $1) AS payment_status,
         (SELECT current_amount FROM initiatives WHERE id = $2) AS current_amount,
         (SELECT COUNT(*)::int FROM initiative_donation_reversals WHERE payment_id = $1) AS reversal_count`,
      [paymentId, initiativeId]
    );
    // 150 from the earlier settled contribution remains; this 200 nets to 0.
    expect(afterReversal.rows[0]).toEqual({
      payment_status: 'refunded',
      current_amount: '150.00',
      reversal_count: 1,
    });

    const reversal = await client.query(
      'SELECT id FROM initiative_donation_reversals WHERE payment_id = $1',
      [paymentId]
    );
    // A second reversal is impossible. The BEFORE-insert validation trigger is
    // the earlier, stronger boundary: reversal evidence may only be appended
    // while the payment is 'paid', and it is now 'refunded', so it is rejected
    // with 23514 before the UNIQUE(payment_id) constraint (23505) is reached.
    await client.query('BEGIN');
    await expect(client.query(
      `INSERT INTO initiative_donation_reversals (
         id, donation_id, payment_id, initiative_id, member_id, reversal_kind,
         target_payment_status, gateway_provider, gateway_payment_id,
         provider_status, amount_minor, currency, provider_response,
         provider_verified_at, evidence_source, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, 'refund', 'refunded', 'moyasar', $3::uuid::text,
                 'refunded', 20000, 'SAR', $6::jsonb, NOW(), 'reconciliation', $7)`,
      [randomUUID(), donationId, paymentId, initiativeId, payer, fullEvidence, idempotencyKey]
    )).rejects.toMatchObject({ code: '23514' });
    await client.query('ROLLBACK');

    // The reversal ledger and reversed payment are immutable evidence.
    await client.query('BEGIN');
    await expect(client.query(
      'UPDATE initiative_donation_reversals SET amount_minor = amount_minor WHERE id = $1',
      [reversal.rows[0].id]
    )).rejects.toMatchObject({ code: '23514' });
    await client.query('ROLLBACK');

    await client.query('BEGIN');
    await expect(client.query('DELETE FROM payments WHERE id = $1', [paymentId]))
      .rejects.toMatchObject({ code: '23514' });
    await client.query('ROLLBACK');

    await client.query('BEGIN');
    await expect(client.query(
      "UPDATE initiative_donations SET amount = 1 WHERE id = $1",
      [donationId]
    )).rejects.toMatchObject({ code: '23514' });
    await client.query('ROLLBACK');
  });

  test('nets manual + gateway contributions minus reversals idempotently', async () => {
    // Fresh initiative to isolate the net-total arithmetic.
    const netInitiative = randomUUID();
    cleanupInitiativeIds.push(netInitiative);
    await client.query(
      `INSERT INTO initiatives (id, title, status, current_amount, collected_amount)
       VALUES ($1, 'Codex net total', 'active', 0, 0)`,
      [netInitiative]
    );
    const manualDonation = randomUUID();
    const gatewayPayment = randomUUID();
    const gatewayDonation = randomUUID();

    await client.query('BEGIN');
    // Manual approved contribution (bank transfer + owned active receipt).
    cleanupDonationIds.push(manualDonation);
    await client.query(
      `INSERT INTO initiative_donations (
         id, initiative_id, member_id, amount, payment_method, status,
         settlement_channel, receipt_document_id, approved_by, approval_date
       ) VALUES ($1, $2, $3, 300, 'bank_transfer', 'completed',
                 'manual_bank_transfer', $4, $3, NOW())`,
      [manualDonation, netInitiative, payer, receiptId]
    );
    await settle(client, gatewayPayment, gatewayDonation, netInitiative, 25000);
    await client.query('COMMIT');

    const beforeReversal = await client.query(
      'SELECT current_amount FROM initiatives WHERE id = $1',
      [netInitiative]
    );
    expect(beforeReversal.rows[0].current_amount).toBe('550.00'); // 300 + 250

    const idempotencyKey = `initiative-payment:${gatewayPayment}:provider-reversal`;
    const fullEvidence = JSON.stringify({
      id: gatewayPayment, given_id: gatewayPayment, status: 'refunded', amount: 25000,
      currency: 'SAR', refunded: 25000, refunded_at: new Date().toISOString(),
    });
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO initiative_donation_reversals (
         id, donation_id, payment_id, initiative_id, member_id, reversal_kind,
         target_payment_status, gateway_provider, gateway_payment_id,
         provider_status, amount_minor, currency, provider_response,
         provider_verified_at, evidence_source, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, 'refund', 'refunded', 'moyasar', $3::uuid::text,
                 'refunded', 25000, 'SAR', $6::jsonb, NOW(), 'reconciliation', $7)`,
      [randomUUID(), gatewayDonation, gatewayPayment, netInitiative, payer, fullEvidence, idempotencyKey]
    );
    await client.query(
      `UPDATE payments SET status = 'refunded', gateway_status = 'refunded',
              gateway_verified_at = NOW(), gateway_response = $2::jsonb, updated_at = NOW()
        WHERE id = $1`,
      [gatewayPayment, fullEvidence]
    );
    await client.query('COMMIT');

    const afterReversal = await client.query(
      'SELECT current_amount, collected_amount FROM initiatives WHERE id = $1',
      [netInitiative]
    );
    // Only the manual 300 remains once the gateway 250 is fully reversed.
    // Compare exact numeric values: collected_amount is an unqualified NUMERIC in
    // the fixture schema, so its text form (e.g. '300.0000000000000000') differs
    // from current_amount's NUMERIC(14,2) '300.00' while both equal exactly 300.
    expect(Number(afterReversal.rows[0].current_amount)).toBe(300);
    expect(Number(afterReversal.rows[0].collected_amount)).toBe(300);
  });
});
