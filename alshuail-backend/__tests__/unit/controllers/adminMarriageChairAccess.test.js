/**
 * adminMarriageSupportController: the marriage committee chair (a staff
 * `users` account linked to a member row) can run the chairman steps, signs
 * with his linked member id, and uses a narrow candidate picker.
 */
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const CHAIR_ACCOUNT = { id: '22222222-2222-4222-8222-222222222222', role: 'marriage_committee_chair' };
const CHAIR_MEMBER_ID = '33333333-3333-4333-8333-333333333333';
const SUPER_ADMIN = { id: '44444444-4444-4444-8444-444444444444', role: 'super_admin' };
const FUND_ADMIN = { id: '55555555-5555-4555-8555-555555555555', role: 'admin' };

const mockQuery = jest.fn();
const mockTransition = jest.fn();
const mockRecordSignature = jest.fn();
const mockFinancingEnabled = jest.fn();

const mockGetClient = jest.fn();
jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient,
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.unstable_mockModule('../../../src/services/marriageSupportService.js', () => ({
  MARRIAGE_STATUS: {
    UNDER_COMMITTEE_REVIEW: 'under_committee_review',
    APPROVED_BY_CHAIRMAN: 'approved_by_chairman',
    COMPLETED: 'completed',
    REJECTED: 'rejected',
  },
  SIGNER_ROLE: { WITNESS_1: 'witness_1', WITNESS_2: 'witness_2', COMMITTEE_CHAIR: 'committee_chair' },
  transitionStatus: mockTransition,
  calculateAndSnapshot: jest.fn(),
  generatePdfAndStamp: jest.fn(),
  recordSignature: mockRecordSignature,
  dispatchStatusNotification: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/statusHistoryService.js', () => ({
  getStatusHistory: jest.fn().mockResolvedValue([]),
  recordStatusChange: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/marriageSignatureStateService.js', () => ({
  attachMarriageSignatureState: jest.fn((row) => row),
}));
jest.unstable_mockModule('../../../src/services/financingRepaymentService.js', () => ({
  FINANCING_PROGRAM: { MARRIAGE: 'marriage_support' },
  createRepaymentPlanInTransaction: jest.fn(),
  defaultFirstDueDate: jest.fn(),
  getRepaymentPlanByRequest: jest.fn(),
  isFinancingRepaymentEnabled: mockFinancingEnabled,
  resolveFinancingTier: jest.fn(),
  validateInstallmentCount: jest.fn(),
}));

const controller = await import('../../../src/controllers/adminMarriageSupportController.js');

function recorder() {
  const res = { statusCode: 200, body: null, headers: {} };
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  res.setHeader = jest.fn((k, v) => { res.headers[k] = v; });
  return res;
}

/** Linked-member lookup used by resolveWorkflowMemberId. */
function mockLinkedMember(memberId) {
  mockQuery.mockImplementation((sql) => {
    if (sql.includes('u.member_id')) {return { rows: memberId ? [{ id: memberId }] : [] };}
    return { rows: [] };
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [] });
  mockTransition.mockResolvedValue({ id: REQUEST_ID });
  mockRecordSignature.mockResolvedValue({ ok: true });
});

describe('chairman steps', () => {
  test('the committee chair can give the final chairman approval', async () => {
    const res = recorder();
    await controller.chairmanApprove({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(mockTransition).toHaveBeenCalledWith(expect.objectContaining({
      toStatus: 'approved_by_chairman',
      actorRole: 'marriage_committee_chair',
      extraUpdates: expect.objectContaining({ chairman_id: CHAIR_ACCOUNT.id }),
    }));
  });

  test('super_admin approval is unchanged', async () => {
    const res = recorder();
    await controller.chairmanApprove({ params: { id: REQUEST_ID }, user: SUPER_ADMIN, body: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(mockTransition).toHaveBeenCalledWith(expect.objectContaining({ actorRole: 'super_admin' }));
  });

  test('a general admin cannot approve', async () => {
    const res = recorder();
    await controller.chairmanApprove({ params: { id: REQUEST_ID }, user: FUND_ADMIN, body: {} }, res);
    expect(res.statusCode).toBe(403);
    expect(mockTransition).not.toHaveBeenCalled();
  });

  test('the committee chair passes the disbursement role check', async () => {
    mockFinancingEnabled.mockReturnValue(true);
    const res = recorder();
    await controller.recordDisbursement({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body: { amount: 0 } }, res);
    // Past the role gate: rejected for the invalid amount, not for the role.
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('INVALID_AMOUNT');
  });

  test('a general admin cannot disburse', async () => {
    mockFinancingEnabled.mockReturnValue(true);
    const res = recorder();
    await controller.recordDisbursement({ params: { id: REQUEST_ID }, user: FUND_ADMIN, body: { amount: 10 } }, res);
    expect(res.statusCode).toBe(403);
  });
});

describe('committee identity resolution', () => {
  test('start-review records the linked member as committee chair', async () => {
    mockLinkedMember(CHAIR_MEMBER_ID);
    const res = recorder();
    await controller.startCommitteeReview({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT }, res);
    expect(mockTransition).toHaveBeenCalledWith(expect.objectContaining({
      changedById: CHAIR_ACCOUNT.id,
      extraUpdates: expect.objectContaining({ committee_chair_id: CHAIR_MEMBER_ID }),
    }));
  });

  test('start-review keeps the account id when no member is linked', async () => {
    mockLinkedMember(null);
    const res = recorder();
    await controller.startCommitteeReview({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT }, res);
    expect(mockTransition).toHaveBeenCalledWith(expect.objectContaining({
      extraUpdates: expect.objectContaining({ committee_chair_id: CHAIR_ACCOUNT.id }),
    }));
  });

  test('sign-committee signs with the linked member id and offers the account id as alternate', async () => {
    mockLinkedMember(CHAIR_MEMBER_ID);
    const res = recorder();
    await controller.signCommittee({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, headers: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(mockRecordSignature).toHaveBeenCalledWith(expect.objectContaining({
      signerRole: 'committee_chair',
      signerMemberId: CHAIR_MEMBER_ID,
      alternateSignerIds: [CHAIR_ACCOUNT.id],
    }));
  });

  test('sign-witness accepts the linked member id of a staff account', async () => {
    const witnessAccount = { id: CHAIR_ACCOUNT.id, role: 'committee_witness' };
    mockQuery.mockImplementation((sql) => {
      if (sql.includes('u.member_id')) {return { rows: [{ id: CHAIR_MEMBER_ID }] };}
      if (sql.includes('FROM marriage_support_requests')) {
        return { rows: [{ witness_1_id: CHAIR_MEMBER_ID, witness_2_id: null, witness_1_name: 'شاهد', witness_2_name: null }] };
      }
      return { rows: [] };
    });
    const res = recorder();
    await controller.signWitness({
      params: { id: REQUEST_ID }, user: witnessAccount, body: { signer_role: 'witness_1' }, headers: {},
    }, res);
    expect(res.statusCode).toBe(200);
    expect(mockRecordSignature).toHaveBeenCalledWith(expect.objectContaining({ signerMemberId: CHAIR_MEMBER_ID }));
  });

  test('sign-witness still refuses a witness slot assigned to someone else', async () => {
    mockQuery.mockImplementation((sql) => {
      if (sql.includes('u.member_id')) {return { rows: [{ id: CHAIR_MEMBER_ID }] };}
      if (sql.includes('FROM marriage_support_requests')) {
        return { rows: [{ witness_1_id: '66666666-6666-4666-8666-666666666666', witness_2_id: null }] };
      }
      return { rows: [] };
    });
    const res = recorder();
    await controller.signWitness({
      params: { id: REQUEST_ID }, user: { ...CHAIR_ACCOUNT, role: 'committee_witness' }, body: { signer_role: 'witness_1' }, headers: {},
    }, res);
    expect(res.statusCode).toBe(403);
    expect(mockRecordSignature).not.toHaveBeenCalled();
  });
});

describe('a chair can never handle his own request', () => {
  const BENEFICIARY_REQUEST = { id: REQUEST_ID, member_id: CHAIR_MEMBER_ID, status: 'approved_by_chairman' };

  /** The chair's account is linked to the member who filed the request. */
  function mockOwnRequest({ linkedMemberId = CHAIR_MEMBER_ID, beneficiaryId = CHAIR_MEMBER_ID } = {}) {
    mockQuery.mockImplementation((sql) => {
      if (sql.includes('u.member_id')) {return { rows: linkedMemberId ? [{ id: linkedMemberId }] : [] };}
      if (sql.includes('SELECT member_id FROM marriage_support_requests')) {
        return { rows: [{ member_id: beneficiaryId }] };
      }
      return { rows: [] };
    });
  }

  const steps = [
    ['startCommitteeReview', {}],
    ['linkInitiative', { initiative_id: '77777777-7777-4777-8777-777777777777' }],
    ['enterCommitteeData', { contributions_sum: 100 }],
    ['generatePdf', {}],
    ['chairmanApprove', {}],
  ];

  test.each(steps)('%s answers 403 SELF_APPROVAL_FORBIDDEN', async (name, body) => {
    mockOwnRequest();
    const res = recorder();
    await controller[name]({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body, headers: {} }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('SELF_APPROVAL_FORBIDDEN');
    expect(mockTransition).not.toHaveBeenCalled();
    // Nothing was written: only the beneficiary and member-link lookups ran.
    for (const [sql] of mockQuery.mock.calls) {expect(sql).not.toMatch(/^\s*UPDATE/i);}
  });

  test('disbursement of his own request is refused inside the transaction', async () => {
    mockFinancingEnabled.mockReturnValue(true);
    mockOwnRequest();
    const client = {
      query: jest.fn((sql) => (sql.includes('FOR UPDATE') ? { rows: [BENEFICIARY_REQUEST] } : { rows: [] })),
      release: jest.fn(),
    };
    mockGetClient.mockResolvedValue(client);
    const res = recorder();
    await controller.recordDisbursement({
      params: { id: REQUEST_ID },
      user: CHAIR_ACCOUNT,
      body: { amount: 1000, installment_count: 12, first_due_date: '2027-01-01' },
    }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('SELF_APPROVAL_FORBIDDEN');
    const statements = client.query.mock.calls.map(([sql]) => sql);
    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
    expect(statements.some((sql) => /INSERT/i.test(sql))).toBe(false);
  });

  test('the raw account id matching the beneficiary is also refused', async () => {
    mockOwnRequest({ linkedMemberId: null, beneficiaryId: CHAIR_ACCOUNT.id });
    const res = recorder();
    await controller.chairmanApprove({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body: {} }, res);
    expect(res.statusCode).toBe(403);
  });

  test('the chair still approves a request filed by another member', async () => {
    mockOwnRequest({ beneficiaryId: '88888888-8888-4888-8888-888888888888' });
    const res = recorder();
    await controller.chairmanApprove({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(mockTransition).toHaveBeenCalled();
  });

  test('super_admin is unaffected and never runs the beneficiary lookup', async () => {
    mockOwnRequest({ linkedMemberId: SUPER_ADMIN.id, beneficiaryId: SUPER_ADMIN.id });
    const res = recorder();
    await controller.chairmanApprove({ params: { id: REQUEST_ID }, user: SUPER_ADMIN, body: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(mockTransition).toHaveBeenCalledWith(expect.objectContaining({ actorRole: 'super_admin' }));
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('SELECT member_id FROM marriage_support_requests'))).toBe(false);
  });

  test('fails closed when the member link lookup errors', async () => {
    mockQuery.mockImplementation((sql) => {
      if (sql.includes('SELECT member_id FROM marriage_support_requests')) {return { rows: [{ member_id: CHAIR_MEMBER_ID }] };}
      throw new Error('db down');
    });
    const res = recorder();
    await controller.chairmanApprove({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body: {} }, res);
    expect(res.statusCode).toBe(500);
    expect(mockTransition).not.toHaveBeenCalled();
  });
});

describe('searchCandidates', () => {
  test('returns nothing for queries shorter than two characters without querying', async () => {
    const res = recorder();
    await controller.searchCandidates({ query: { q: ' a ' }, user: CHAIR_ACCOUNT }, res);
    expect(res.body).toEqual({ success: true, data: [] });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('uses parameterised SQL, active members only, limit 20, and a minimal shape', async () => {
    mockQuery.mockResolvedValue({
      rows: [{ id: 'm-1', full_name: 'عضو تجريبي', membership_number: 'T-001', phone: '000', current_balance: 5 }],
    });
    const res = recorder();
    await controller.searchCandidates({ query: { q: "تجر%'; DROP" }, user: CHAIR_ACCOUNT }, res);

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('m.is_active = true');
    expect(sql).toContain('m.deleted_at IS NULL');
    expect(sql).toContain('LIMIT $2');
    expect(sql).not.toContain('DROP');
    expect(params).toEqual(["%تجر\\%'; DROP%", 20]);
    expect(res.body).toEqual({
      success: true,
      data: [{ id: 'm-1', full_name: 'عضو تجريبي', membership_number: 'T-001' }],
    });
    expect(res.headers['Cache-Control']).toBe('private, no-store');
  });

  test('hides database errors', async () => {
    mockQuery.mockRejectedValue(new Error('boom'));
    const res = recorder();
    await controller.searchCandidates({ query: { q: 'abc' }, user: CHAIR_ACCOUNT }, res);
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('boom');
  });
});
