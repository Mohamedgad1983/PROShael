import { beforeEach, describe, expect, jest, test } from '@jest/globals';

// Archived initiatives stay in the database (their payment evidence cannot be
// deleted) but must disappear from every list the apps and dashboard show,
// unless an admin asks for status=archived explicitly.
const mockQuery = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: jest.fn(),
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

jest.unstable_mockModule('../../../src/middleware/auth.js', () => ({
  authenticateToken: (req, _res, next) => {
    req.user = { id: '00000000-0000-4000-8000-000000000001', role: req.headers['x-test-role'] || 'super_admin' };
    next();
  },
  authorize: () => (_req, _res, next) => next(),
}));

jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  persistIdempotentMemberNotification: jest.fn(),
  sendPushNotification: jest.fn(),
}));

jest.unstable_mockModule('../../../src/services/memberBroadcastService.js', () => ({
  broadcastToMembersSafely: jest.fn(),
  campaignIdFor: jest.fn(),
  shortSummary: jest.fn(),
}));

const { getAllInitiatives } = await import('../../../src/controllers/initiativesController.js');
const { default: enhancedRouter } = await import('../../../src/routes/initiativesEnhanced.js');

function callController(queryParams) {
  let res;
  const done = new Promise((resolve) => {
    res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      set() { return this; },
      json(body) { resolve({ status: this.statusCode, body }); return this; },
    };
  });
  getAllInitiatives({ query: queryParams, user: { id: 'member-1', role: 'member' } }, res);
  return done;
}

function callRouter(url) {
  return new Promise((resolve, reject) => {
    const query = Object.fromEntries(new URL(url, 'http://test').searchParams);
    const req = { method: 'GET', url, headers: {}, query };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      set() { return this; },
      setHeader() { return this; },
      json(body) { resolve({ status: this.statusCode, body }); return this; },
    };
    enhancedRouter(req, res, (err) => (err ? reject(err) : resolve({ status: 404 })));
  });
}

const sqlCalls = () => mockQuery.mock.calls.map(([sql, params]) => ({ sql, params }));

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql) => {
    if (/FROM users|FROM members/i.test(sql)) {
      return { rows: [{ id: '00000000-0000-4000-8000-000000000001', role: 'super_admin', identity_source: 'users' }] };
    }
    return { rows: [] };
  });
});

describe('GET /api/initiatives (apps + dashboard list)', () => {
  test('hides archived initiatives and activities by default', async () => {
    const { status } = await callController({});
    expect(status).toBe(200);
    const listQueries = sqlCalls().filter((c) => /FROM (initiatives|activities)/.test(c.sql));
    expect(listQueries).toHaveLength(2);
    for (const { sql } of listQueries) {
      expect(sql).toContain("status IS DISTINCT FROM 'archived'");
    }
  });

  test('an explicit status filter is honoured, so archived can still be listed on request', async () => {
    await callController({ status: 'archived' });
    const listQueries = sqlCalls().filter((c) => /FROM (initiatives|activities)/.test(c.sql));
    for (const { sql, params } of listQueries) {
      expect(sql).not.toContain('IS DISTINCT FROM');
      expect(params).toEqual(['archived']);
    }
  });
});

describe('initiatives-enhanced lists', () => {
  test('GET /admin/all hides archived when no status filter is given', async () => {
    const { status } = await callRouter('/admin/all');
    expect(status).toBe(200);
    const list = sqlCalls().find((c) => c.sql.startsWith('SELECT * FROM initiatives'));
    expect(list.sql).toContain("WHERE status IS DISTINCT FROM 'archived'");
  });

  test('GET /admin/all?status=archived still returns archived for the dashboard filter', async () => {
    await callRouter('/admin/all?status=archived');
    const list = sqlCalls().find((c) => c.sql.startsWith('SELECT * FROM initiatives'));
    expect(list.sql).toContain('WHERE status = $1');
    expect(list.params).toEqual(['archived']);
  });

  test('GET /previous lists completed initiatives only, never archived', async () => {
    const { status } = await callRouter('/previous');
    expect(status).toBe(200);
    const list = sqlCalls().find((c) => c.sql.includes('status = ANY($1)'));
    expect(list.params).toEqual([['completed']]);
  });
});
