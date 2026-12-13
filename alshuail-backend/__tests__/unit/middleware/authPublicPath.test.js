/**
 * Regression tests: authenticate() must not honour any public-path bypass.
 *
 * Guards the P0 fix: a crafted query string like `?x=dashboard/stats` must NOT
 * bypass authentication on an otherwise-protected route.
 *
 * Ported from origin/main. On origin/main, /dashboard/stats and
 * /member-monitoring were a public read-only allow-list. This branch's
 * auth.js has NO public paths at all, so those two former "public" cases are
 * inverted here: they must be rejected with 401 like every other route.
 */

import { jest, describe, test, expect, beforeEach } from '@jest/globals';

const mockVerify = jest.fn();

jest.unstable_mockModule('jsonwebtoken', () => ({
  default: { verify: mockVerify, sign: jest.fn() },
  verify: mockVerify,
  sign: jest.fn()
}));

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn(),
  getClient: jest.fn()
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: {
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    auth: jest.fn()
  }
}));

jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: { jwt: { secret: 'test-secret' } }
}));

const { authenticate } = await import('../../../src/middleware/auth.js');

const makeReq = (originalUrl) => ({
  headers: {},
  originalUrl,
  url: originalUrl,
  path: originalUrl.split('?')[0]
});

const makeRes = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};

describe('authenticate() has no public-path bypass (P0 auth-bypass regression)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('EXPLOIT: ?x=dashboard/stats on a protected route is rejected (401)', async () => {
    const req = makeReq('/api/subscriptions/member/subscription?x=dashboard/stats');
    const res = makeRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  test('EXPLOIT: ?x=member-monitoring on a protected route is rejected (401)', async () => {
    const req = makeReq('/api/members?x=member-monitoring');
    const res = makeRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  test('protected route with no token is rejected (401)', async () => {
    const req = makeReq('/api/payments');
    const res = makeRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  test('former public /dashboard/stats now requires a token (401)', async () => {
    const req = makeReq('/api/dashboard/stats');
    const res = makeRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(req.user).toBeUndefined();
  });

  test('former public /member-monitoring now requires a token (401)', async () => {
    const req = makeReq('/api/member-monitoring/summary');
    const res = makeRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(req.user).toBeUndefined();
  });

  test('near-miss segment (member-monitoring-x) does NOT pass', async () => {
    const req = makeReq('/api/member-monitoring-x/members');
    const res = makeRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });
});
