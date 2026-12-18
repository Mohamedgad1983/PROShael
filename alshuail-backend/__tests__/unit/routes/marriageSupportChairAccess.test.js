/**
 * Marriage committee chair (staff `users` account) access to the admin
 * marriage-support workflow, including the chairman approval and the
 * disbursement, plus the narrow witness/committee-signer candidate picker.
 */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const handler = (name) => jest.fn((req, res) => res.json({
  handler: name,
  actorMemberId: req.actorMemberId ?? null,
  actorIdentityIds: req.actorIdentityIds ?? null,
}));

const adminHandlers = {
  listRequests: handler('listRequests'),
  getRequest: handler('getRequest'),
  searchCandidates: handler('searchCandidates'),
  startCommitteeReview: handler('startCommitteeReview'),
  linkInitiative: handler('linkInitiative'),
  signCommittee: handler('signCommittee'),
  signWitness: handler('signWitness'),
  reject: handler('reject'),
  chairmanApprove: handler('chairmanApprove'),
  recordDisbursement: handler('recordDisbursement'),
};
const participantHandlers = {
  downloadParticipantContract: handler('downloadParticipantContract'),
  downloadParticipantPdf: handler('downloadParticipantPdf'),
  enterCommitteeDataSecure: handler('enterCommitteeDataSecure'),
  generatePdfSecure: handler('generatePdfSecure'),
  getMyParticipantRequest: handler('getMyParticipantRequest'),
  listMyParticipantRequests: handler('listMyParticipantRequests'),
  remindNextSigner: handler('remindNextSigner'),
  signAsParticipant: handler('signAsParticipant'),
};

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query: mockQuery, getClient: jest.fn() }));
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
jest.unstable_mockModule('../../../src/controllers/adminMarriageSupportController.js', () => adminHandlers);
jest.unstable_mockModule('../../../src/controllers/marriageSupportParticipantController.js', () => participantHandlers);
jest.unstable_mockModule('../../../src/controllers/marriageSupportController.js', () => ({
  getEligibility: handler('getEligibility'),
  create: handler('create'),
  cancelMy: handler('cancelMy'),
}));

const { config } = await import('../../../src/config/env.js');
const routes = await import('../../../src/routes/marriageSupport.js');

const app = express();
app.use(express.json());
app.use('/api/marriage-support', routes.memberRouter);
app.use('/api/admin/marriage-support', routes.adminRouter);

const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const CHAIR_ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const CHAIR_MEMBER_ID = '33333333-3333-4333-8333-333333333333';

const tokenFor = (role, id = CHAIR_ACCOUNT_ID) => `Bearer ${jwt.sign({ id, role }, config.jwt.secret)}`;

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [] });
});

describe('route role lists', () => {
  test('chairman steps admit the committee chair and keep super_admin', () => {
    expect(routes.CHAIRMAN_ROLES).toEqual(expect.arrayContaining(['super_admin', 'marriage_committee_chair']));
    expect(routes.COMMITTEE_ROLES).toEqual(expect.arrayContaining(['super_admin', 'marriage_committee_chair']));
    expect(routes.CHAIRMAN_ROLES).not.toContain('admin');
    expect(routes.CHAIRMAN_ROLES).not.toContain('financial_manager');
  });
});

describe('admin workflow endpoints for marriage_committee_chair', () => {
  test.each([
    ['post', 'start-review', 'startCommitteeReview'],
    ['post', 'link-initiative', 'linkInitiative'],
    ['post', 'enter-data', 'enterCommitteeDataSecure'],
    ['post', 'generate-pdf', 'generatePdfSecure'],
    ['post', 'sign-committee', 'signCommittee'],
    ['post', 'remind-next-signer', 'remindNextSigner'],
    ['post', 'reject', 'reject'],
    ['post', 'chairman-approve', 'chairmanApprove'],
    ['post', 'disburse', 'recordDisbursement'],
  ])('%s /:id/%s reaches %s', async (method, action, name) => {
    const res = await request(app)[method](`/api/admin/marriage-support/${REQUEST_ID}/${action}`)
      .set('Authorization', tokenFor('marriage_committee_chair'))
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.handler).toBe(name);
  });

  test.each(['chairman-approve', 'disburse'])('super_admin still reaches %s', async (action) => {
    const res = await request(app).post(`/api/admin/marriage-support/${REQUEST_ID}/${action}`)
      .set('Authorization', tokenFor('super_admin'))
      .send({});
    expect(res.status).toBe(200);
  });

  test.each(['admin', 'financial_manager', 'member', 'committee_witness'])(
    '%s cannot approve or disburse',
    async (role) => {
      for (const action of ['chairman-approve', 'disburse']) {
        const res = await request(app).post(`/api/admin/marriage-support/${REQUEST_ID}/${action}`)
          .set('Authorization', tokenFor(role))
          .send({});
        expect(res.status).toBe(403);
      }
    }
  );
});

describe('GET /api/admin/marriage-support/candidates', () => {
  test('is routed to the narrow picker (not /:id) for the committee chair', async () => {
    const res = await request(app).get('/api/admin/marriage-support/candidates?q=ab')
      .set('Authorization', tokenFor('marriage_committee_chair'));
    expect(res.status).toBe(200);
    expect(res.body.handler).toBe('searchCandidates');
    expect(adminHandlers.getRequest).not.toHaveBeenCalled();
  });

  test.each(['admin', 'financial_manager', 'member', 'committee_witness'])('rejects %s', async (role) => {
    const res = await request(app).get('/api/admin/marriage-support/candidates?q=ab')
      .set('Authorization', tokenFor(role));
    expect(res.status).toBe(403);
    expect(adminHandlers.searchCandidates).not.toHaveBeenCalled();
  });

  test('requires authentication', async () => {
    const res = await request(app).get('/api/admin/marriage-support/candidates?q=ab');
    expect(res.status).toBe(401);
  });
});

describe('actor member identity on signing routes', () => {
  test('sign-committee receives the explicitly linked member id first', async () => {
    mockQuery.mockResolvedValue({ rows: [{ id: CHAIR_MEMBER_ID }] });
    const res = await request(app).post(`/api/admin/marriage-support/${REQUEST_ID}/sign-committee`)
      .set('Authorization', tokenFor('marriage_committee_chair'))
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.actorIdentityIds).toEqual([CHAIR_MEMBER_ID, CHAIR_ACCOUNT_ID]);
    const lookup = mockQuery.mock.calls.find(([sql]) => sql.includes('u.member_id'));
    expect(lookup).toBeDefined();
    expect(lookup[1]).toEqual([CHAIR_ACCOUNT_ID]);
  });

  test('an unlinked staff account keeps only its own id', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = await request(app).post(`/api/marriage-support/me/${REQUEST_ID}/sign`)
      .set('Authorization', tokenFor('marriage_committee_chair'))
      .send({});
    expect(res.body.actorIdentityIds).toEqual([CHAIR_ACCOUNT_ID]);
  });

  test('member tokens are not looked up at all', async () => {
    const res = await request(app).post(`/api/marriage-support/me/${REQUEST_ID}/sign`)
      .set('Authorization', tokenFor('member', CHAIR_MEMBER_ID))
      .send({});
    expect(res.body.actorIdentityIds).toEqual([CHAIR_MEMBER_ID]);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('u.member_id'))).toBe(false);
  });
});
