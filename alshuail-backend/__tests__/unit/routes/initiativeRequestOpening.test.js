import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockClientQuery = jest.fn();
const mockAlertStaff = jest.fn();

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const CHAIR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7';
const INITIATIVE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MEMBER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query: mockQuery, getClient: mockGetClient }));
jest.unstable_mockModule('../../../src/config/documentStorage.js', () => ({
  getSignedUrl: jest.fn(),
  upload: { single: () => (req, _res, next) => { req.file = { originalname: 'r.jpg', mimetype: 'image/jpeg', size: 10 }; next(); } },
  uploadToSupabase: jest.fn(),
  deleteFromSupabase: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  persistIdempotentMemberNotification: jest.fn(),
  sendPushNotification: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/staffAlertService.js', () => ({ alertStaff: mockAlertStaff }));
jest.unstable_mockModule('../../../src/middleware/auth.js', () => ({
  authenticateToken: (req, _res, next) => {
    req.user = { id: req.get('x-test-chair') ? CHAIR_ID : ADMIN_ID };
    next();
  },
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const { default: router } = await import('../../../src/routes/initiativesEnhanced.js');
const app = express();
app.use(express.json());
app.use('/api/initiatives-enhanced', router);

let before = { committee: null, request_stage: null };
let lockedInitiative = null;

const statements = () => mockClientQuery.mock.calls.map(([sql]) => String(sql).trim());
const opened = () => statements().some((sql) => sql.startsWith('INSERT INTO initiative_request_events'));

beforeEach(() => {
  jest.clearAllMocks();
  before = { committee: null, request_stage: null };
  lockedInitiative = null;
  mockQuery.mockImplementation((sql, params = []) => {
    const statement = String(sql);
    if (statement.includes('SELECT committee FROM initiatives')) return { rows: [{ committee: 'marriage' }] };
    const role = params[0] === ADMIN_ID ? 'super_admin' : 'marriage_committee_chair';
    return { rows: (params[1] || []).includes(role) ? [{ id: params[0], role }] : [] };
  });
  mockClientQuery.mockImplementation((sql, params = []) => {
    const statement = String(sql).trim();
    if (statement.startsWith('INSERT INTO initiatives')) {
      return { rows: [{ id: INITIATIVE_ID, serial_number: '2026-0004', title_ar: params[1], committee: params[14] }] };
    }
    if (statement.startsWith('SELECT committee, request_stage')) return { rows: [before] };
    if (statement.startsWith('UPDATE initiatives SET') && statement.includes('RETURNING *')) {
      return { rows: [{ id: INITIATIVE_ID, serial_number: '2026-0001', title_ar: 'عانية زواج' }] };
    }
    if (statement.includes('FROM initiatives')) return { rows: lockedInitiative ? [lockedInitiative] : [] };
    return { rows: [] };
  });
  mockGetClient.mockResolvedValue({ query: mockClientQuery, release: jest.fn() });
});

describe('an approval request opens with the marriage committee', () => {
  test('creating a marriage-committee initiative assigns it to the chair and alerts him', async () => {
    const response = await request(app).post('/api/initiatives-enhanced')
      .send({ title_ar: 'عانية زواج', status: 'active', committee: 'marriage' });

    expect(response.status).toBe(201);
    expect(response.body.initiative.request_stage).toBe('committee');
    expect(response.body.initiative.serial_number).toBe('2026-0004');
    expect(opened()).toBe(true);
    expect(statements()).toContain('COMMIT');
    expect(mockAlertStaff).toHaveBeenCalledWith(expect.objectContaining({ roles: ['marriage_committee_chair'] }));
  });

  test.each(['diyas', 'service_suspension', null])('committee %s opens no request', async (committee) => {
    const response = await request(app).post('/api/initiatives-enhanced')
      .send({ title_ar: 'مبادرة', status: 'active', committee });

    expect(response.status).toBe(201);
    expect(opened()).toBe(false);
    expect(mockAlertStaff).not.toHaveBeenCalled();
  });

  test('assigning an existing initiative to the marriage committee opens the request', async () => {
    const response = await request(app).put(`/api/initiatives-enhanced/${INITIATIVE_ID}`).send({ committee: 'marriage' });
    expect(response.status).toBe(200);
    expect(response.body.initiative.request_stage).toBe('committee');
    expect(opened()).toBe(true);
  });

  test('an edit that keeps the committee does not open a second request', async () => {
    before = { committee: 'marriage', request_stage: 'committee' };
    const response = await request(app).put(`/api/initiatives-enhanced/${INITIATIVE_ID}`)
      .send({ committee: 'marriage', title_ar: 'عانية زواج محدثة' });
    expect(response.status).toBe(200);
    expect(opened()).toBe(false);
  });

  test('moving it to another committee before forwarding withdraws the request', async () => {
    before = { committee: 'marriage', request_stage: 'committee' };
    const response = await request(app).put(`/api/initiatives-enhanced/${INITIATIVE_ID}`).send({ committee: 'diyas' });
    expect(response.status).toBe(200);
    expect(response.body.initiative.request_stage).toBeNull();
    expect(statements().some((sql) => sql.includes('request_stage = NULL'))).toBe(true);
  });

  test('the committee cannot change once the request was forwarded', async () => {
    before = { committee: 'marriage', request_stage: 'finance' };
    const response = await request(app).put(`/api/initiatives-enhanced/${INITIATIVE_ID}`).send({ committee: 'diyas' });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('INITIATIVE_REQUEST_IN_PROGRESS');
    expect(statements()).toContain('ROLLBACK');
  });

  test('the chair cannot add contributors after forwarding the request', async () => {
    lockedInitiative = { id: INITIATIVE_ID, status: 'active', committee: 'marriage', request_stage: 'executive', title: 'x' };
    const response = await request(app)
      .post(`/api/initiatives-enhanced/${INITIATIVE_ID}/manual-contributions`)
      .set('x-test-chair', 'yes')
      .send({ member_id: MEMBER_ID, amount: 100, payment_method: 'bank_transfer' });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('INITIATIVE_REQUEST_FORWARDED');
  });
});
