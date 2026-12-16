/**
 * Institution (Brouj) decision endpoints and marriage-support committee input
 * validation: explicit approve/reject with an auditable reason, and the same
 * minimum-reason rule on marriage-support rejection.
 */
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const LOAN_ID = '11111111-1111-4111-8111-111111111111';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
const BROUJ_USER = { id: '44444444-4444-4444-8444-444444444444', role: 'brouj_partner' };
const SUPER_ADMIN = { id: '55555555-5555-4555-8555-555555555555', role: 'super_admin' };
const FUND_ADMIN = { id: '66666666-6666-4666-8666-666666666666', role: 'financial_manager' };
const COMMITTEE_CHAIR = { id: '77777777-7777-4777-8777-777777777777', role: 'marriage_committee_chair' };

const REASON_MESSAGE = 'يجب كتابة سبب واضح للرفض لا يقل عن 5 أحرف';

const mockQuery = jest.fn();
const mockLoanTransition = jest.fn();
const mockMarriageTransition = jest.fn();
const mockCalculateAndSnapshot = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: jest.fn(),
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.unstable_mockModule('../../../src/config/documentStorage.js', () => ({
  getSignedUrl: jest.fn(),
  uploadToSupabase: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/loanService.js', () => ({
  LOAN_STATUS: {
    SUBMITTED: 'submitted',
    UNDER_FUND_REVIEW: 'under_fund_review',
    APPROVED_BY_FUND: 'approved_by_fund',
    FORWARDED_TO_BROUJ: 'forwarded_to_brouj',
    BROUJ_PROCESSING: 'brouj_processing',
    NAJIZ_UPLOADED: 'najiz_uploaded',
    FEE_COLLECTED: 'fee_collected',
    READY_FOR_DISBURSEMENT: 'ready_for_disbursement',
    COMPLETED: 'completed',
    REJECTED: 'rejected',
    CANCELLED: 'cancelled',
  },
  transitionStatus: mockLoanTransition,
  dispatchStatusNotification: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/marriageSupportService.js', () => ({
  MARRIAGE_STATUS: {
    SUBMITTED: 'submitted',
    UNDER_COMMITTEE_REVIEW: 'under_committee_review',
    DATA_ENTERED: 'data_entered',
    REJECTED: 'rejected',
  },
  SIGNER_ROLE: {},
  transitionStatus: mockMarriageTransition,
  calculateAndSnapshot: mockCalculateAndSnapshot,
  generatePdfAndStamp: jest.fn(),
  recordSignature: jest.fn(),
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
  FINANCING_PROGRAM: { FAMILY: 'family_financing', MARRIAGE: 'marriage_support' },
  createRepaymentPlanInTransaction: jest.fn(),
  defaultFirstDueDate: jest.fn(),
  getRepaymentPlanByRequest: jest.fn(),
  isFinancingRepaymentEnabled: jest.fn(),
  resolveFinancingTier: jest.fn(),
  resolveLoanDisbursementTerms: jest.fn(),
  validateInstallmentCount: jest.fn(),
}));
jest.unstable_mockModule('../../../src/utils/hijriDateUtils.js', () => ({
  HijriDateManager: { convertToHijri: jest.fn() },
}));

const { broujApprove, broujReject, rejectLoan, listLoans, getLoan, BROUJ_REJECTED_SCOPE } =
  await import('../../../src/controllers/adminLoansController.js');
const { reject: rejectMarriage, enterCommitteeData } =
  await import('../../../src/controllers/adminMarriageSupportController.js');

const responseRecorder = () => {
  const res = {
    statusCode: 200,
    body: null,
    status: jest.fn((statusCode) => { res.statusCode = statusCode; return res; }),
    json: jest.fn((body) => { res.body = body; return res; }),
  };
  return res;
};

const illegal = () => Object.assign(new Error('Illegal transition'), { code: 'ILLEGAL_TRANSITION' });

describe('Brouj institution decision', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoanTransition.mockImplementation(({ toStatus }) => Promise.resolve({ id: LOAN_ID, status: toStatus }));
  });

  test('approve moves a forwarded request into brouj_processing', async () => {
    const res = responseRecorder();
    await broujApprove({ user: BROUJ_USER, params: { id: LOAN_ID }, body: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(mockLoanTransition).toHaveBeenCalledWith(expect.objectContaining({
      loanId: LOAN_ID,
      toStatus: 'brouj_processing',
      changedById: BROUJ_USER.id,
      allowedFrom: ['forwarded_to_brouj'],
      extraUpdates: { processed_by_brouj_id: BROUJ_USER.id },
    }));
    expect(res.body).toEqual({ success: true, data: { id: LOAN_ID, status: 'brouj_processing' } });
  });

  test('super_admin may act for the institution', async () => {
    const res = responseRecorder();
    await broujApprove({ user: SUPER_ADMIN, params: { id: LOAN_ID }, body: { note: 'موافقة' } }, res);
    expect(res.statusCode).toBe(200);
    expect(mockLoanTransition.mock.calls[0][0].note).toBe('موافقة');
  });

  test('fund staff cannot record the institution decision', async () => {
    const approveRes = responseRecorder();
    await broujApprove({ user: FUND_ADMIN, params: { id: LOAN_ID }, body: {} }, approveRes);
    const rejectRes = responseRecorder();
    await broujReject({ user: FUND_ADMIN, params: { id: LOAN_ID }, body: { reason: 'سبب كافٍ للرفض' } }, rejectRes);

    expect(approveRes.statusCode).toBe(403);
    expect(rejectRes.statusCode).toBe(403);
    expect(mockLoanTransition).not.toHaveBeenCalled();
  });

  test('approve from a non-forwarded state is a 409', async () => {
    mockLoanTransition.mockRejectedValueOnce(illegal());
    const res = responseRecorder();
    await broujApprove({ user: BROUJ_USER, params: { id: LOAN_ID }, body: {} }, res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ILLEGAL_TRANSITION');
  });

  test.each([undefined, '', '   ', 'لا'])('reject requires a reason of at least 5 characters (%p)', async (reason) => {
    const res = responseRecorder();
    await broujReject({ user: BROUJ_USER, params: { id: LOAN_ID }, body: { reason } }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ success: false, code: 'REASON_REQUIRED', message: REASON_MESSAGE });
    expect(mockLoanTransition).not.toHaveBeenCalled();
  });

  test('reject records an auditable institution rejection', async () => {
    const res = responseRecorder();
    await broujReject({
      user: BROUJ_USER,
      params: { id: LOAN_ID },
      body: { reason: '  المستندات غير مكتملة  ' },
    }, res);

    expect(res.statusCode).toBe(200);
    const call = mockLoanTransition.mock.calls[0][0];
    expect(call).toEqual(expect.objectContaining({
      loanId: LOAN_ID,
      toStatus: 'rejected',
      changedById: BROUJ_USER.id,
      note: 'رفض المؤسسة: المستندات غير مكتملة',
      allowedFrom: ['forwarded_to_brouj', 'brouj_processing'],
    }));
    expect(call.extraUpdates).toEqual(expect.objectContaining({
      rejection_reason: 'المستندات غير مكتملة',
      rejected_by_id: BROUJ_USER.id,
      processed_by_brouj_id: BROUJ_USER.id,
    }));
    expect(call.extraUpdates.rejected_at).toBeInstanceOf(Date);
  });

  test('fund rejection keeps the same reason rule', async () => {
    const res = responseRecorder();
    await rejectLoan({ user: FUND_ADMIN, params: { id: LOAN_ID }, body: { reason: 'لا' } }, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.message).toBe(REASON_MESSAGE);
  });
});

describe('marriage-support committee validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMarriageTransition.mockImplementation(({ toStatus }) => Promise.resolve({ id: REQUEST_ID, status: toStatus }));
    mockCalculateAndSnapshot.mockResolvedValue({ final_amount: 10000 });
    // Self-dealing guard lookup: the request belongs to another member.
    mockQuery.mockResolvedValue({ rows: [] });
  });

  test.each([undefined, '', '    ', 'رفض'])('reject requires a reason of at least 5 characters (%p)', async (reason) => {
    const res = responseRecorder();
    await rejectMarriage({ user: COMMITTEE_CHAIR, params: { id: REQUEST_ID }, body: { reason } }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ success: false, code: 'REASON_REQUIRED', message: REASON_MESSAGE });
    expect(mockMarriageTransition).not.toHaveBeenCalled();
  });

  test('reject with a valid reason stores the trimmed reason', async () => {
    const res = responseRecorder();
    await rejectMarriage({
      user: COMMITTEE_CHAIR,
      params: { id: REQUEST_ID },
      body: { reason: '  عقد الزواج غير واضح  ' },
    }, res);

    expect(res.statusCode).toBe(200);
    const call = mockMarriageTransition.mock.calls[0][0];
    expect(call.toStatus).toBe('rejected');
    expect(call.note).toBe('رفض: عقد الزواج غير واضح');
    expect(call.extraUpdates.rejection_reason).toBe('عقد الزواج غير واضح');
  });

  test('enter-data defaults contributions_sum to 0 when omitted', async () => {
    const res = responseRecorder();
    await enterCommitteeData({ user: COMMITTEE_CHAIR, params: { id: REQUEST_ID }, body: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(mockCalculateAndSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      requestId: REQUEST_ID,
      contributionsSum: 0,
    }));
  });

  test('enter-data accepts a numeric string contributions_sum', async () => {
    const res = responseRecorder();
    await enterCommitteeData({
      user: COMMITTEE_CHAIR,
      params: { id: REQUEST_ID },
      body: { contributions_sum: '2500.50' },
    }, res);

    expect(res.statusCode).toBe(200);
    expect(mockCalculateAndSnapshot.mock.calls[0][0].contributionsSum).toBe(2500.5);
  });

  test.each([-1, 'abc'])('enter-data rejects an invalid contributions_sum (%p)', async (value) => {
    const res = responseRecorder();
    await enterCommitteeData({
      user: COMMITTEE_CHAIR,
      params: { id: REQUEST_ID },
      body: { contributions_sum: value },
    }, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('INVALID_CONTRIBUTIONS_SUM');
    expect(mockCalculateAndSnapshot).not.toHaveBeenCalled();
  });
});

describe('Brouj visibility of rejected loans', () => {
  beforeEach(() => mockQuery.mockReset());

  test('the list hides loans the fund rejected before forwarding them', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await listLoans({ user: BROUJ_USER, query: {} }, responseRecorder());
    expect(mockQuery.mock.calls[0][0]).toContain(BROUJ_REJECTED_SCOPE);
    expect(BROUJ_REJECTED_SCOPE).toContain('forwarded_to_brouj_at IS NOT NULL');
  });

  test('a single loan is scoped the same way', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = responseRecorder();
    await getLoan({ user: BROUJ_USER, params: { id: LOAN_ID } }, res);
    expect(mockQuery.mock.calls[0][0]).toContain(BROUJ_REJECTED_SCOPE);
    expect(res.statusCode).toBe(404);
  });

  test('fund admins are not limited by the institution scope', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await listLoans({ user: FUND_ADMIN, query: {} }, responseRecorder());
    expect(mockQuery.mock.calls[0][0]).not.toContain(BROUJ_REJECTED_SCOPE);
  });
});
