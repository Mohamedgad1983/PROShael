import { jest, describe, test, expect } from '@jest/globals';

// 1) Member monitoring responses hold member personal data: never cacheable.
// 2) /api/auth/sms-otp is matched by both the /api/auth and /api/auth/sms-otp
//    mounts; the shared auth limiter must count each request exactly once.
const mockRequestLoginOtp = jest.fn((req, res) => res.json({ success: true }));
const mockVerifyLoginOtp = jest.fn((req, res) => res.json({ success: true }));
jest.unstable_mockModule('../../../src/controllers/smsOtpAuthController.js', () => ({
  requestLoginOtp: mockRequestLoginOtp,
  verifyLoginOtp: mockVerifyLoginOtp,
}));
jest.unstable_mockModule('../../../src/controllers/memberMonitoringController.js', () => ({
  getMemberMonitoring: (req, res) => res.json({ ok: 'list' }),
  suspendMember: (req, res) => res.json({ ok: 'suspend' }),
  notifyMembers: (req, res) => res.json({ ok: 'notify' }),
  getAuditLog: (req, res) => res.json({ ok: 'audit' }),
  exportMembers: (req, res) => res.json({ ok: 'export' }),
}));
jest.unstable_mockModule('../../../src/middleware/csrf.js', () => ({
  csrfOptions: {},
  csrfProtection: (req, res, next) => next(),
  generateCSRFToken: (req, res, next) => next(),
  validateCSRFToken: (req, res, next) => next(),
}));
// Heavy report/import adapters are irrelevant here (see serverCsrfGatewayExemptions.test.js).
jest.unstable_mockModule('exceljs', () => ({ default: class MockWorkbook {} }));
jest.unstable_mockModule('uuid', () => ({ v4: jest.fn(() => '00000000-0000-4000-8000-000000000000') }));

const request = (await import('supertest')).default;
const jwt = (await import('jsonwebtoken')).default;
const { config } = await import('../../../src/config/env.js');
const { app } = await import('../../../server.js');
const bearer = (role) => `Bearer ${jwt.sign({ id: 'u1', role }, config.jwt.secret, { expiresIn: '5m' })}`;

const remaining = (res) => Number(res.headers['ratelimit-remaining']);

describe('member monitoring cache policy', () => {
  test.each(['/api/member-monitoring', '/api/member-monitoring/export', '/api/member-monitoring/audit-log'])(
    'GET %s is private/no-store, never public',
    async (path) => {
      const res = await request(app).get(path).set('Authorization', bearer('super_admin'));
      const cc = res.headers['cache-control'];
      expect(cc).toMatch(/private/);
      expect(cc).toMatch(/no-store/);
      expect(cc).not.toMatch(/public/);
      expect(cc).not.toMatch(/max-age=[1-9]/);
    }
  );

  test('a rejected member token response is not cacheable either', async () => {
    const res = await request(app).get('/api/member-monitoring').set('Authorization', bearer('member'));
    expect(res.status).toBe(403);
    expect(res.headers['cache-control']).toMatch(/no-store/);
  });
});

describe('auth limiter on sms-otp', () => {
  test('one sms-otp request counts once in the general auth bucket and once in the OTP bucket', async () => {
    const ip = '203.0.113.10';
    const first = await request(app).post('/api/auth/sms-otp/request').set('X-Forwarded-For', ip).send({ phone: 'x' });
    expect(mockRequestLoginOtp).toHaveBeenCalledTimes(1);
    expect(Number(first.headers['ratelimit-limit'])).toBe(25);
    expect(remaining(first)).toBe(24);

    const second = await request(app).post('/api/auth/sms-otp/verify').set('X-Forwarded-For', ip).send({ phone: 'x', code: '0' });
    expect(mockVerifyLoginOtp).toHaveBeenCalledTimes(1);
    expect(remaining(second)).toBe(23);

    // Any other /api/auth path shows the general bucket: 2 requests used, not 4.
    const other = await request(app).get('/api/auth/__limiter-probe').set('X-Forwarded-For', ip);
    expect(Number(other.headers['ratelimit-limit'])).toBe(50);
    expect(remaining(other)).toBe(50 - 3);
  });

  test('sms-otp is blocked after 25 requests per IP (no weaker than before)', async () => {
    const ip = '203.0.113.11';
    let last;
    for (let i = 0; i < 25; i += 1) {
      last = await request(app).post('/api/auth/sms-otp/request').set('X-Forwarded-For', ip).send({ phone: 'x' });
      expect(last.status).toBe(200);
    }
    last = await request(app).post('/api/auth/sms-otp/request').set('X-Forwarded-For', ip).send({ phone: 'x' });
    expect(last.status).toBe(429);
  });
});
