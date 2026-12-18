/**
 * The secure enter-data / generate-pdf handlers (the ones the admin routes
 * mount) refuse a marriage committee chair acting on a request filed by his
 * own linked member; super_admin is unaffected.
 */
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const CHAIR_ACCOUNT = { id: '22222222-2222-4222-8222-222222222222', role: 'marriage_committee_chair' };
const CHAIR_MEMBER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_MEMBER_ID = '99999999-9999-4999-8999-999999999999';
const SUPER_ADMIN = { id: '44444444-4444-4444-8444-444444444444', role: 'super_admin' };

const mockQuery = jest.fn();
const mockTransition = jest.fn();
const mockCalculate = jest.fn();
const mockGeneratePdf = jest.fn();
const mockUpdateWitnesses = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query: mockQuery, getClient: jest.fn() }));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.unstable_mockModule('../../../src/config/documentStorage.js', () => ({
  getSignedUrl: jest.fn(),
  readFile: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/marriageSupportPdf.js', () => ({
  streamMarriageSupportPdf: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/statusHistoryService.js', () => ({
  getStatusHistory: jest.fn().mockResolvedValue([]),
}));
jest.unstable_mockModule('../../../src/services/marriageSupportService.js', () => ({
  MARRIAGE_STATUS: { DATA_ENTERED: 'data_entered' },
  SIGNER_ROLE: {},
  calculateAndSnapshot: mockCalculate,
  deriveParticipantRole: jest.fn(),
  generatePdfAndStamp: mockGeneratePdf,
  getParticipantRequest: jest.fn(),
  listParticipantRequests: jest.fn(),
  notifyNextSigner: jest.fn(),
  recordSignature: jest.fn(),
  transitionStatus: mockTransition,
  updateWitnessAssignments: mockUpdateWitnesses,
  validateWitnessAssignments: jest.fn(),
}));

const controller = await import('../../../src/controllers/marriageSupportParticipantController.js');

function recorder() {
  const res = { statusCode: 200, body: null };
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  return res;
}

function mockBeneficiary(beneficiaryId) {
  mockQuery.mockImplementation((sql) => {
    if (sql.includes('u.member_id')) {return { rows: [{ id: CHAIR_MEMBER_ID }] };}
    if (sql.includes('SELECT member_id FROM marriage_support_requests')) {return { rows: [{ member_id: beneficiaryId }] };}
    return { rows: [] };
  });
}

const ENTER_BODY = { contributions_sum: 100, witness_1_id: OTHER_MEMBER_ID, witness_2_id: OTHER_MEMBER_ID };

beforeEach(() => {
  jest.clearAllMocks();
  mockCalculate.mockResolvedValue({ id: REQUEST_ID });
  mockTransition.mockResolvedValue({ id: REQUEST_ID, status: 'data_entered' });
  mockGeneratePdf.mockResolvedValue({ id: REQUEST_ID });
});

describe('own request', () => {
  test('enter-data is refused before witnesses or figures are written', async () => {
    mockBeneficiary(CHAIR_MEMBER_ID);
    const res = recorder();
    await controller.enterCommitteeDataSecure({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body: ENTER_BODY }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('SELF_APPROVAL_FORBIDDEN');
    expect(mockUpdateWitnesses).not.toHaveBeenCalled();
    expect(mockCalculate).not.toHaveBeenCalled();
    expect(mockTransition).not.toHaveBeenCalled();
  });

  test('generate-pdf is refused', async () => {
    mockBeneficiary(CHAIR_MEMBER_ID);
    const res = recorder();
    await controller.generatePdfSecure({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body: {} }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('SELF_APPROVAL_FORBIDDEN');
    expect(mockGeneratePdf).not.toHaveBeenCalled();
  });
});

describe('other requests', () => {
  test('the chair enters data for another member', async () => {
    mockBeneficiary(OTHER_MEMBER_ID);
    const res = recorder();
    await controller.enterCommitteeDataSecure({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body: ENTER_BODY }, res);
    expect(res.statusCode).toBe(200);
    expect(mockTransition).toHaveBeenCalled();
  });

  test('the chair generates the document for another member', async () => {
    mockBeneficiary(OTHER_MEMBER_ID);
    const res = recorder();
    await controller.generatePdfSecure({ params: { id: REQUEST_ID }, user: CHAIR_ACCOUNT, body: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(mockGeneratePdf).toHaveBeenCalled();
  });

  test('super_admin is unaffected', async () => {
    mockBeneficiary(SUPER_ADMIN.id);
    const res = recorder();
    await controller.generatePdfSecure({ params: { id: REQUEST_ID }, user: SUPER_ADMIN, body: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(mockGeneratePdf).toHaveBeenCalled();
  });
});
