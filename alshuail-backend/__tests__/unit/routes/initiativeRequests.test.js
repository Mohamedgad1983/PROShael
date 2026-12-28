import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockClientQuery = jest.fn();
const mockRelease = jest.fn();
const mockUpload = jest.fn();
const mockDelete = jest.fn();
const mockAlertStaff = jest.fn();

const ROLE_IDS = {
  marriage_committee_chair: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  executive_director: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  financial_manager: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  super_admin: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  operational_manager: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
};

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient,
}));

jest.unstable_mockModule('../../../src/config/documentStorage.js', () => ({
  getSignedUrl: (path) => `/signed/${path}`,
  upload: {
    single: () => (req, _res, next) => {
      const type = req.get('x-test-file');
      if (type) {
        req.file = { originalname: 'document.pdf', mimetype: type, size: 2048 };
      }
      next();
    },
  },
  uploadToSupabase: mockUpload,
  deleteFromSupabase: mockDelete,
}));

jest.unstable_mockModule('../../../src/services/staffAlertService.js', () => ({
  alertStaff: mockAlertStaff,
}));

jest.unstable_mockModule('../../../src/middleware/auth.js', () => ({
  authenticateToken: (req, _res, next) => {
    const role = req.get('x-test-role');
    req.user = { id: ROLE_IDS[role], role };
    next();
  },
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const { default: router, REQUEST_ACTIONS, STAGE_ROLES } = await import('../../../src/routes/initiativeRequests.js');

const app = express();
app.use(express.json());
app.use('/api/initiative-requests', router);

const INITIATIVE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const EVENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ACTIONS_URL = `/api/initiative-requests/${INITIATIVE_ID}/actions`;

let stage = 'committee';
let listRows = [];

const statements = () => mockClientQuery.mock.calls.map(([sql]) => String(sql).trim());

beforeEach(() => {
  jest.clearAllMocks();
  stage = 'committee';
  listRows = [];
  mockQuery.mockImplementation((sql, params = []) => {
    const statement = String(sql);
    if (statement.includes('FROM users')) {
      const role = Object.entries(ROLE_IDS).find(([, id]) => id === params[0])?.[0];
      return { rows: role && params[1].includes(role) ? [{ id: params[0], role, name: 'موظف الاختبار' }] : [] };
    }
    if (statement.includes('COUNT(*)')) return { rows: [{ count: 1 }] };
    if (statement.includes('FROM initiative_request_events')) {
      return { rows: [{ id: EVENT_ID, action: 'assigned_to_committee', to_stage: 'committee', attachment_path: null }] };
    }
    if (statement.includes('FROM initiative_donations')) {
      return { rows: [{ id: 'd1', amount: '500.00', full_name: 'عضو' }, { id: 'd2', amount: '250.50', full_name: 'عضو آخر' }] };
    }
    if (statement.includes('WHERE i.id = $1')) {
      return { rows: params[1].includes(stage)
        ? [{ id: INITIATIVE_ID, serial_number: '2026-0003', request_stage: stage, current_amount: '750.50', target_amount: null }]
        : [] };
    }
    if (statement.includes('FROM initiatives i')) {
      return { rows: listRows.filter((row) => params[0].includes(row.request_stage)) };
    }
    return { rows: [] };
  });
  mockClientQuery.mockImplementation((sql, params = []) => {
    const statement = String(sql).trim();
    if (statement.includes('FOR UPDATE')) {
      return { rows: stage ? [{ id: INITIATIVE_ID, serial_number: '2026-0003', request_stage: stage, title: 'عانية زواج' }] : [] };
    }
    if (statement.startsWith('INSERT INTO initiative_request_events')) {
      return { rows: [{ id: EVENT_ID, action: params[1], from_stage: params[2], to_stage: params[3], reason: params[7], attachment_path: params[9], attachment_kind: params[8] }] };
    }
    return { rows: [] };
  });
  mockGetClient.mockResolvedValue({ query: mockClientQuery, release: mockRelease });
  mockUpload.mockResolvedValue({ path: 'initiative-requests/x/file.pdf' });
});

const act = ({ role, action, reason, kind, file } = {}) => {
  const call = request(app).post(ACTIONS_URL).set('x-test-role', role);
  if (file) call.set('x-test-file', file);
  return call.send({ action, reason, attachment_kind: kind });
};

describe('initiative request chain', () => {
  test('the chair forwards to the executive director, who is alerted', async () => {
    const response = await act({ role: 'marriage_committee_chair', action: 'forward_to_executive' });

    expect(response.status).toBe(200);
    expect(response.body.request_stage).toBe('executive');
    expect(statements()).toContain('COMMIT');
    const update = mockClientQuery.mock.calls.find(([sql]) => String(sql).startsWith('UPDATE initiatives'));
    expect(update[1]).toEqual([INITIATIVE_ID, 'executive']);
    expect(mockAlertStaff).toHaveBeenCalledWith(expect.objectContaining({
      roles: STAGE_ROLES.executive,
      idempotencyKey: `initiative-request:${EVENT_ID}`,
    }));
    expect(mockAlertStaff.mock.calls[0][0].body).toContain('2026-0003');
  });

  test('the executive approval requires the disbursement letter', async () => {
    stage = 'executive';
    const missing = await act({ role: 'executive_director', action: 'executive_approve' });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('REQUEST_ATTACHMENT_REQUIRED');
    expect(mockGetClient).not.toHaveBeenCalled();

    const response = await act({ role: 'executive_director', action: 'executive_approve', file: 'application/pdf' });
    expect(response.status).toBe(200);
    expect(response.body.request_stage).toBe('finance');
    const insert = mockClientQuery.mock.calls.find(([sql]) => String(sql).trim().startsWith('INSERT INTO initiative_request_events'));
    expect(insert[1][8]).toBe('disbursement_letter');
    expect(insert[1][9]).toBe('initiative-requests/x/file.pdf');
  });

  test.each([
    ['executive_director', 'executive', 'executive_reject', 'committee'],
    ['financial_manager', 'finance', 'finance_reject', 'executive'],
    ['super_admin', 'board', 'board_return', 'finance'],
  ])('%s at %s: %s needs a reason and goes back to %s', async (role, at, action, back) => {
    stage = at;
    const noReason = await act({ role, action, reason: '  ' });
    expect(noReason.status).toBe(400);
    expect(noReason.body.code).toBe('REQUEST_REASON_REQUIRED');

    const response = await act({ role, action, reason: 'المبلغ لا يطابق الكشف' });
    expect(response.status).toBe(200);
    expect(response.body.request_stage).toBe(back);
    expect(response.body.event.reason).toBe('المبلغ لا يطابق الكشف');
  });

  test('finance forwards with a voucher or a transfer receipt only', async () => {
    stage = 'finance';
    const wrongKind = await act({ role: 'financial_manager', action: 'finance_forward', kind: 'disbursement_letter', file: 'image/png' });
    expect(wrongKind.status).toBe(400);

    const noFile = await act({ role: 'financial_manager', action: 'finance_forward', kind: 'transfer_receipt' });
    expect(noFile.body.code).toBe('REQUEST_ATTACHMENT_REQUIRED');

    const badType = await act({ role: 'financial_manager', action: 'finance_forward', kind: 'transfer_receipt', file: 'text/html' });
    expect(badType.status).toBe(400);

    const response = await act({ role: 'financial_manager', action: 'finance_forward', kind: 'transfer_receipt', file: 'image/png' });
    expect(response.status).toBe(200);
    expect(response.body.request_stage).toBe('board');
  });

  test('the board chair saves and the request closes without an alert', async () => {
    stage = 'board';
    const response = await act({ role: 'super_admin', action: 'board_save' });
    expect(response.status).toBe(200);
    expect(response.body.request_stage).toBe('closed');
    expect(mockAlertStaff).not.toHaveBeenCalled();
  });

  test('every action belongs to exactly one stage holder', async () => {
    for (const [action, rule] of Object.entries(REQUEST_ACTIONS)) {
      for (const role of Object.keys(ROLE_IDS)) {
        if (STAGE_ROLES[rule.from].includes(role)) continue;
        stage = rule.from;
        const response = await act({ role, action, reason: 'سبب واضح للاختبار', kind: 'transfer_receipt', file: 'application/pdf' });
        expect(response.status).toBe(403);
      }
    }
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  test('an action on a request that already moved is refused', async () => {
    stage = 'finance';
    const response = await act({ role: 'marriage_committee_chair', action: 'forward_to_executive' });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('REQUEST_STAGE_CHANGED');
    expect(statements()).toContain('ROLLBACK');
  });

  test('an initiative without a request is not found', async () => {
    stage = null;
    const response = await act({ role: 'marriage_committee_chair', action: 'forward_to_executive' });
    expect(response.status).toBe(404);
  });

  test('the stored file is removed when the write fails', async () => {
    stage = 'executive';
    mockClientQuery.mockImplementation((sql) => {
      const statement = String(sql).trim();
      if (statement.includes('FOR UPDATE')) return { rows: [{ id: INITIATIVE_ID, serial_number: '2026-0003', request_stage: 'executive', title: 'x' }] };
      if (statement.startsWith('INSERT INTO initiative_request_events')) throw Object.assign(new Error('check'), { code: '23514' });
      return { rows: [] };
    });
    const response = await act({ role: 'executive_director', action: 'executive_approve', file: 'application/pdf' });
    expect(response.status).toBe(409);
    expect(mockDelete).toHaveBeenCalledWith('initiative-requests/x/file.pdf');
    expect(statements()).toContain('ROLLBACK');
  });

  test('unknown action and unknown role are refused', async () => {
    expect((await act({ role: 'super_admin', action: 'delete_everything' })).status).toBe(400);
    expect((await act({ role: 'operational_manager', action: 'board_save' })).status).toBe(403);
  });
});

describe('initiative request list and detail', () => {
  test('the inbox holds only what waits on the caller', async () => {
    listRows = [
      { id: '1', serial_number: '2026-0001', request_stage: 'executive' },
      { id: '2', serial_number: '2026-0002', request_stage: 'finance' },
      { id: '3', serial_number: '2026-0003', request_stage: 'committee' },
    ];
    const inbox = await request(app).get('/api/initiative-requests').set('x-test-role', 'executive_director');
    expect(inbox.body.requests.map((row) => row.serial_number)).toEqual(['2026-0001']);
    expect(inbox.body.requests[0].awaiting_me).toBe(true);

    const all = await request(app).get('/api/initiative-requests?scope=all').set('x-test-role', 'executive_director');
    expect(all.body.requests.map((row) => row.serial_number)).toEqual(['2026-0001', '2026-0002']);
  });

  test('search and date filters reach the query; a bad date is refused', async () => {
    await request(app).get('/api/initiative-requests?scope=all&q=2026-0003&from=2026-12-01&to=2026-12-31')
      .set('x-test-role', 'super_admin');
    const call = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM initiatives i'));
    expect(call[1].slice(1)).toEqual(['%2026-0003%', '2026-12-01', '2026-12-31']);

    const bad = await request(app).get('/api/initiative-requests?from=12/2026').set('x-test-role', 'super_admin');
    expect(bad.status).toBe(400);
  });

  test('detail returns the log, contributors with their total, and allowed actions', async () => {
    stage = 'finance';
    const response = await request(app).get(`/api/initiative-requests/${INITIATIVE_ID}`).set('x-test-role', 'financial_manager');

    expect(response.status).toBe(200);
    expect(response.body.request.serial_number).toBe('2026-0003');
    expect(response.body.allowed_actions).toEqual(['finance_forward', 'finance_reject']);
    expect(response.body.contributors_total).toBe(750.5);
    expect(response.body.events).toHaveLength(1);
  });

  test('a role cannot open a request that has not reached it', async () => {
    stage = 'committee';
    const response = await request(app).get(`/api/initiative-requests/${INITIATIVE_ID}`).set('x-test-role', 'financial_manager');
    expect(response.status).toBe(404);
  });

  test('roles outside the chain see nothing', async () => {
    const response = await request(app).get('/api/initiative-requests').set('x-test-role', 'operational_manager');
    expect(response.status).toBe(403);
  });
});
