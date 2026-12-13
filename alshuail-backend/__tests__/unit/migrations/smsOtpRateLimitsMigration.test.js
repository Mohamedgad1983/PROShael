import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sql = readFileSync(fileURLToPath(new URL(
  '../../../migrations/20260902_sms_otp_rate_limits.sql',
  import.meta.url,
)), 'utf8');

describe('SMS OTP rate-limit migration', () => {
  test('stores HMAC hashes only and supports every required limiter scope', () => {
    expect(sql).toContain('scope_hash CHAR(64) NOT NULL');
    expect(sql).toContain("scope_kind IN ('phone', 'ip', 'member', 'installation')");
    expect(sql).not.toMatch(/phone_e164|ip_address|installation_id|member_id UUID/i);
  });

  test('is transactional, repeat-safe, indexed and append-only', () => {
    expect(sql).toMatch(/BEGIN;[\s\S]+COMMIT;/);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_otp_rate_limit_scope_recent');
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON public.otp_rate_limit_events');
  });
});
