import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockClientQuery = jest.fn();
const mockRelease = jest.fn();
const mockUpload = jest.fn();
const mockDelete = jest.fn();
const mockPersistMemberNotification = jest.fn();
const mockSendPushNotification = jest.fn();

const ROLE_IDS = {
  financial_manager: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  operational_manager: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  member: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
};

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient,
}));

// The fake multer attaches a receipt only when the test asks for one.
jest.unstable_mockModule('../../../src/config/documentStorage.js', () => ({
  getSignedUrl: jest.fn(),
  upload: {
    single: () => (req, _res, next) => {
      if (req.get('x-test-receipt') === 'yes') {
        req.file = { originalname: 'transfer.jpg', mimetype: 'image/jpeg', size: 1200 };
      }
      next();
    },
  },
  uploadToSupabase: mockUpload,
  deleteFromSupabase: mockDelete,
}));

jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  persistIdempotentMemberNotification: mockPersistMemberNotification,
  sendPushNotification: mockSendPushNotification,
}));

jest.unstable_mockModule('../../../src/middleware/auth.js', () => ({
  authenticateToken: (req, _res, next) => {
    const role = req.get('x-test-role') || 'financial_manager';
    req.user = { id: ROLE_IDS[role], role };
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

const INITIATIVE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DONATION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MEMBER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const RECEIPT_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const REQUEST_ID = '99999999-9999-4999-8999-999999999999';
const URL = `/api/initiatives-enhanced/${INITIATIVE_ID}/manual-contributions`;

const statements = () => mockClientQuery.mock.calls.map(([sql]) => String(sql).trim());

const configureTransaction = ({
  initiative = { id: INITIATIVE_ID, status: 'active', title: 'عانية زواج' },
  member = { id: MEMBER_ID, full_name: 'عضو الاختبار' },
  replay = null,
  insertError = null,
} = {}) => {
  mockClientQuery.mockImplementation((sql, params = []) => {
    const statement = String(sql).trim();
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) return { rows: [] };
    if (statement.includes('FROM initiatives')) return { rows: initiative ? [initiative] : [] };
    if (statement.includes('client_request_id = $2')) return { rows: replay ? [replay] : [] };
    if (statement.includes('FROM members')) return { rows: member ? [member] : [] };
    if (statement.startsWith('INSERT INTO documents_metadata')) return { rows: [{ id: RECEIPT_ID }] };
    if (statement.startsWith('INSERT INTO initiative_donations')) {
      if (insertError) throw insertError;
      return { rows: [{ id: DONATION_ID }] };
    }
    if (statement.startsWith('UPDATE initiative_donations')) {
      return {
        rows: [{
          id: DONATION_ID,
          initiative_id: INITIATIVE_ID,
          member_id: MEMBER_ID,
          amount: '200.00',
          payment_method: 'bank_transfer',
          status: 'completed',
          approved_by: params[0],
          approval_date: '2026-12-18T10:00:00.000Z',
          receipt_document_id: RECEIPT_ID,
          receipt_url: 'private/path.jpg',
        }],
      };
    }
    throw new Error(`Unexpected transaction SQL: ${statement}`);
  });
};

const post = ({ role = 'financial_manager', receipt = true, body = {} } = {}) =>
  request(app)
    .post(URL)
    .set('x-test-role', role)
    .set('x-test-receipt', receipt ? 'yes' : 'no')
    .send({ member_id: MEMBER_ID, amount: 200, payment_date: '2026-12-10', ...body });

beforeEach(() => {
  jest.clearAllMocks();
  mockGetClient.mockResolvedValue({ query: mockClientQuery, release: mockRelease });
  mockUpload.mockResolvedValue({ path: `${MEMBER_ID}/receipts/x.jpg`, size: 1200, type: 'image/jpeg' });
  mockPersistMemberNotification.mockResolvedValue({ notificationId: 'n-1', created: true });
  mockSendPushNotification.mockResolvedValue({ success: true });
  mockQuery.mockImplementation((_sql, params = []) => {
    const role = Object.entries(ROLE_IDS).find(([, id]) => id === params[0])?.[0];
    return { rows: role && (params[1] || []).includes(role) ? [{ id: params[0], role }] : [] };
  });
  configureTransaction();
});

describe('manual initiative contribution recorded by staff', () => {
  test('records the transfer, archives the receipt under the member and approves it', async () => {
    const response = await post({ body: { client_request_id: REQUEST_ID } });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.donation.status).toBe('completed');
    expect(response.body.donation.receipt_url).toBeUndefined();

    const documentCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO documents_metadata'));
    expect(documentCall[1][0]).toBe(MEMBER_ID);
    expect(documentCall[1][1]).toBe(ROLE_IDS.financial_manager);

    const insertCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO initiative_donations'));
    expect(insertCall[0]).toContain("'bank_transfer', 'pending'");
    expect(insertCall[1]).toEqual(expect.arrayContaining([MEMBER_ID, 200, '2026-12-10', RECEIPT_ID, REQUEST_ID]));

    const approveCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).trim().startsWith('UPDATE initiative_donations'));
    expect(approveCall[1]).toEqual([ROLE_IDS.financial_manager, DONATION_ID]);

    expect(statements()).toContain('COMMIT');
    expect(mockPersistMemberNotification).toHaveBeenCalledTimes(1);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  test('refuses a role that cannot review financial contributions', async () => {
    const response = await post({ role: 'operational_manager' });
    expect(response.status).toBe(403);
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  test('refuses an ordinary member', async () => {
    const response = await post({ role: 'member' });
    expect(response.status).toBe(403);
  });

  test('requires the transfer receipt and writes nothing without it', async () => {
    const response = await post({ receipt: false });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('INITIATIVE_RECEIPT_REQUIRED');
    expect(mockUpload).not.toHaveBeenCalled();
    expect(statements().some((sql) => sql.startsWith('INSERT'))).toBe(false);
    expect(statements()).toContain('ROLLBACK');
  });

  test('refuses cash or any method other than a bank transfer', async () => {
    const response = await post({ body: { payment_method: 'cash' } });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('UNVERIFIED_INITIATIVE_PAYMENT_METHOD');
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  test.each([
    ['a missing member', { member_id: 'nope' }],
    ['a zero amount', { amount: 0 }],
    ['a third decimal place', { amount: 10.001 }],
    ['a future transfer date', { payment_date: '2999-01-01' }],
    ['a malformed transfer date', { payment_date: '10/12/2026' }],
  ])('rejects %s before touching the database', async (_label, body) => {
    const response = await post({ body });
    expect(response.status).toBe(400);
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  test('accepts an amount with two decimal places', async () => {
    const response = await post({ body: { amount: 0.29 } });
    expect(response.status).toBe(201);
  });

  test('refuses a draft or archived initiative', async () => {
    configureTransaction({ initiative: { id: INITIATIVE_ID, status: 'archived', title: 'x' } });
    const response = await post();
    expect(response.status).toBe(409);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  test('returns 404 for an unknown member without storing the receipt', async () => {
    configureTransaction({ member: null });
    const response = await post();
    expect(response.status).toBe(404);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  test('a repeated submit returns the first record instead of a second one', async () => {
    configureTransaction({ replay: { id: DONATION_ID, status: 'completed', receipt_url: 'p' } });
    const response = await post({ body: { client_request_id: REQUEST_ID } });

    expect(response.status).toBe(200);
    expect(response.body.idempotent_replay).toBe(true);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(statements().some((sql) => sql.startsWith('INSERT'))).toBe(false);
  });

  test('removes the stored receipt when the database refuses the row', async () => {
    configureTransaction({ insertError: Object.assign(new Error('evidence'), { code: '23514' }) });
    const response = await post();

    expect(response.status).toBe(409);
    expect(statements()).toContain('ROLLBACK');
    expect(mockDelete).toHaveBeenCalledWith(`${MEMBER_ID}/receipts/x.jpg`);
    expect(mockPersistMemberNotification).not.toHaveBeenCalled();
  });
});
