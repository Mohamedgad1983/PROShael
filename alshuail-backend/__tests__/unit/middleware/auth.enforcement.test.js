import { beforeEach, describe, expect, jest, test } from '@jest/globals';

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn()
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: {
    auth: jest.fn(),
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn()
  }
}));

jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: {
    jwt: { secret: 'auth-enforcement-test-secret' }
  }
}));

const { authenticate } = await import('../../../src/middleware/auth.js');

const createResponse = () => {
  const response = {
    status: jest.fn(() => response),
    json: jest.fn(() => response)
  };
  return response;
};

describe('authentication enforcement for reporting endpoints', () => {
  let next;

  beforeEach(() => {
    jest.clearAllMocks();
    next = jest.fn();
  });

  test.each([
    '/api/dashboard/stats',
    '/api/member-monitoring',
    '/api/member-monitoring/stats'
  ])('rejects an anonymous request to %s', async (originalUrl) => {
    const response = createResponse();
    const request = {
      headers: {},
      originalUrl,
      path: originalUrl
    };

    await authenticate(request, response, next);

    expect(response.status).toHaveBeenCalledWith(401);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      error: 'Authentication required'
    }));
    expect(next).not.toHaveBeenCalled();
  });

  test('rejects a malformed token on dashboard stats', async () => {
    const response = createResponse();
    const request = {
      headers: { authorization: 'Bearer malformed.token.here' },
      originalUrl: '/api/dashboard/stats',
      path: '/api/dashboard/stats'
    };

    await authenticate(request, response, next);

    expect(response.status).toHaveBeenCalledWith(401);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      error: 'Invalid token'
    }));
    expect(next).not.toHaveBeenCalled();
  });
});
