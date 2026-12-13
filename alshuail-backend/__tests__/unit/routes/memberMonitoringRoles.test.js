import { jest, describe, test, expect } from '@jest/globals';

// Member monitoring is an admin screen: a member token must never reach it.
const handlers = {
  getMemberMonitoring: jest.fn((req, res) => res.json({ ok: 'list' })),
  suspendMember: jest.fn((req, res) => res.json({ ok: 'suspend' })),
  notifyMembers: jest.fn((req, res) => res.json({ ok: 'notify' })),
  getAuditLog: jest.fn((req, res) => res.json({ ok: 'audit' })),
  exportMembers: jest.fn((req, res) => res.json({ ok: 'export' })),
};
jest.unstable_mockModule('../../../src/controllers/memberMonitoringController.js', () => handlers);
jest.unstable_mockModule('../../../src/middleware/auth.js', () => ({
  authenticateToken: (req, res, next) => next(),
}));
jest.unstable_mockModule('../../../src/services/database.js', () => ({ query: jest.fn().mockResolvedValue({ rows: [] }) }));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({ log: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const jwt = (await import('jsonwebtoken')).default;
const { config } = await import('../../../src/config/env.js');
const bearer = (role) => `Bearer ${jwt.sign({ id: 'u1', role }, config.jwt.secret, { expiresIn: '5m' })}`;
const express = (await import('express')).default;
const request = (await import('supertest')).default;
const { default: router } = await import('../../../src/routes/memberMonitoring.js');
const app = express();
app.use(express.json());
app.use('/api/member-monitoring', router);

const ROUTES = [
  ['get', '/api/member-monitoring'],
  ['get', '/api/member-monitoring/export'],
  ['get', '/api/member-monitoring/audit-log'],
  ['post', '/api/member-monitoring/m1/suspend'],
  ['post', '/api/member-monitoring/m1/notify'],
];

describe('member monitoring role checks', () => {
  test.each(ROUTES)('%s %s rejects a member token', async (method, path) => {
    const res = await request(app)[method](path).set('Authorization', bearer('member')).send({ memberIds: ['m1'], message: 'x' });
    expect(res.status).toBe(403);
  });
  test.each(ROUTES)('%s %s allows super_admin', async (method, path) => {
    const res = await request(app)[method](path).set('Authorization', bearer('super_admin')).send({ memberIds: ['m1'], message: 'x' });
    expect(res.status).toBe(200);
  });
  test('financial_manager can notify but not suspend', async () => {
    expect((await request(app).post('/api/member-monitoring/m1/notify').set('Authorization', bearer('financial_manager')).send({})).status).toBe(200);
    expect((await request(app).post('/api/member-monitoring/m1/suspend').set('Authorization', bearer('financial_manager')).send({})).status).toBe(403);
  });
});
