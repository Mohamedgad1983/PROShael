import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockCreateLegalInstance = jest.fn();
const mockGetTemplateRoles = jest.fn();
const mockRecordStatusChange = jest.fn();
const mockCreateMemberNotification = jest.fn();

const mockClient = { query: jest.fn(), release: jest.fn() };

jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: { legalDocuments: { enabled: true } },
}));
jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient,
}));
jest.unstable_mockModule('../../../src/services/legalDocumentService.js', () => ({
  LEGAL_SUBJECT_TYPE: {
    MARRIAGE_SUPPORT_DECLARATION: 'marriage_support_declaration',
    MARRIAGE_DEBT_ACKNOWLEDGMENT: 'marriage_support_debt_acknowledgment',
  },
  createInstanceFromApprovedTemplate: mockCreateLegalInstance,
  getApprovedTemplateParticipantRoles: mockGetTemplateRoles,
}));
jest.unstable_mockModule('../../../src/services/statusHistoryService.js', () => ({
  recordStatusChange: mockRecordStatusChange,
}));
jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  createMemberNotification: mockCreateMemberNotification,
}));
jest.unstable_mockModule('../../../src/services/sequenceGenerator.js', () => ({
  allocateSequence: jest.fn(),
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const {
  MARRIAGE_STATUS,
  generatePdfAndStamp,
  recordSignature,
} = await import('../../../src/services/marriageSupportService.js');

const IDS = {
  request: '11111111-1111-4111-8111-111111111111',
  beneficiary: '22222222-2222-4222-8222-222222222222',
  witness1: '33333333-3333-4333-8333-333333333333',
  witness2: '44444444-4444-4444-8444-444444444444',
  chair: '55555555-5555-4555-8555-555555555555',
  legal: '66666666-6666-4666-8666-666666666666',
};
const HASH = 'a'.repeat(64);

const requestFixture = (overrides = {}) => ({
  id: IDS.request,
  sequence_number: '2026-0001',
  member_id: IDS.beneficiary,
  applicant_name: 'مستفيد اختباري',
  national_id: 'TEST-ID',
  date_of_birth: '1990-01-01',
  spouse_name_ar: 'زوجة اختبارية',
  spouse_national_id: 'TEST-SPOUSE-ID',
  marriage_date: '2026-08-01',
  contributions_sum: '10000.00',
  previous_ananiyat_count_auto: 0,
  previous_ananiyat_count_override: null,
  additional_support_balance: '0.00',
  special_ananiya_value: '0.00',
  initial_total: '10000.00',
  after_discount: '7500.00',
  competitive_balance: '10000.00',
  final_amount: '10000.00',
  calculated_at: '2026-08-30T00:00:00.000Z',
  witness_1_id: IDS.witness1,
  witness_2_id: IDS.witness2,
  witness_1_name: 'الشاهد الأول',
  witness_2_name: 'الشاهد الثاني',
  committee_chair_id: IDS.chair,
  status: MARRIAGE_STATUS.DATA_ENTERED,
  legal_document_instance_id: null,
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetClient.mockResolvedValue(mockClient);
  mockRecordStatusChange.mockResolvedValue(undefined);
  mockCreateMemberNotification.mockResolvedValue({ success: true, inAppStored: true });
  mockCreateLegalInstance.mockResolvedValue({
    created: true,
    instance: { id: IDS.legal, document_hash: HASH },
  });
  mockGetTemplateRoles.mockResolvedValue([
    'beneficiary',
    'witness_1',
    'witness_2',
    'committee_chair',
  ]);
});

describe('marriage immutable legal-document workflow', () => {
  test('issues the approved-template participant pack and links it before opening acceptance', async () => {
    const request = requestFixture();
    const updated = {
      ...request,
      status: MARRIAGE_STATUS.AWAITING_SIGNATURES,
      legal_document_instance_id: IDS.legal,
      pdf_data_hash: HASH,
    };
    mockQuery.mockResolvedValueOnce({ rows: [request] });
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') { return { rows: [] }; }
      if (sql.includes('SELECT DISTINCT m.id')) { return { rows: [{id:IDS.chair}] }; }
      if (sql.includes('SELECT * FROM marriage_support_requests')) { return { rows: [request] }; }
      if (sql.includes('UPDATE marriage_support_requests')) { return { rows: [updated] }; }
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    const result = await generatePdfAndStamp({
      requestId: IDS.request,
      changedById: IDS.chair,
      actorRole: 'marriage_committee_chair',
    });

    expect(mockCreateLegalInstance).toHaveBeenCalledWith(expect.objectContaining({
      templateKey: 'marriage_support_document_pack',
      subjectType: 'marriage_support_declaration',
      subjectId: IDS.request,
      amount: 10000,
      participants: [
        { memberId: IDS.beneficiary, role: 'beneficiary', signingOrder: 1 },
        { memberId: IDS.witness1, role: 'witness_1', signingOrder: 2 },
        { memberId: IDS.witness2, role: 'witness_2', signingOrder: 3 },
        { memberId: IDS.chair, role: 'committee_chair', signingOrder: 4 },
      ],
    }));
    const updateCall = mockClient.query.mock.calls.find(([sql]) => sql.includes('UPDATE marriage_support_requests'));
    expect(updateCall[1]).toEqual(expect.arrayContaining([
      MARRIAGE_STATUS.AWAITING_SIGNATURES,
      HASH,
      `/api/legal-documents/${IDS.legal}/pdf`,
      IDS.legal,
    ]));
    expect(result).toEqual(expect.objectContaining({
      legal_document_instance_id: IDS.legal,
      legal_document_created: true,
    }));
  });

  test('uses the approved template role order without inventing example witnesses', async () => {
    const request = requestFixture({
      witness_1_id: null,
      witness_2_id: null,
      witness_1_name: null,
      witness_2_name: null,
    });
    const updated = {
      ...request,
      status: MARRIAGE_STATUS.AWAITING_SIGNATURES,
      legal_document_instance_id: IDS.legal,
      pdf_data_hash: HASH,
    };
    mockGetTemplateRoles.mockResolvedValueOnce(['beneficiary', 'approver']);
    mockQuery.mockResolvedValueOnce({ rows: [request] });
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') { return { rows: [] }; }
      if (sql.includes('SELECT DISTINCT m.id')) { return { rows: [{id:IDS.chair}] }; }
      if (sql.includes('SELECT * FROM marriage_support_requests')) { return { rows: [request] }; }
      if (sql.includes('UPDATE marriage_support_requests')) { return { rows: [updated] }; }
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await generatePdfAndStamp({
      requestId: IDS.request,
      changedById: IDS.chair,
      actorRole: 'marriage_committee_chair',
    });

    expect(mockCreateLegalInstance).toHaveBeenCalledWith(expect.objectContaining({
      subjectType: 'marriage_support_declaration',
      participants: [
        { memberId: IDS.beneficiary, role: 'beneficiary', signingOrder: 1 },
        { memberId: IDS.chair, role: 'approver', signingOrder: 2 },
      ],
    }));
    const payload = mockCreateLegalInstance.mock.calls[0][0].payloadSnapshot;
    expect(payload).toHaveProperty('declaration.workflow_type', 'marriage_support');
    expect(payload).not.toHaveProperty('debt_acknowledgment');
  });

  test('blocks every legacy signature path once a legal document is linked', async () => {
    const linked = requestFixture({
      status: MARRIAGE_STATUS.AWAITING_SIGNATURES,
      legal_document_instance_id: IDS.legal,
      pdf_data_hash: HASH,
    });
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') { return { rows: [] }; }
      if (sql.includes('SELECT DISTINCT m.id')) { return { rows: [{id:IDS.chair}] }; }
      if (sql.includes('SELECT * FROM marriage_support_requests')) { return { rows: [linked] }; }
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(recordSignature({
      requestId: IDS.request,
      signerMemberId: IDS.beneficiary,
    })).rejects.toMatchObject({ code: 'LEGAL_DOCUMENT_ACCEPTANCE_REQUIRED' });
    expect(mockClient.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO marriage_support_signatures')))
      .toBe(false);
  });
});

test('recovers an unsigned legacy request awaiting signatures through the approved template', async () => {
  const request = requestFixture({status:MARRIAGE_STATUS.AWAITING_SIGNATURES});
  mockQuery.mockReset();
  mockQuery.mockResolvedValueOnce({rows:[request]}).mockResolvedValueOnce({rows:[]});
  mockClient.query.mockImplementation(sql => {
    if (sql.includes('SELECT DISTINCT m.id')) { return { rows: [{id:IDS.chair}] }; }
      if (sql.includes('SELECT * FROM marriage_support_requests')) return {rows:[request]};
    if (sql.includes('UPDATE marriage_support_requests')) return {rows:[{...request,legal_document_instance_id:IDS.legal}]};
    return {rows:[]};
  });
  const result = await generatePdfAndStamp({requestId:IDS.request,changedById:IDS.chair,actorRole:'marriage_committee_chair'});
  expect(result.legal_document_instance_id).toBe(IDS.legal);
  expect(mockCreateLegalInstance).toHaveBeenCalledWith(expect.objectContaining({transactionClient:mockClient}));
  expect(mockRecordStatusChange).toHaveBeenCalledWith(expect.objectContaining({fromStatus:'awaiting_signatures',toStatus:'awaiting_signatures'}));
});
test('does not replace any legacy signatures when repairing a missing document', async () => {
  mockQuery.mockReset();
  mockClient.query.mockImplementation(sql => {
    if(sql.includes('SELECT * FROM marriage_support_requests')) return {rows:[requestFixture({status:MARRIAGE_STATUS.AWAITING_SIGNATURES})]};
    if(sql.includes('SELECT id FROM marriage_support_signatures')) return {rows:[{id:'signed'}]};
    return {rows:[]};
  });
  await expect(generatePdfAndStamp({requestId:IDS.request,changedById:IDS.chair,actorRole:'marriage_committee_chair'})).rejects.toMatchObject({code:'LEGACY_SIGNATURES_REQUIRE_REVIEW'});
  expect(mockCreateLegalInstance).not.toHaveBeenCalled();
});

test('normalizes a linked admin to the member who can accept the document', async () => {
  const adminId = '77777777-7777-4777-8777-777777777777';
  const request = requestFixture({committee_chair_id:adminId});
  mockClient.query.mockImplementation(sql => {
    if (sql.includes('SELECT * FROM marriage_support_requests')) return {rows:[request]};
    if (sql.includes('SELECT DISTINCT m.id')) return {rows:[{id:IDS.chair}]};
    if (sql.includes('UPDATE marriage_support_requests')) return {rows:[{...request,committee_chair_id:IDS.chair}]};
    return {rows:[]};
  });
  await generatePdfAndStamp({requestId:IDS.request,changedById:adminId,actorRole:'super_admin'});
  expect(mockCreateLegalInstance.mock.calls[0][0].participants.at(-1).memberId).toBe(IDS.chair);
  const update = mockClient.query.mock.calls.find(([sql]) => sql.includes('UPDATE marriage_support_requests'));
  expect(update[1][4]).toBe(IDS.chair);
});

test('leaves the request untouched when the committee account has no explicit member link', async () => {
  mockClient.query.mockImplementation(sql => {
    if (sql.includes('SELECT * FROM marriage_support_requests')) return {rows:[requestFixture()]};
    return {rows:[]};
  });
  await expect(generatePdfAndStamp({requestId:IDS.request,changedById:IDS.chair})).rejects.toMatchObject({code:'MARRIAGE_CHAIR_MEMBER_REQUIRED'});
  expect(mockCreateLegalInstance).not.toHaveBeenCalled();
  expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
  expect(mockClient.query.mock.calls.some(([sql]) => sql.includes('UPDATE marriage_support_requests'))).toBe(false);
});

test.each([IDS.beneficiary,IDS.witness1,IDS.witness2])('rejects a committee signer already assigned another role', async chair => {
  mockClient.query.mockImplementation(sql => {
    if (sql.includes('SELECT * FROM marriage_support_requests')) return {rows:[requestFixture({committee_chair_id:chair})]};
    if (sql.includes('SELECT DISTINCT m.id')) return {rows:[{id:chair}]};
    return {rows:[]};
  });
  await expect(generatePdfAndStamp({requestId:IDS.request,changedById:IDS.chair})).rejects.toMatchObject({code:'MARRIAGE_CHAIR_CONFLICT'});
  expect(mockCreateLegalInstance).not.toHaveBeenCalled();
  expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
});
