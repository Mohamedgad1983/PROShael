import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const migrationPath = fileURLToPath(new URL(
  '../../../migrations/20260901_notification_outbox_foundation.sql',
  import.meta.url,
));
const sql = readFileSync(migrationPath, 'utf8');

describe('notification outbox foundation migration contract', () => {
  test('is transactional, additive and keeps SMS disabled by preference default', () => {
    expect(sql).toMatch(/BEGIN;/);
    expect(sql).toMatch(/COMMIT;/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS enable_sms BOOLEAN NOT NULL DEFAULT false/i);
    expect(sql).not.toMatch(/SMS_ENABLED\s*=\s*true/i);
  });

  test('provides one unique logical inbox key and idempotent channel jobs', () => {
    expect(sql).toContain('uq_notifications_idempotency_key');
    expect(sql).toContain('notification_outbox_idempotency_unique UNIQUE (idempotency_key)');
    expect(sql).toContain("channel IN ('push', 'sms')");
  });

  test('has retry leases, bounded attempts and explicit dead-letter evidence', () => {
    expect(sql).toContain('lease_expires_at TIMESTAMPTZ');
    expect(sql).toContain('attempt_count INTEGER NOT NULL DEFAULT 0');
    expect(sql).toContain('max_attempts INTEGER NOT NULL DEFAULT 8');
    expect(sql).toContain("'dead_letter'");
    expect(sql).toContain('dead_lettered_at TIMESTAMPTZ');
  });

  test('keeps delivery attempts append-only and protects outbox payload identity', () => {
    expect(sql).toContain('notification_delivery_attempts');
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON public.notification_delivery_attempts');
    expect(sql).toContain('Notification delivery attempts are append-only');
    expect(sql).toContain('Notification outbox identity and payload are immutable');
  });

  test('seeds versioned Arabic event templates without legal-document contents', () => {
    expect(sql).toContain("'initiative_payment_confirmed', 1, 'ar'");
    expect(sql).toContain("'legal_document_signature_requested', 1, 'ar'");
    const seedBlock = sql.match(/INSERT INTO public\.notification_message_templates[\s\S]+?ON CONFLICT/)?.[0] || '';
    expect(seedBlock).not.toMatch(/رقم الهوية|IBAN|آيبان|رمز التحقق\s*\{\{/i);
  });
});
