import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();

jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: {
    jwt: { secret: 'unit-test-jwt-secret', memberTtl: '30d' },
    sms: { supportedCountries: ['SA', 'KW'] },
  },
}));
jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: jest.fn(),
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const { createSmsOtpAuthHandlers } = await import(
  '../../../src/controllers/smsOtpAuthController.js'
);

const MEMBER = '11111111-1111-4111-8111-111111111111';
const CHALLENGE = '22222222-2222-4222-8222-222222222222';

const activeMember = {
  id: MEMBER,
  phone: '966555000111',
  full_name: 'عضو اختبار',
  full_name_ar: 'عضو اختبار',
  full_name_en: 'Test Member',
  membership_number: 'SH-1',
  membership_status: 'active',
  is_active: true,
  role: 'member',
  current_balance: '25.00',
  has_password: true,
};

function makeApp(overrides = {}) {
  const deps = {
    readChallengeReadiness: jest.fn().mockResolvedValue({ ready: true }),
    evaluateReadiness: jest.fn().mockReturnValue({ ready: true }),
    providerReady: jest.fn().mockReturnValue(true),
    findMemberByPhone: jest.fn().mockResolvedValue(activeMember),
    findMemberById: jest.fn().mockResolvedValue(activeMember),
    consumeRateLimits: jest.fn().mockResolvedValue({ allowed: true }),
    issue: jest.fn().mockResolvedValue({
      challengeId: CHALLENGE,
      otp: '654321',
      phoneE164: '+966555000111',
    }),
    deliverOtp: jest.fn().mockResolvedValue({
      success: true,
      messageId: 'sms-provider-message-1',
      status: 'accepted',
    }),
    recordDelivery: jest.fn().mockResolvedValue({ id: CHALLENGE }),
    recordFailureScope: jest.fn().mockResolvedValue(undefined),
    verify: jest.fn().mockResolvedValue({
      ok: true,
      challenge: { memberId: MEMBER },
    }),
    signToken: jest.fn().mockReturnValue('signed-member-token'),
    supportedCountries: jest.fn().mockReturnValue(['SA', 'KW']),
    ...overrides,
  };
  const handlers = createSmsOtpAuthHandlers(deps);
  const app = express();
  app.use(express.json());
  app.post('/request', handlers.requestLoginOtp);
  app.post('/verify', handlers.verifyLoginOtp);
  return { app, deps, handlers };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('canonical SMS OTP auth controller', () => {
  test('login reports SMS even when document OTP uses WhatsApp', async () => {
    const originalChannel = process.env.OTP_DELIVERY_CHANNEL;
    process.env.OTP_DELIVERY_CHANNEL = 'whatsapp';
    try {
      const { handlers, deps } = makeApp();
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      await handlers.requestLoginOtp({ body: { phone: '0555000111' } }, res);
      expect(res.status).toHaveBeenCalledWith(202);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ channel: 'sms' }));
      expect(deps.deliverOtp).toHaveBeenCalledTimes(1);
    } finally {
      if (originalChannel === undefined) { delete process.env.OTP_DELIVERY_CHANNEL; }
      else { process.env.OTP_DELIVERY_CHANNEL = originalChannel; }
    }
  });

  test('fails closed before member lookup when SMS/provider/store readiness is incomplete', async () => {
    const { app, deps } = makeApp({
      evaluateReadiness: jest.fn().mockReturnValue({
        ready: false,
        code: 'SMS_PROVIDER_ADAPTER_NOT_READY',
      }),
    });
    const response = await request(app).post('/request').send({ phone: '0555000111' });
    expect(response.status).toBe(503);
    expect(response.body.code).toBe('SMS_PROVIDER_ADAPTER_NOT_READY');
    expect(deps.findMemberByPhone).not.toHaveBeenCalled();
    expect(deps.issue).not.toHaveBeenCalled();
  });

  test('issues and delivers one member-bound login challenge without exposing the code', async () => {
    const { app, deps } = makeApp();
    const response = await request(app)
      .post('/request')
      .set('x-installation-id', 'ios-installation-1234')
      .send({ phone: '0555000111' });

    expect(response.status).toBe(202);
    expect(response.body).toEqual(expect.objectContaining({
      success: true,
      challenge_id: CHALLENGE,
      masked_phone: expect.stringContaining('••••••'),
      expires_in_seconds: 300,
      resend_after_seconds: 60,
    }));
    expect(JSON.stringify(response.body)).not.toContain('654321');
    expect(deps.issue).toHaveBeenCalledWith(expect.objectContaining({
      purpose: 'login',
      phone: '+966555000111',
      memberId: MEMBER,
    }));
    expect(deps.deliverOtp).toHaveBeenCalledWith(expect.objectContaining({
      phoneE164: '+966555000111',
      code: '654321',
    }));
    expect(deps.recordDelivery).toHaveBeenCalledWith(expect.objectContaining({
      challengeId: CHALLENGE,
      success: true,
      providerMessageId: 'sms-provider-message-1',
    }));
  });

  test('returns the same public shape for an unregistered decoy and never sends it', async () => {
    const registered = makeApp();
    const decoy = makeApp({ findMemberByPhone: jest.fn().mockResolvedValue(null) });
    const registeredResponse = await request(registered.app)
      .post('/request').send({ phone: '0555000111' });
    const decoyResponse = await request(decoy.app)
      .post('/request').send({ phone: '0555000111' });

    expect(decoyResponse.status).toBe(202);
    expect(Object.keys(decoyResponse.body).sort()).toEqual(Object.keys(registeredResponse.body).sort());
    expect(decoy.deps.issue).toHaveBeenCalledWith(expect.objectContaining({ memberId: null }));
    expect(decoy.deps.deliverOtp).not.toHaveBeenCalled();
    expect(decoy.deps.recordDelivery).not.toHaveBeenCalled();
  });

  test('invalidates a challenge after delivery failure but keeps the anti-enumeration response', async () => {
    const { app, deps } = makeApp({
      deliverOtp: jest.fn().mockRejectedValue(Object.assign(new Error('down'), {
        code: 'SMS_PROVIDER_TIMEOUT',
      })),
    });
    const response = await request(app).post('/request').send({ phone: '0555000111' });
    expect(response.status).toBe(202);
    expect(response.body.success).toBe(true);
    expect(deps.recordDelivery).toHaveBeenCalledWith(expect.objectContaining({
      challengeId: CHALLENGE,
      success: false,
      providerStatus: 'failed',
    }));
    expect(deps.recordFailureScope).toHaveBeenCalledWith(expect.objectContaining({
      scopeKind: 'member',
      eventType: 'delivery_failed',
    }));
  });

  test('returns the existing member session contract only after atomic challenge consumption', async () => {
    const { app, deps } = makeApp();
    const response = await request(app).post('/verify').send({
      phone: '0555000111',
      challenge_id: CHALLENGE,
      code: '654321',
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual(expect.objectContaining({
      success: true,
      token: 'signed-member-token',
      member: expect.objectContaining({ id: MEMBER, role: 'member' }),
    }));
    expect(deps.verify).toHaveBeenCalledWith({
      challengeId: CHALLENGE,
      code: '654321',
      expectedPurpose: 'login',
      phone: '+966555000111',
    });
    expect(deps.signToken).toHaveBeenCalledWith({
      id: MEMBER,
      phone: activeMember.phone,
      role: 'member',
    });
  });

  test('uses one generic error for wrong, expired, replayed, decoy, or cross-purpose results', async () => {
    for (const verification of [
      { ok: false, code: 'WRONG_CODE', remainingAttempts: 3 },
      { ok: false, code: 'EXPIRED' },
      { ok: false, code: 'CONSUMED' },
      { ok: false, code: 'PURPOSE_MISMATCH' },
      { ok: true, challenge: { memberId: null } },
    ]) {
      const { app } = makeApp({ verify: jest.fn().mockResolvedValue(verification) });
      const response = await request(app).post('/verify').send({
        phone: '0555000111', challenge_id: CHALLENGE, code: '000000',
      });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe('OTP_INVALID_OR_EXPIRED');
      expect(response.body.message).toBe('رمز التحقق غير صالح أو منتهي الصلاحية');
    }
  });

  test('enforces the approved country list and persistent request limiter', async () => {
    const unsupported = makeApp({ supportedCountries: jest.fn().mockReturnValue(['KW']) });
    const unsupportedResponse = await request(unsupported.app)
      .post('/request').send({ phone: '0555000111' });
    expect(unsupportedResponse.status).toBe(400);
    expect(unsupportedResponse.body.code).toBe('SMS_COUNTRY_NOT_SUPPORTED');

    const limited = makeApp({
      consumeRateLimits: jest.fn().mockRejectedValue(Object.assign(new Error('limited'), {
        code: 'OTP_RATE_LIMITED',
        statusCode: 429,
        retryAfterSeconds: 42,
      })),
    });
    const limitedResponse = await request(limited.app)
      .post('/request').send({ phone: '0555000111' });
    expect(limitedResponse.status).toBe(429);
    expect(limitedResponse.headers['retry-after']).toBe('42');
    expect(limitedResponse.body.retry_after_seconds).toBe(42);
  });
});
