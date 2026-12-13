import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockCheckEligibility = jest.fn();
const mockPrepare = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query: jest.fn() }));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.unstable_mockModule('../../../src/config/documentStorage.js', () => ({
  getSignedUrl: jest.fn(),
  uploadToSupabase: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/loanService.js', () => ({
  LOAN_STATUS: { SUBMITTED: 'submitted', UNDER_FUND_REVIEW: 'under_fund_review', CANCELLED: 'cancelled' },
  checkLoanEligibility: mockCheckEligibility,
  validateRequestPayload: jest.fn(),
  prepareLoanLegalDeclaration: mockPrepare,
  createLoanRequest: jest.fn(),
  transitionStatus: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/statusHistoryService.js', () => ({
  getStatusHistory: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/financingRepaymentService.js', () => ({
  FINANCING_PROGRAM: { FAMILY: 'family_financing' },
  getRepaymentPlanByRequest: jest.fn(),
}));

const { prepareLegalDocument } = await import('../../../src/controllers/loansController.js');

const responseRecorder = () => {
  const res = {
    statusCode: 200,
    body: null,
    status: jest.fn((statusCode) => {
      res.statusCode = statusCode;
      return res;
    }),
    json: jest.fn((body) => {
      res.body = body;
      return res;
    }),
  };
  return res;
};

describe('prepare financing legal document', () => {
  beforeEach(() => jest.clearAllMocks());

  test('checks eligibility and returns the immutable server document', async () => {
    mockCheckEligibility.mockResolvedValue({ ok: true });
    mockPrepare.mockResolvedValue({
      created: true,
      planned_request_id: 'planned-request-id',
      legal_document: { id: 'legal-document-id', status: 'awaiting_acceptance' },
    });
    const req = { user: { id: 'member-id' }, body: { requested_item_amount: 3000 } };
    const res = responseRecorder();

    await prepareLegalDocument(req, res);

    expect(res.statusCode).toBe(201);
    expect(mockPrepare).toHaveBeenCalledWith({ memberId: 'member-id', payload: req.body });
    expect(res.body).toEqual(expect.objectContaining({
      success: true,
      data: expect.objectContaining({ planned_request_id: 'planned-request-id' }),
    }));
  });

  test('fails closed when no approved legal template is available', async () => {
    mockCheckEligibility.mockResolvedValue({ ok: true });
    mockPrepare.mockRejectedValue(Object.assign(new Error('Approved legal template required'), {
      code: 'LEGAL_DOCUMENT_TEMPLATE_NOT_APPROVED',
      statusCode: 503,
    }));
    const res = responseRecorder();

    await prepareLegalDocument({ user: { id: 'member-id' }, body: {} }, res);

    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({
      success: false,
      code: 'LEGAL_DOCUMENT_TEMPLATE_NOT_APPROVED',
      error: 'تعذر تجهيز إقرار التمويل حالياً، يرجى المحاولة مرة أخرى',
    });
  });

  test('does not issue a document to an ineligible member', async () => {
    mockCheckEligibility.mockResolvedValue({ ok: false, code: 'NOT_ELIGIBLE', message: 'غير مؤهل' });
    const res = responseRecorder();

    await prepareLegalDocument({ user: { id: 'member-id' }, body: {} }, res);

    expect(res.statusCode).toBe(403);
    expect(mockPrepare).not.toHaveBeenCalled();
  });
});
