import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockConfig = {
  sms: {
    provider: 'mobile_sa',
    sender: 'SHEELBOX',
    supportedCountries: ['SA', 'KW'],
    apiKey: 'mobile_test_token_never_log',
    apiBaseUrl: 'https://app.mobile.net.sa/api/v1',
    requestTimeoutMs: 10_000,
  },
};

jest.unstable_mockModule('../../../src/config/env.js', () => ({ config: mockConfig }));

const {
  buildOtpSmsMessage,
  checkSmsBalance,
  isSmsProviderAdapterReady,
  sendOtpSms,
} = await import('../../../src/services/smsProviderService.js');

const jsonResponse = (status, payload) => ({
  ok: status >= 200 && status < 300,
  status,
  json: jest.fn().mockResolvedValue(payload),
});

beforeEach(() => {
  mockConfig.sms = {
    provider: 'mobile_sa',
    sender: 'SHEELBOX',
    supportedCountries: ['SA', 'KW'],
    apiKey: 'mobile_test_token_never_log',
    apiBaseUrl: 'https://app.mobile.net.sa/api/v1',
    requestTimeoutMs: 10_000,
  };
});

describe('Mobile.sa SMS provider adapter', () => {
  test('is ready only for an explicitly supported provider alias', () => {
    expect(isSmsProviderAdapterReady()).toBe(true);
    mockConfig.sms.provider = 'madarsms';
    expect(isSmsProviderAdapterReady()).toBe(true);
    mockConfig.sms.provider = 'unapproved-provider';
    expect(isSmsProviderAdapterReady()).toBe(false);
  });

  test('builds a concise Arabic OTP message that states its purpose', () => {
    const message = buildOtpSmsMessage({
      code: '654321',
      purpose: 'login',
      expiresInSeconds: 300,
    });
    expect(message).toContain('رمز دخول');
    expect(message).toContain('654321');
    expect(message).toContain('5 دقائق');
    expect(message.length).toBeLessThanOrEqual(70);
  });

  test('sends one OTP with the approved sender and normalized E.164 number', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, {
      status: 'Success',
      data: { message: { id: 'provider-message-id', status: 'pending' } },
    }));

    await expect(sendOtpSms({
      phoneE164: '+96555555555',
      code: '123456',
      purpose: 'document_acceptance',
      expiresInSeconds: 300,
    }, { fetchImpl })).resolves.toEqual({
      success: true,
      provider: 'mobile_sa',
      messageId: 'provider-message-id',
      status: 'pending',
    });

    const [url, request] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://app.mobile.net.sa/api/v1/send');
    expect(request.headers.Authorization).toBe('Bearer mobile_test_token_never_log');
    expect(JSON.parse(request.body)).toEqual(expect.objectContaining({
      number: '96555555555',
      senderName: 'SHEELBOX',
      sendAtOption: 'NOW',
      allow_duplicate: false,
    }));
  });

  test('supports the approved Saudi destination and rejects other countries before fetch', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, {
      status: 'Success',
      data: { message: { id: 'sa-message', status: 'pending' } },
    }));
    await expect(sendOtpSms({
      phoneE164: '+966555555555', code: '123456', purpose: 'login', expiresInSeconds: 300,
    }, { fetchImpl })).resolves.toMatchObject({ success: true });

    await expect(sendOtpSms({
      phoneE164: '+971501234567', code: '123456', purpose: 'login', expiresInSeconds: 300,
    }, { fetchImpl })).rejects.toMatchObject({ code: 'SMS_COUNTRY_NOT_SUPPORTED' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test.each([
    [401, 'SMS_PROVIDER_AUTH_FAILED'],
    [422, 'SMS_PROVIDER_REJECTED'],
    [429, 'SMS_PROVIDER_RATE_LIMITED'],
    [503, 'SMS_PROVIDER_UNAVAILABLE'],
  ])('maps provider HTTP %s to %s without exposing response content', async (status, code) => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(status, {
      message: 'sensitive provider diagnostic',
    }));
    await expect(sendOtpSms({
      phoneE164: '+966555555555', code: '123456', purpose: 'login', expiresInSeconds: 300,
    }, { fetchImpl })).rejects.toMatchObject({ code });
  });

  test('maps an aborted provider request to a stable timeout code', async () => {
    const fetchImpl = jest.fn((_, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      });
    }));
    await expect(sendOtpSms({
      phoneE164: '+966555555555', code: '123456', purpose: 'login', expiresInSeconds: 300,
    }, { fetchImpl, timeoutMs: 1 })).rejects.toMatchObject({ code: 'SMS_PROVIDER_TIMEOUT' });
  });

  test('checks balance without sending an SMS', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, {
      status: 'Success',
      data: { balance: 19430 },
    }));
    await expect(checkSmsBalance({ fetchImpl })).resolves.toEqual({
      success: true,
      provider: 'mobile_sa',
      balance: 19430,
    });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://app.mobile.net.sa/api/v1/get-balance');
  });
});
