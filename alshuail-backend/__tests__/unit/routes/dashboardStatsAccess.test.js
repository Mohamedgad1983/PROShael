/**
 * GET /api/dashboard/stats is restricted to real admin roles and is never
 * publicly cacheable.
 */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockGetDashboardStats = jest.fn((req, res) => res.json({ success: true, data: { ok: true } }));

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn().mockResolvedValue({ rows: [] }),
  getClient: jest.fn(),
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn(), auth: jest.fn() },
}));
jest.unstable_mockModule('../../../src/middleware/auth.js', () => ({
  authenticateToken: (req, res, next) => {
    const token = (req.get('authorization') || '').replace(/^Bearer /, '');
    if (!token) {return res.status(401).json({ success: false });}
    req.user = jwt.decode(token);
    return next();
  },
}));
jest.unstable_mockModule('../../../src/controllers/dashboardController.js', () => ({
  getDashboardStats: mockGetDashboardStats,
}));

const { config } = await import('../../../src/config/env.js');
const { default: dashboardRouter, DASHBOARD_STATS_ROLES } = await import('../../../src/routes/dashboard.js');

const app = express();
app.use('/api/dashboard', dashboardRouter);
const tokenFor = (role) => `Bearer ${jwt.sign({ id: '11111111-1111-4111-8111-111111111111', role }, config.jwt.secret)}`;

beforeEach(() => jest.clearAllMocks());

describe('GET /api/dashboard/stats', () => {
  test('lists only admin roles', () => {
    expect(DASHBOARD_STATS_ROLES).toEqual(expect.arrayContaining(['super_admin', 'admin', 'financial_manager', 'operational_manager']));
    expect(DASHBOARD_STATS_ROLES).not.toContain('marriage_committee_chair');
    expect(DASHBOARD_STATS_ROLES).not.toContain('member');
  });

  test.each(['super_admin', 'admin', 'financial_manager', 'operational_manager'])('allows %s with a private cache header', async (role) => {
    const res = await request(app).get('/api/dashboard/stats').set('Authorization', tokenFor(role));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, max-age=300');
    expect(res.headers['cache-control']).not.toMatch(/public/);
  });

  test.each(['marriage_committee_chair', 'committee_witness', 'member', 'brouj_partner'])('rejects %s', async (role) => {
    const res = await request(app).get('/api/dashboard/stats').set('Authorization', tokenFor(role));
    expect(res.status).toBe(403);
    expect(mockGetDashboardStats).not.toHaveBeenCalled();
    expect(res.headers['cache-control'] || '').not.toMatch(/public|max-age/);
  });

  test('rejects unauthenticated requests without any cache header', async () => {
    const res = await request(app).get('/api/dashboard/stats');
    expect(res.status).toBe(401);
    expect(res.headers['cache-control'] || '').not.toMatch(/public|max-age/);
    expect(mockGetDashboardStats).not.toHaveBeenCalled();
  });
});
