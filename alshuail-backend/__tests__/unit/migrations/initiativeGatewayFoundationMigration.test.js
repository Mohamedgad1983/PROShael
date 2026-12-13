import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';

const migrationUrl = new URL(
  '../../../migrations/20260831_initiative_gateway_foundation.sql',
  import.meta.url
);
const migration = readFileSync(migrationUrl, 'utf8');

describe('initiative gateway foundation migration contract', () => {
  test('is additive, transactional, repeat-safe and dated after 20260830', () => {
    expect(migrationUrl.pathname).toContain('20260831_initiative_gateway_foundation.sql');
    expect(migration.trimStart().startsWith('--')).toBe(true);
    expect(migration).toMatch(/BEGIN;/);
    expect(migration).toMatch(/COMMIT;\s*$/);
    expect(migration).toContain('dated after 20260830');
    // Repeat-safe primitives only for new objects.
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS initiative_id UUID');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.initiative_donation_reversals');
    expect(migration).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_initiative_donations_payment');
  });

  test('is flag-off safe and adds no route/controller/service/flag', () => {
    expect(migration).toContain('flag-off safe');
    expect(migration).toMatch(/adds NO route/i);
    // A schema batch must not introduce a feature flag or application wiring.
    expect(migration).not.toMatch(/INITIATIVE_GATEWAY_ENABLED\s*=/);
    expect(migration).not.toMatch(/process\.env/);
  });

  test('does not decide donation branding or Apple Pay button type', () => {
    expect(migration).not.toMatch(/PKPaymentButtonType/i);
    expect(migration).not.toMatch(/paymentButtonType/i);
    expect(migration).not.toMatch(/donate with apple pay/i);
    expect(migration).not.toMatch(/\.contribute\b/);
    expect(migration).toContain('brand-neutral');
    // The classification value is neutral, never a UX button label.
    expect(migration).not.toMatch(/settlement_channel\s+IN\s*\([^)]*apple/i);
  });

  test('req 1: payments.initiative_id nullable FK ON DELETE RESTRICT', () => {
    expect(migration).toContain('ADD CONSTRAINT payments_initiative_id_fkey');
    expect(migration).toContain('REFERENCES public.initiatives(id)');
    expect(migration).toMatch(/payments_initiative_id_fkey[\s\S]*?ON DELETE RESTRICT/);
  });

  test('req 2: initiative_donations.payment_id FK ON DELETE RESTRICT, unique when non-null', () => {
    expect(migration).toContain('ADD CONSTRAINT initiative_donations_payment_id_fkey');
    expect(migration).toMatch(/initiative_donations_payment_id_fkey[\s\S]*?ON DELETE RESTRICT/);
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS uq_initiative_donations_payment[\s\S]*?WHERE payment_id IS NOT NULL/
    );
  });

  test('req 3: immutable neutral settlement classification, legacy rows are manual', () => {
    expect(migration).toContain('settlement_channel');
    expect(migration).toContain("CHECK (settlement_channel IN ('manual_bank_transfer', 'gateway'))");
    expect(migration).toMatch(/SET settlement_channel = 'manual_bank_transfer'\s*\n\s*WHERE settlement_channel IS NULL/);
    expect(migration).toContain('Initiative donation settlement channel is immutable');
  });

  test('req 4: immutable one-exact-full reversal ledger linked to donation/payment/initiative/member', () => {
    expect(migration).toContain('donation_id UUID NOT NULL');
    expect(migration).toContain('payment_id UUID NOT NULL');
    expect(migration).toContain('initiative_id UUID NOT NULL');
    expect(migration).toContain('member_id UUID NOT NULL');
    expect(migration).toContain('initiative_donation_reversals_payment_unique UNIQUE (payment_id)');
    expect(migration).toContain('initiative_donation_reversals_donation_unique UNIQUE (donation_id)');
    expect(migration).toContain('initiative_donation_reversals_terminal_mapping');
    expect(migration).toContain('Initiative donation reversal evidence is append-only');
    expect(migration).toContain('Partial initiative refunds require quarantine and financial review');
    // Original donation is never edited or deleted by the reversal.
    expect(migration).not.toMatch(/UPDATE\s+public\.initiative_donations\s+SET\s+amount/i);
    expect(migration).not.toMatch(/DELETE\s+FROM\s+public\.initiative_donations/i);
  });

  test('req 5: one open protocol-v2 gateway intent per (payer_id, initiative_id)', () => {
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS uq_initiative_one_open_gateway_intent_per_payer[\s\S]*?\(payer_id, initiative_id\)/
    );
    expect(migration).toMatch(
      /uq_initiative_one_open_gateway_intent_per_payer[\s\S]*?status IN \('pending', 'pending_verification'\)/
    );
  });

  test('req 6: widens the boundary for initiative only and still rejects diya/general/manual aliases', () => {
    // Canonical identity now includes initiative but never diya/general.
    expect(migration).toMatch(
      /category = 'initiative' AND (?:NEW|OLD)\.initiative_id IS NOT NULL/
    );
    expect(migration).not.toMatch(/category = 'diya'/);
    expect(migration).not.toMatch(/category = 'general'/);
    // The established (readiness-probed) trigger names are preserved: only the
    // function bodies are replaced, their existing triggers are never dropped.
    expect(migration).not.toMatch(/DROP TRIGGER IF EXISTS trg_enforce_gateway_protocol_v2_state\b/);
    expect(migration).not.toMatch(/DROP TRIGGER IF EXISTS trg_enforce_gateway_capture_after_abandonment\b/);
    expect(migration).not.toMatch(/DROP TRIGGER IF EXISTS trg_prevent_gateway_managed_payment_delete\b/);
    expect(migration).not.toMatch(/DROP FUNCTION IF EXISTS public\.is_gateway_abandonment_exception_transition/);
    // Only in-place CREATE OR REPLACE of the shared guards.
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.enforce_gateway_protocol_v2_state()');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.enforce_gateway_subscription_evidence()');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.enforce_gateway_capture_after_abandonment()');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.enforce_electronic_payment_alias_boundary()');
  });

  test('req 7: commit-time bijection + exact identity via deferred constraint triggers', () => {
    expect(migration).toMatch(/CREATE CONSTRAINT TRIGGER trg_enforce_initiative_gateway_payment_bijection[\s\S]*?DEFERRABLE INITIALLY DEFERRED/);
    expect(migration).toMatch(/CREATE CONSTRAINT TRIGGER trg_enforce_initiative_gateway_donation_bijection[\s\S]*?DEFERRABLE INITIALLY DEFERRED/);
    expect(migration).toContain('A paid gateway initiative payment must have exactly one matching confirmed donation');
    expect(migration).toContain('A gateway initiative donation must match its paid Moyasar payment identity');
    // Exact identity: member/payer, initiative, amount, SAR, moyasar, verified.
    expect(migration).toContain('payment_row.payer_id IS DISTINCT FROM NEW.member_id');
    expect(migration).toContain("UPPER(BTRIM(COALESCE(payment_row.gateway_currency, ''))) IS DISTINCT FROM 'SAR'");
    expect(migration).toContain("LOWER(BTRIM(COALESCE(payment_row.gateway_provider, ''))) IS DISTINCT FROM 'moyasar'");
    expect(migration).toContain('payment_row.gateway_verified_at IS NULL');
  });

  test('req 8: manual stays bank-transfer + receipt + human review; gateway carries neither', () => {
    // Manual branch unchanged.
    expect(migration).toContain('Initiative contributions require bank_transfer evidence');
    expect(migration).toContain('Initiative contribution requires an archived receipt');
    expect(migration).toContain("d.category = 'receipts'");
    // Gateway branch: no receipt, no approver.
    expect(migration).toContain('A gateway initiative donation must not carry a manual receipt');
    expect(migration).toContain('A gateway initiative donation must record the moyasar payment method');
    expect(migration).toMatch(
      /settlement_channel = 'gateway'[\s\S]*?approved_by IS NULL[\s\S]*?receipt_document_id IS NULL/
    );
  });

  test('req 9: freezes gateway financial identity, blocks hard delete, preserves legacy via NOT VALID', () => {
    expect(migration).toContain('A gateway-settled initiative donation is immutable financial evidence');
    expect(migration).toContain('A reversed initiative payment is terminal and cannot be deleted');
    expect(migration).toContain('A settled initiative payment requires exact full reversal evidence');
    // Approval-audit widening keeps legacy tolerance.
    expect(migration).toMatch(/ADD CONSTRAINT chk_initiative_donation_approval_audit[\s\S]*?\)\s*NOT VALID;/);
    // Reversal identity/deletion protected by RESTRICT + append-only trigger.
    expect(migration).toContain('ON DELETE RESTRICT');
    expect(migration).toContain('prevent_initiative_donation_reversal_mutation');
  });

  test('req 10: idempotent net total = successful contributions minus exact reversals', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.recalculate_initiative_net_total');
    expect(migration).toMatch(/SUM\(r\.amount_minor\)::numeric \/ 100/);
    expect(migration).toContain('CREATE OR REPLACE FUNCTION update_initiative_amount()');
    expect(migration).toContain('update_initiative_amount_trigger');
    expect(migration).toContain('trg_recalculate_initiative_amount_after_reversal');
    // Never a blind increment: totals are recomputed from the ledgers.
    expect(migration).not.toMatch(/current_amount\s*=\s*current_amount\s*\+/i);
    expect(migration).not.toMatch(/collected_amount\s*=\s*collected_amount\s*\+/i);
  });

  test('preserves subscription/financing guarantees while widening in place', () => {
    // The financing settlement/pending-refund identity checks are not weakened.
    expect(migration).toContain("Gateway subscription rows may be inserted only as canonical prepared-v2 sessions");
    expect(migration).toContain("SUBSCRIPTION_LIMIT_EXCEEDED_AFTER_CAPTURE");
    expect(migration).toContain("INITIATIVE_CAPTURE_UNCREDITED");
    // Member subscription balance is never touched by this migration.
    expect(migration).not.toMatch(/UPDATE\s+(?:public\.)?members/i);
    expect(migration).not.toMatch(/current_balance\s*=/i);
  });
});
