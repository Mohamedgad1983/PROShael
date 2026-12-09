import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Client } = pg;
const enabled = process.env.INITIATIVE_GATEWAY_LIFECYCLE_PG_REHEARSAL === '1';
const databaseName = process.env.DATABASE_URL
  ? new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '')
  : process.env.DB_NAME || '';

if (enabled && !/^codex_gateway_reconciliation_[a-z0-9_]+$/.test(databaseName)) {
  throw new Error('Refusing initiative gateway lifecycle rehearsal outside a codex disposable database');
}

const describeRehearsal = enabled ? describe : describe.skip;

describeRehearsal('initiative gateway lifecycle service on real PostgreSQL', () => {
  let setupClient;
  let databasePool;
  let createInitiativeGatewayIntent;
  let armInitiativeGatewayIntent;
  let settleInitiativeGatewayPayment;
  let reverseSettledInitiativePayment;
  const memberId = randomUUID();
  const initiativeId = randomUUID();
  const paymentIds = [];

  const readinessDeps = {
    getOperationalReadiness: () => ({
      ready: true,
      evidence: { initiativeSchemaReady: true, gatewayOperationalReady: true },
    }),
    evaluateRolloutReadiness: () => ({ ready: true }),
    getCheckoutConfig: () => ({ provider: 'moyasar', currency: 'SAR', publishableKey: 'pk_test' }),
    getGatewayConfig: () => ({
      currency: 'SAR',
      reconciliationEnabled: true,
      moyasar: { webhookSecret: 'whsec_test' },
    }),
  };

  beforeAll(async () => {
    setupClient = new Client({ connectionString: process.env.DATABASE_URL });
    await setupClient.connect();

    const service = await import('../../../src/services/initiativeGatewayService.js');
    const database = await import('../../../src/services/database.js');
    ({
      createInitiativeGatewayIntent,
      armInitiativeGatewayIntent,
      settleInitiativeGatewayPayment,
    } = service);
    ({ reverseSettledInitiativePayment } = await import(
      '../../../src/services/initiativeGatewayReversalService.js'
    ));
    databasePool = database.pool;

    await setupClient.query(
      `INSERT INTO members (id, full_name, status, current_balance)
       VALUES ($1, 'Codex D03-B lifecycle member', 'active', 725)`,
      [memberId],
    );
    await setupClient.query(
      `INSERT INTO initiatives (
         id, title, title_ar, title_en, status, current_amount, collected_amount,
         min_contribution, max_contribution
       ) VALUES ($1, 'Codex D03-B lifecycle initiative', 'مبادرة D03-B',
                 'D03-B initiative', 'active', 0, 0, 50, 50000)`,
      [initiativeId],
    );
  });

  afterAll(async () => {
    if (setupClient) {
      await setupClient.query('BEGIN');
      await setupClient.query("SET LOCAL session_replication_role = 'replica'");
      await setupClient.query(
        `DELETE FROM notification_delivery_attempts
          WHERE outbox_id IN (
            SELECT id FROM notification_outbox WHERE member_id = $1
          )`,
        [memberId],
      );
      await setupClient.query('DELETE FROM notification_outbox WHERE member_id = $1', [memberId]);
      await setupClient.query(
        `DELETE FROM notifications
          WHERE member_id = $1
            AND idempotency_key LIKE 'initiative-payment-settled:%'`,
        [memberId],
      );
      await setupClient.query(
        'DELETE FROM initiative_donation_reversals WHERE payment_id = ANY($1::uuid[])',
        [paymentIds],
      );
      await setupClient.query(
        'DELETE FROM initiative_donations WHERE payment_id = ANY($1::uuid[])',
        [paymentIds],
      );
      await setupClient.query('DELETE FROM payments WHERE id = ANY($1::uuid[])', [paymentIds]);
      await setupClient.query('DELETE FROM initiatives WHERE id = $1', [initiativeId]);
      await setupClient.query('DELETE FROM members WHERE id = $1', [memberId]);
      await setupClient.query('COMMIT');
      await setupClient.end();
    }
    await databasePool?.end();
  });

  test('prepare -> arm -> close initiative -> exact capture settles once without touching subscription balance', async () => {
    const created = await createInitiativeGatewayIntent({
      initiativeId,
      memberId,
      amountMinor: 5000,
      protocolVersion: 2,
    }, readinessDeps);
    paymentIds.push(created.payment.id);
    expect(created).toMatchObject({
      reused: false,
      payment: {
        payer_id: memberId,
        beneficiary_id: memberId,
        status: 'pending',
        gateway_status: 'prepared_v2',
        gateway_amount_minor: '5000',
      },
    });

    const armed = await armInitiativeGatewayIntent({
      paymentId: created.payment.id,
      memberId,
      gatewayPaymentId: created.payment.gateway_payment_id,
      protocolVersion: 2,
    }, readinessDeps);
    expect(armed).toMatchObject({
      idempotentReplay: false,
      payment: {
        status: 'pending_verification',
        gateway_status: 'submission_started',
      },
    });

    // Mutable initiative state no longer gates money after the provider-submit marker.
    await setupClient.query("UPDATE initiatives SET status = 'closed' WHERE id = $1", [initiativeId]);
    const providerCapture = {
      id: created.payment.gateway_payment_id,
      given_id: created.payment.gateway_payment_id,
      amount: 5000,
      currency: 'SAR',
      status: 'paid',
      created_at: '2026-08-30T10:01:00.000Z',
    };
    const settled = await settleInitiativeGatewayPayment({
      paymentId: created.payment.id,
      gatewayPaymentId: created.payment.gateway_payment_id,
      gatewayProvider: 'moyasar',
      gatewayResponse: providerCapture,
      evidenceSource: 'provider_api',
    });
    expect(settled).toMatchObject({
      idempotentReplay: false,
      payment: { status: 'paid', gateway_status: 'paid' },
      donation: {
        initiative_id: initiativeId,
        member_id: memberId,
        amount: '50.00',
        status: 'confirmed',
        settlement_channel: 'gateway',
        payment_id: created.payment.id,
      },
    });
    const notificationState = await setupClient.query(
      `SELECT
         (SELECT COUNT(*)::int
            FROM notifications
           WHERE idempotency_key = $1) AS inbox_count,
         (SELECT COUNT(*)::int
            FROM notification_outbox
           WHERE idempotency_key = $2) AS push_outbox_count`,
      [
        `initiative-payment-settled:${created.payment.id}`,
        `initiative-payment-settled:${created.payment.id}:push:v1`,
      ],
    );
    expect(notificationState.rows[0]).toEqual({ inbox_count: 1, push_outbox_count: 1 });

    const replay = await settleInitiativeGatewayPayment({
      paymentId: created.payment.id,
      gatewayPaymentId: created.payment.gateway_payment_id,
      gatewayProvider: 'moyasar',
      gatewayResponse: providerCapture,
      evidenceSource: 'reconciliation',
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.donation.id).toBe(settled.donation.id);
    const replayNotificationState = await setupClient.query(
      `SELECT
         (SELECT COUNT(*)::int
            FROM notifications
           WHERE idempotency_key = $1) AS inbox_count,
         (SELECT COUNT(*)::int
            FROM notification_outbox
           WHERE idempotency_key = $2) AS push_outbox_count`,
      [
        `initiative-payment-settled:${created.payment.id}`,
        `initiative-payment-settled:${created.payment.id}:push:v1`,
      ],
    );
    expect(replayNotificationState.rows[0]).toEqual({ inbox_count: 1, push_outbox_count: 1 });

    const state = await setupClient.query(
      `SELECT
         (SELECT COUNT(*)::int FROM initiative_donations WHERE payment_id = $1) AS donation_count,
         (SELECT current_amount FROM initiatives WHERE id = $2) AS current_amount,
         (SELECT collected_amount FROM initiatives WHERE id = $2) AS collected_amount,
         (SELECT current_balance FROM members WHERE id = $3) AS member_balance`,
      [created.payment.id, initiativeId, memberId],
    );
    expect(state.rows[0]).toEqual({
      donation_count: 1,
      current_amount: '50.00',
      collected_amount: '50.00',
      member_balance: '725.00',
    });

    const refundEvidence = {
      ...providerCapture,
      status: 'refunded',
      refunded: 5000,
      refunded_at: '2026-08-30T10:03:00.000Z',
    };
    const reversed = await reverseSettledInitiativePayment({
      paymentId: created.payment.id,
      gatewayPaymentId: created.payment.gateway_payment_id,
      gatewayProvider: 'moyasar',
      gatewayResponse: refundEvidence,
      evidenceSource: 'reconciliation',
      reversedById: null,
    });
    expect(reversed).toMatchObject({
      idempotentReplay: false,
      payment: { status: 'refunded', gateway_status: 'refunded' },
      donation: { id: settled.donation.id, status: 'confirmed' },
      reversal: { reversal_kind: 'refund', amount_minor: '5000' },
    });
    const reversalReplay = await reverseSettledInitiativePayment({
      paymentId: created.payment.id,
      gatewayPaymentId: created.payment.gateway_payment_id,
      gatewayProvider: 'moyasar',
      gatewayResponse: refundEvidence,
      evidenceSource: 'reconciliation',
      reversedById: null,
    });
    expect(reversalReplay.idempotentReplay).toBe(true);
    expect(reversalReplay.reversal.id).toBe(reversed.reversal.id);

    const reversedState = await setupClient.query(
      `SELECT
         (SELECT COUNT(*)::int FROM initiative_donations WHERE payment_id = $1) AS donation_count,
         (SELECT COUNT(*)::int FROM initiative_donation_reversals WHERE payment_id = $1) AS reversal_count,
         (SELECT current_amount FROM initiatives WHERE id = $2) AS current_amount,
         (SELECT collected_amount FROM initiatives WHERE id = $2) AS collected_amount,
         (SELECT current_balance FROM members WHERE id = $3) AS member_balance`,
      [created.payment.id, initiativeId, memberId],
    );
    expect(reversedState.rows[0]).toEqual({
      donation_count: 1,
      reversal_count: 1,
      current_amount: '0.00',
      collected_amount: '0.00',
      member_balance: '725.00',
    });
  });

  test('a merely prepared intent cannot arm after the initiative closes', async () => {
    await setupClient.query("UPDATE initiatives SET status = 'active' WHERE id = $1", [initiativeId]);
    const created = await createInitiativeGatewayIntent({
      initiativeId,
      memberId,
      amountMinor: 6000,
      protocolVersion: 2,
    }, readinessDeps);
    paymentIds.push(created.payment.id);
    await setupClient.query("UPDATE initiatives SET status = 'closed' WHERE id = $1", [initiativeId]);

    await expect(armInitiativeGatewayIntent({
      paymentId: created.payment.id,
      memberId,
      gatewayPaymentId: created.payment.gateway_payment_id,
      protocolVersion: 2,
    }, readinessDeps)).rejects.toMatchObject({
      code: 'INITIATIVE_NOT_ACTIVE',
      statusCode: 409,
    });
    const payment = await setupClient.query(
      'SELECT status, gateway_status, gateway_submission_started_at FROM payments WHERE id = $1',
      [created.payment.id],
    );
    expect(payment.rows[0]).toEqual({
      status: 'pending',
      gateway_status: 'prepared_v2',
      gateway_submission_started_at: null,
    });
  });

  test('a deterministic local credit failure persists the exact capture as pending_refund', async () => {
    // Terminalize the preceding prepared test row locally so this independent
    // scenario can acquire the one-open-intent slot without deleting evidence.
    const previousPaymentId = paymentIds[paymentIds.length - 1];
    await setupClient.query(
      `UPDATE payments
          SET status = 'cancelled', gateway_status = 'not_submitted',
              gateway_abandoned_at = NOW(),
              gateway_failure_reason = 'CLIENT_CANCELLED_BEFORE_PROVIDER_SUBMISSION'
        WHERE id = $1`,
      [previousPaymentId],
    );
    await setupClient.query("UPDATE initiatives SET status = 'active' WHERE id = $1", [initiativeId]);
    const created = await createInitiativeGatewayIntent({
      initiativeId,
      memberId,
      amountMinor: 7000,
      protocolVersion: 2,
    }, readinessDeps);
    paymentIds.push(created.payment.id);
    await armInitiativeGatewayIntent({
      paymentId: created.payment.id,
      memberId,
      gatewayPaymentId: created.payment.gateway_payment_id,
      protocolVersion: 2,
    }, readinessDeps);

    const forcedFailureClient = async () => {
      const realClient = await databasePool.connect();
      return {
        query: (sql, params) => {
          if (/INSERT INTO initiative_donations/i.test(String(sql))) {
            return Promise.reject(Object.assign(new Error('forced deterministic credit failure'), {
              code: '23514',
            }));
          }
          return realClient.query(sql, params);
        },
        release: () => realClient.release(),
      };
    };
    const providerCapture = {
      id: created.payment.gateway_payment_id,
      given_id: created.payment.gateway_payment_id,
      amount: 7000,
      currency: 'SAR',
      status: 'paid',
      created_at: '2026-08-30T10:05:00.000Z',
    };
    const result = await settleInitiativeGatewayPayment({
      paymentId: created.payment.id,
      gatewayPaymentId: created.payment.gateway_payment_id,
      gatewayProvider: 'moyasar',
      gatewayResponse: providerCapture,
      evidenceSource: 'provider_api',
    }, { getClient: forcedFailureClient });

    expect(result).toMatchObject({
      captureUncredited: true,
      donation: null,
      payment: {
        status: 'pending_refund',
        gateway_status: 'paid',
        gateway_failure_reason: 'INITIATIVE_CAPTURE_UNCREDITED',
      },
    });
    const state = await setupClient.query(
      `SELECT
         (SELECT COUNT(*)::int FROM initiative_donations WHERE payment_id = $1) AS donation_count,
         (SELECT current_amount FROM initiatives WHERE id = $2) AS current_amount,
         (SELECT current_balance FROM members WHERE id = $3) AS member_balance`,
      [created.payment.id, initiativeId, memberId],
    );
    expect(state.rows[0]).toEqual({
      donation_count: 0,
      current_amount: '0.00',
      member_balance: '725.00',
    });
  });
});
