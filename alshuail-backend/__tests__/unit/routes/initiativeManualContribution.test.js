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
  marriage_committee_chair: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7',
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

let assignedCommittee = 'marriage';

const statements = () => mockClientQuery.mock.calls.map(([sql]) => String(sql).trim());

const configureTransaction = ({
  initiative = { id: INITIATIVE_ID, status: 'active', committee: 'marriage', title: 'عانية زواج' },
  member = { id: MEMBER_ID, full_name: 'عضو الاختبار' },
  replay = null,
  insertError = null,
  lockedDonation = null,
} = {}) => {
  mockClientQuery.mockImplementation((sql, params = []) => {
    const statement = String(sql).trim();
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) return { rows: [] };
    if (statement.includes('FROM initiative_donations d')) return { rows: lockedDonation ? [lockedDonation] : [] };
    if (statement.startsWith('DELETE FROM initiative_donations')) return { rows: [{ id: DONATION_ID }] };
    if (statement.startsWith('UPDATE documents_metadata')) return { rows: [] };
    if (statement.includes('FROM initiatives')) return { rows: initiative ? [initiative] : [] };
    if (statement.includes('client_request_id = $2')) return { rows: replay ? [replay] : [] };
    if (statement.includes('FROM members')) return { rows: member ? [member] : [] };
    if (statement.startsWith('INSERT INTO documents_metadata')) return { rows: [{ id: RECEIPT_ID }] };
    if (statement.startsWith('INSERT INTO initiative_donations')) {
      if (insertError) throw insertError;
      return { rows: [{ id: DONATION_ID, status: 'pending', member_id: MEMBER_ID, receipt_url: 'private/path.jpg' }] };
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
  mockQuery.mockImplementation((sql, params = []) => {
    const statement = String(sql);
    if (statement.includes('SELECT committee FROM initiatives')) {
      return { rows: [{ committee: assignedCommittee }] };
    }
    if (statement.includes('WHERE i.committee = $1')) {
      return { rows: [{ id: INITIATIVE_ID, title_ar: 'عانية زواج', status: 'active', pending_count: 1 }] };
    }
    const role = Object.entries(ROLE_IDS).find(([, id]) => id === params[0])?.[0];
    return { rows: role && (params[1] || []).includes(role) ? [{ id: params[0], role }] : [] };
  });
  assignedCommittee = 'marriage';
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

describe('committee chair records a transfer for review', () => {
  test('the entry stays pending: no approval and no member notification', async () => {
    const response = await post({ role: 'marriage_committee_chair' });

    expect(response.status).toBe(201);
    expect(response.body.pending_review).toBe(true);
    expect(response.body.donation.status).toBe('pending');
    expect(response.body.donation.receipt_url).toBeUndefined();
    expect(statements().some((sql) => sql.startsWith('UPDATE initiative_donations'))).toBe(false);
    expect(statements()).toContain('COMMIT');
    expect(mockPersistMemberNotification).not.toHaveBeenCalled();
    expect(mockSendPushNotification).not.toHaveBeenCalled();

    const documentCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO documents_metadata'));
    expect(documentCall[1][1]).toBe(ROLE_IDS.marriage_committee_chair);
  });

  test.each([['another committee', 'diyas'], ['no committee', null]])(
    'is refused on an initiative assigned to %s',
    async (_label, committee) => {
      assignedCommittee = committee;
      const response = await post({ role: 'marriage_committee_chair' });
      expect(response.status).toBe(403);
      expect(mockGetClient).not.toHaveBeenCalled();
    }
  );

  test('is refused when the initiative is reassigned before the write', async () => {
    configureTransaction({ initiative: { id: INITIATIVE_ID, status: 'active', committee: 'diyas', title: 'x' } });
    const response = await post({ role: 'marriage_committee_chair' });
    expect(response.status).toBe(403);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(statements()).toContain('ROLLBACK');
  });

  test('can open the report of his committee initiative only', async () => {
    assignedCommittee = 'service_suspension';
    const response = await request(app)
      .get(`/api/initiatives-enhanced/${INITIATIVE_ID}/details`)
      .set('x-test-role', 'marriage_committee_chair');
    expect(response.status).toBe(403);
  });

  test('lists the initiatives of his committee', async () => {
    const response = await request(app)
      .get('/api/initiatives-enhanced/committee/mine')
      .set('x-test-role', 'marriage_committee_chair');

    expect(response.status).toBe(200);
    expect(response.body.committee).toBe('marriage');
    expect(response.body.initiatives).toHaveLength(1);
    const listCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('WHERE i.committee = $1'));
    expect(listCall[1]).toEqual(['marriage']);
  });

  test('the committee list is not for other roles', async () => {
    const response = await request(app)
      .get('/api/initiatives-enhanced/committee/mine')
      .set('x-test-role', 'financial_manager');
    expect(response.status).toBe(403);
  });

  test('cannot approve, reject or delete a contribution', async () => {
    for (const [method, path] of [
      ['patch', `/donations/${DONATION_ID}/approve`],
      ['patch', `/donations/${DONATION_ID}/reject`],
      ['delete', `/donations/${DONATION_ID}/staff-entry`],
    ]) {
      const response = await request(app)[method](`/api/initiatives-enhanced${path}`)
        .set('x-test-role', 'marriage_committee_chair');
      expect(response.status).toBe(403);
    }
    expect(mockGetClient).not.toHaveBeenCalled();
  });
});

describe('reviewer deletes a staff entry that was never reviewed', () => {
  const STAFF_ID = ROLE_IDS.marriage_committee_chair;
  const pendingStaffEntry = (overrides = {}) => ({
    id: DONATION_ID,
    initiative_id: INITIATIVE_ID,
    member_id: MEMBER_ID,
    status: 'pending',
    settlement_channel: 'manual_bank_transfer',
    receipt_document_id: RECEIPT_ID,
    _receipt_uploaded_by: STAFF_ID,
    approved_by: null,
    approval_date: null,
    rejection_reason: null,
    rejected_by_id: null,
    rejected_at: null,
    ...overrides,
  });
  const remove = (role = 'financial_manager') => request(app)
    .delete(`/api/initiatives-enhanced/donations/${DONATION_ID}/staff-entry`)
    .set('x-test-role', role);

  test('removes the row and retires its receipt', async () => {
    configureTransaction({ lockedDonation: pendingStaffEntry() });
    const response = await remove();

    expect(response.status).toBe(200);
    const sql = statements();
    expect(sql.some((statement) => statement.startsWith('DELETE FROM initiative_donations'))).toBe(true);
    expect(sql.some((statement) => statement.startsWith('UPDATE documents_metadata'))).toBe(true);
    expect(sql).toContain('COMMIT');
    expect(mockPersistMemberNotification).not.toHaveBeenCalled();
  });

  test.each([
    ['an approved contribution', { status: 'completed', approved_by: STAFF_ID, approval_date: '2026-12-27' }],
    ['a rejected contribution', { status: 'rejected', rejection_reason: 'x', rejected_by_id: STAFF_ID, rejected_at: '2026-12-27' }],
    ['a gateway payment', { settlement_channel: 'gateway' }],
    ['a transfer the member uploaded himself', { _receipt_uploaded_by: MEMBER_ID }],
  ])('refuses %s', async (_label, overrides) => {
    configureTransaction({ lockedDonation: pendingStaffEntry(overrides) });
    const response = await remove();

    expect(response.status).toBe(409);
    expect(statements().some((statement) => statement.startsWith('DELETE'))).toBe(false);
    expect(statements()).toContain('ROLLBACK');
  });

  test('returns 404 for an unknown contribution', async () => {
    const response = await remove();
    expect(response.status).toBe(404);
  });

  test('is limited to financial reviewers', async () => {
    const response = await remove('operational_manager');
    expect(response.status).toBe(403);
  });
});

describe('initiative committee input', () => {
  test('accepts the three committees and null, refuses anything else', async () => {
    const { normalizeInitiativeInput } = await import('../../../src/utils/initiativeInput.js');
    for (const committee of ['marriage', 'service_suspension', 'diyas']) {
      expect(normalizeInitiativeInput({ committee }, { partial: true })).toEqual({ data: { committee }, errors: [] });
    }
    expect(normalizeInitiativeInput({ committee: '' }, { partial: true }).data.committee).toBeNull();
    expect(normalizeInitiativeInput({ committee: 'finance' }, { partial: true }).errors).toHaveLength(1);
    expect(normalizeInitiativeInput({ title_ar: 'x' }).data).not.toHaveProperty('committee');
  });
});
