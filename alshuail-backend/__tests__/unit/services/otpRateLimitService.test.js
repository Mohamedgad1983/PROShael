import { beforeEach, describe, expect, jest, test } from '@jest/globals';

jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: { jwt: { secret: 'unit-test-rate-secret' } },
}));
jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
}));

const { consumeOtpRequestRateLimits } = await import(
  '../../../src/services/otpRateLimitService.js'
);

function clientWithCounts(counts = {}, latest = {}) {
  let countIndex = 0;
  return {
    query: jest.fn((sql) => {
      const statement = String(sql).trim();
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) {
        return { rows: [] };
      }
      if (statement.includes('pg_advisory_xact_lock')) {
        return { rows: [{}] };
      }
      if (statement.includes('COUNT(*)::int AS request_count')) {
        const key = Object.keys(counts)[countIndex] || countIndex;
        countIndex += 1;
        return { rows: [{ request_count: counts[key] || 0, latest_request: latest[key] || null }] };
      }
      if (statement.includes('INSERT INTO public.otp_rate_limit_events')) {
        return { rows: [] };
      }
      throw new Error(`Unexpected SQL: ${statement}`);
    }),
    release: jest.fn(),
  };
}

beforeEach(() => jest.clearAllMocks());

describe('persistent OTP request throttling', () => {
  test('locks HMAC-only scopes and records phone/IP/member/installation without raw values', async () => {
    const client = clientWithCounts();
    const result = await consumeOtpRequestRateLimits({
      phoneE164: '+966555000111',
      ipAddress: '192.0.2.10',
      memberId: '11111111-1111-4111-8111-111111111111',
      installationId: 'ios-installation-1234',
      purpose: 'login',
      now: new Date('2026-08-30T10:00:00.000Z'),
    }, { getClient: () => Promise.resolve(client), secret: 'test-secret' });

    expect(result).toEqual({ allowed: true });
    const inserts = client.query.mock.calls.filter(([sql]) =>
      String(sql).includes('INSERT INTO public.otp_rate_limit_events')
    );
    expect(inserts).toHaveLength(4);
    for (const [, params] of inserts) {
      expect(params[0]).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(params)).not.toContain('+966555000111');
      expect(JSON.stringify(params)).not.toContain('192.0.2.10');
      expect(JSON.stringify(params)).not.toContain('ios-installation-1234');
    }
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('rolls back on cooldown and returns a bounded retry-after', async () => {
    const now = new Date('2026-08-30T10:00:30.000Z');
    const client = clientWithCounts({ 0: 1 }, { 0: '2026-08-30T10:00:00.000Z' });
    await expect(consumeOtpRequestRateLimits({
      phoneE164: '+966555000111',
      ipAddress: '192.0.2.10',
      purpose: 'login',
      now,
    }, { getClient: () => Promise.resolve(client), secret: 'test-secret' })).rejects.toMatchObject({
      code: 'OTP_RATE_LIMITED',
      statusCode: 429,
      retryAfterSeconds: 30,
    });
    expect(client.query.mock.calls.some(([sql]) => String(sql) === 'ROLLBACK')).toBe(true);
    expect(client.query.mock.calls.some(([sql]) =>
      String(sql).includes('INSERT INTO public.otp_rate_limit_events')
    )).toBe(false);
  });
});
