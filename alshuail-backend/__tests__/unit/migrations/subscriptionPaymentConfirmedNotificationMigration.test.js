import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const migrationPath = fileURLToPath(new URL(
  '../../../migrations/20260908_subscription_payment_confirmed_notification.sql',
  import.meta.url,
));
const sql = readFileSync(migrationPath, 'utf8');

describe('subscription payment confirmation notification migration', () => {
  test('seeds one active private receipt template', () => {
    expect(sql).toMatch(/BEGIN;/);
    expect(sql).toMatch(/COMMIT;/);
    expect(sql).toContain("'subscription_payment_confirmed'");
    expect(sql).toContain('{{amount}}');
    expect(sql).toContain('تم تأكيد دفع الاشتراك');
  });
});
