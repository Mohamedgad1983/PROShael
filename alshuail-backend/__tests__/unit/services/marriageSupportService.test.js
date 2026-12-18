import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockRecordStatusChange = jest.fn();
const mockCreateMemberNotification = jest.fn();
const mockAllocateSequence = jest.fn();
const mockGenerateMarriageSupportPdfBuffer = jest.fn();

/** A structurally valid PDF byte string that clears every assertValid* check. */
function validPdfBuffer() {
  return Buffer.from(`%PDF-1.7\n${'0'.repeat(4096)}\nstartxref\n9\n%%EOF`, 'latin1');
}

const mockClient = {
  query: jest.fn(),
  release: jest.fn(),
};

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient,
}));

jest.unstable_mockModule('../../../src/services/statusHistoryService.js', () => ({
  recordStatusChange: mockRecordStatusChange,
}));

jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  createMemberNotification: mockCreateMemberNotification,
}));

jest.unstable_mockModule('../../../src/services/sequenceGenerator.js', () => ({
  allocateSequence: mockAllocateSequence,
}));

jest.unstable_mockModule('../../../src/services/marriageSupportPdf.js', () => ({
  generateMarriageSupportPdfBuffer: mockGenerateMarriageSupportPdfBuffer,
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  },
}));

const {
  MARRIAGE_STATUS,
  SIGNER_ROLE,
  calculateAndSnapshot,
  createRequest,
  decorateRequestForParticipant,
  dispatchActionOwnerNotifications,
  generatePdfAndStamp,
  generateRequestHash,
  notifyNextSigner,
  recordSignature,
  validateWitnessAssignments,
} = await import('../../../src/services/marriageSupportService.js');

const IDS = {
  request: '11111111-1111-4111-8111-111111111111',
  beneficiary: '22222222-2222-4222-8222-222222222222',
  witness1: '33333333-3333-4333-8333-333333333333',
  witness2: '44444444-4444-4444-8444-444444444444',
  chair: '55555555-5555-4555-8555-555555555555',
};

function requestFixture(overrides = {}) {
  const request = {
    id: IDS.request,
    sequence_number: '2026-0001',
    member_id: IDS.beneficiary,
    applicant_name: 'المستفيد',
    national_id: '1234567890',
    spouse_name_ar: 'الزوجة',
    spouse_national_id: '0987654321',
    marriage_date: '2026-08-01',
    contributions_sum: '10000.00',
    previous_ananiyat_count_auto: 0,
    additional_support_balance: '0.00',
    special_ananiya_value: '0.00',
    final_amount: '10000.00',
    witness_1_id: IDS.witness1,
    witness_2_id: IDS.witness2,
    witness_1_name: 'الشاهد الأول',
    witness_2_name: 'الشاهد الثاني',
    committee_chair_id: IDS.chair,
    status: MARRIAGE_STATUS.AWAITING_SIGNATURES,
    ...overrides,
  };
  if (request.pdf_data_hash === undefined) {
    request.pdf_data_hash = generateRequestHash(request);
  }
  return request;
}

function emptyResult() {
  return { rows: [] };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetClient.mockResolvedValue(mockClient);
  mockRecordStatusChange.mockResolvedValue(undefined);
  mockCreateMemberNotification.mockResolvedValue({
    success: true,
    deliveredVia: 'push',
    inAppStored: true,
  });
  mockClient.query.mockResolvedValue(emptyResult());
  mockQuery.mockResolvedValue(emptyResult());
  mockGenerateMarriageSupportPdfBuffer.mockResolvedValue(validPdfBuffer());
});

describe('marriage support participant metadata', () => {
  test('marks an assigned witness as the current signer', () => {
    const request = requestFixture();
    const decorated = decorateRequestForParticipant(
      request,
      IDS.witness1,
      [{ signer_role: SIGNER_ROLE.BENEFICIARY }]
    );

    expect(decorated).toEqual(expect.objectContaining({
      participant_role: SIGNER_ROLE.WITNESS_1,
      next_signer_role: SIGNER_ROLE.WITNESS_1,
      can_current_user_sign: true,
    }));
    expect(decorated.signature_summary).toEqual(expect.objectContaining({
      signed_count: 1,
      total_count: 4,
      next_signer_name: 'الشاهد الأول',
    }));
  });

  test('never grants an unrelated authenticated member signing permission', () => {
    const decorated = decorateRequestForParticipant(
      requestFixture(),
      '66666666-6666-4666-8666-666666666666',
      []
    );
    expect(decorated.participant_role).toBeNull();
    expect(decorated.can_current_user_sign).toBe(false);
  });
});

describe('recordSignature authorization, order, and idempotency', () => {
  test('derives witness_1 from the authenticated member and notifies witness_2', async () => {
    const request = requestFixture();
    mockClient.query.mockImplementation((sql, params) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests') && sql.includes('FOR UPDATE')) {
        return { rows: [request] };
      }
      if (sql.includes('FROM marriage_support_signatures')) {
        return { rows: [{ signer_role: SIGNER_ROLE.BENEFICIARY, signer_member_id: IDS.beneficiary }] };
      }
      if (sql.includes('INSERT INTO marriage_support_signatures')) {
        expect(params[1]).toBe(SIGNER_ROLE.WITNESS_1);
        expect(params[2]).toBe(IDS.witness1);
        return emptyResult();
      }
      throw new Error(`Unexpected client SQL: ${sql}`);
    });
    mockQuery.mockImplementation((sql) => {
      if (sql.includes('FROM marriage_support_requests')) {return { rows: [request] };}
      if (sql.includes('FROM marriage_support_signatures')) {
        return {
          rows: [
            { signer_role: SIGNER_ROLE.BENEFICIARY },
            { signer_role: SIGNER_ROLE.WITNESS_1 },
          ],
        };
      }
      if (sql.includes('FROM notifications')) {return emptyResult();}
      throw new Error(`Unexpected global SQL: ${sql}`);
    });

    const result = await recordSignature({
      requestId: IDS.request,
      signerMemberId: IDS.witness1,
      signerRole: null,
      signerName: 'اسم لا يؤخذ من العميل',
    });

    expect(result.signer_role).toBe(SIGNER_ROLE.WITNESS_1);
    expect(result.next_signer_role).toBe(SIGNER_ROLE.WITNESS_2);
    expect(mockCreateMemberNotification).toHaveBeenCalledWith(
      IDS.witness2,
      expect.objectContaining({
        type: 'marriage_support_signature_reminder',
        data: expect.objectContaining({ signer_role: SIGNER_ROLE.WITNESS_2 }),
      })
    );
  });

  test('rejects an out-of-order assigned witness without inserting a signature', async () => {
    const request = requestFixture();
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests')) {return { rows: [request] };}
      if (sql.includes('FROM marriage_support_signatures')) {
        return { rows: [{ signer_role: SIGNER_ROLE.BENEFICIARY, signer_member_id: IDS.beneficiary }] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(recordSignature({
      requestId: IDS.request,
      signerMemberId: IDS.witness2,
    })).rejects.toMatchObject({ code: 'OUT_OF_ORDER' });
    expect(mockClient.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO marriage_support_signatures'))).toBe(false);
    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
  });

  test('rejects an explicit proxy role even when the user is another participant', async () => {
    const request = requestFixture();
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests')) {return { rows: [request] };}
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(recordSignature({
      requestId: IDS.request,
      signerRole: SIGNER_ROLE.BENEFICIARY,
      signerMemberId: IDS.witness1,
    })).rejects.toMatchObject({ code: 'SIGNER_MISMATCH' });
    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
  });

  test('treats a stale duplicate from the same witness as idempotent', async () => {
    const request = requestFixture();
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests')) {return { rows: [request] };}
      if (sql.includes('FROM marriage_support_signatures')) {
        return {
          rows: [
            { signer_role: SIGNER_ROLE.BENEFICIARY, signer_member_id: IDS.beneficiary },
            { signer_role: SIGNER_ROLE.WITNESS_1, signer_member_id: IDS.witness1 },
          ],
        };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    const result = await recordSignature({
      requestId: IDS.request,
      signerMemberId: IDS.witness1,
    });

    expect(result).toEqual(expect.objectContaining({
      ok: true,
      alreadySigned: true,
      signer_role: SIGNER_ROLE.WITNESS_1,
    }));
    expect(mockClient.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO marriage_support_signatures'))).toBe(false);
    expect(mockCreateMemberNotification).not.toHaveBeenCalled();
  });
});

describe('recordSignature for a staff account linked to its member row', () => {
  const STAFF_ACCOUNT_ID = '88888888-8888-4888-8888-888888888888';

  function threeSignatures() {
    return [
      { signer_role: SIGNER_ROLE.BENEFICIARY, signer_member_id: IDS.beneficiary },
      { signer_role: SIGNER_ROLE.WITNESS_1, signer_member_id: IDS.witness1 },
      { signer_role: SIGNER_ROLE.WITNESS_2, signer_member_id: IDS.witness2 },
    ];
  }

  test('signs the committee slot with the linked member id, not the account id', async () => {
    const request = requestFixture();
    let insertedSignerId = null;
    mockClient.query.mockImplementation((sql, params) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests') && sql.includes('FOR UPDATE')) {return { rows: [request] };}
      if (sql.includes('FROM marriage_support_signatures')) {return { rows: threeSignatures() };}
      if (sql.includes('INSERT INTO marriage_support_signatures')) {
        insertedSignerId = params[2];
        return emptyResult();
      }
      if (sql.includes('UPDATE marriage_support_requests')) {
        return { rows: [{ ...request, status: MARRIAGE_STATUS.SIGNATURES_COMPLETE }] };
      }
      throw new Error(`Unexpected client SQL: ${sql}`);
    });

    const result = await recordSignature({
      requestId: IDS.request,
      signerRole: SIGNER_ROLE.COMMITTEE_CHAIR,
      signerMemberId: IDS.chair,
      alternateSignerIds: [STAFF_ACCOUNT_ID],
    });

    expect(result.signer_role).toBe(SIGNER_ROLE.COMMITTEE_CHAIR);
    expect(insertedSignerId).toBe(IDS.chair);
  });

  test('still accepts a legacy assignment stored as the account id', async () => {
    const request = requestFixture({ committee_chair_id: STAFF_ACCOUNT_ID });
    let insertedSignerId = null;
    mockClient.query.mockImplementation((sql, params) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests') && sql.includes('FOR UPDATE')) {return { rows: [request] };}
      if (sql.includes('FROM marriage_support_signatures')) {return { rows: threeSignatures() };}
      if (sql.includes('INSERT INTO marriage_support_signatures')) {
        insertedSignerId = params[2];
        return emptyResult();
      }
      if (sql.includes('UPDATE marriage_support_requests')) {
        return { rows: [{ ...request, status: MARRIAGE_STATUS.SIGNATURES_COMPLETE }] };
      }
      throw new Error(`Unexpected client SQL: ${sql}`);
    });

    await recordSignature({
      requestId: IDS.request,
      signerRole: SIGNER_ROLE.COMMITTEE_CHAIR,
      signerMemberId: IDS.chair,
      alternateSignerIds: [STAFF_ACCOUNT_ID],
    });
    expect(insertedSignerId).toBe(STAFF_ACCOUNT_ID);
  });

  test('never lets a linked staff account sign a slot assigned to another member', async () => {
    const request = requestFixture();
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests')) {return { rows: [request] };}
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(recordSignature({
      requestId: IDS.request,
      signerRole: SIGNER_ROLE.COMMITTEE_CHAIR,
      signerMemberId: '99999999-9999-4999-8999-999999999999',
      alternateSignerIds: [STAFF_ACCOUNT_ID],
    })).rejects.toMatchObject({ code: 'SIGNER_MISMATCH' });
    expect(mockClient.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO marriage_support_signatures'))).toBe(false);
  });

  test('derives the participant role from the linked member id when no role is given', async () => {
    const request = requestFixture();
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests') && sql.includes('FOR UPDATE')) {return { rows: [request] };}
      if (sql.includes('FROM marriage_support_signatures')) {return { rows: threeSignatures() };}
      if (sql.includes('INSERT INTO marriage_support_signatures')) {return emptyResult();}
      if (sql.includes('UPDATE marriage_support_requests')) {
        return { rows: [{ ...request, status: MARRIAGE_STATUS.SIGNATURES_COMPLETE }] };
      }
      throw new Error(`Unexpected client SQL: ${sql}`);
    });

    const result = await recordSignature({
      requestId: IDS.request,
      signerMemberId: STAFF_ACCOUNT_ID,
      alternateSignerIds: [IDS.chair],
    });
    expect(result.signer_role).toBe(SIGNER_ROLE.COMMITTEE_CHAIR);
  });
});

describe('fourth signature transactionality', () => {
  test('rolls back the signature and status update when history insertion fails', async () => {
    const request = requestFixture();
    const existing = [
      { signer_role: SIGNER_ROLE.BENEFICIARY, signer_member_id: IDS.beneficiary },
      { signer_role: SIGNER_ROLE.WITNESS_1, signer_member_id: IDS.witness1 },
      { signer_role: SIGNER_ROLE.WITNESS_2, signer_member_id: IDS.witness2 },
    ];
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests')) {return { rows: [request] };}
      if (sql.includes('FROM marriage_support_signatures')) {return { rows: existing };}
      if (sql.includes('INSERT INTO marriage_support_signatures')) {return emptyResult();}
      if (sql.includes('UPDATE marriage_support_requests')) {
        return { rows: [{ ...request, status: MARRIAGE_STATUS.SIGNATURES_COMPLETE }] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    mockRecordStatusChange.mockRejectedValueOnce(new Error('history insert failed'));

    await expect(recordSignature({
      requestId: IDS.request,
      signerMemberId: IDS.chair,
      signerRole: SIGNER_ROLE.COMMITTEE_CHAIR,
    })).rejects.toThrow('history insert failed');

    expect(mockRecordStatusChange).toHaveBeenCalledWith(expect.objectContaining({
      fromStatus: MARRIAGE_STATUS.AWAITING_SIGNATURES,
      toStatus: MARRIAGE_STATUS.SIGNATURES_COMPLETE,
      client: mockClient,
    }));
    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
    expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
    expect(mockCreateMemberNotification).not.toHaveBeenCalled();
  });

  test('commits signature, completed status, and history before notifying', async () => {
    const request = requestFixture();
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests')) {return { rows: [request] };}
      if (sql.includes('FROM marriage_support_signatures')) {
        return {
          rows: [
            { signer_role: SIGNER_ROLE.BENEFICIARY, signer_member_id: IDS.beneficiary },
            { signer_role: SIGNER_ROLE.WITNESS_1, signer_member_id: IDS.witness1 },
            { signer_role: SIGNER_ROLE.WITNESS_2, signer_member_id: IDS.witness2 },
          ],
        };
      }
      if (sql.includes('INSERT INTO marriage_support_signatures')) {return emptyResult();}
      if (sql.includes('UPDATE marriage_support_requests')) {
        return { rows: [{ ...request, status: MARRIAGE_STATUS.SIGNATURES_COMPLETE }] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    const result = await recordSignature({
      requestId: IDS.request,
      signerMemberId: IDS.chair,
      signerRole: SIGNER_ROLE.COMMITTEE_CHAIR,
    });

    expect(result.allDone).toBe(true);
    const commitCall = mockClient.query.mock.calls.findIndex(([sql]) => sql === 'COMMIT');
    const updateCall = mockClient.query.mock.calls.findIndex(([sql]) => sql.includes('UPDATE marriage_support_requests'));
    expect(updateCall).toBeGreaterThan(-1);
    expect(commitCall).toBeGreaterThan(updateCall);
    expect(mockCreateMemberNotification).toHaveBeenCalledWith(
      IDS.beneficiary,
      expect.objectContaining({ type: 'marriage_support_status_update' })
    );
  });
});

describe('witness and signing-data validation', () => {
  test('rejects duplicate witnesses before opening signatures', async () => {
    const invalid = requestFixture({
      status: MARRIAGE_STATUS.DATA_ENTERED,
      witness_2_id: IDS.witness1,
      pdf_data_hash: null,
    });
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests')) {return { rows: [invalid] };}
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(generatePdfAndStamp({
      requestId: IDS.request,
      changedById: IDS.chair,
      actorRole: 'marriage_committee_chair',
    })).rejects.toMatchObject({ code: 'WITNESSES_MUST_BE_DISTINCT' });
    expect(mockClient.query.mock.calls.some(([sql]) => sql.includes('UPDATE marriage_support_requests'))).toBe(false);
    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
  });

  test('requires both witnesses to exist as members', async () => {
    const request = requestFixture();
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: IDS.witness1, full_name_ar: 'الشاهد الأول' }],
    });
    await expect(validateWitnessAssignments(request)).rejects.toMatchObject({ code: 'WITNESS_NOT_FOUND' });
  });

  test('does not calculate after committee review has ended', async () => {
    mockQuery.mockImplementation((sql) => {
      if (sql.includes('marriage_support_settings')) {return { rows: [] };}
      if (sql.includes('SELECT member_id, status')) {
        return { rows: [{ member_id: IDS.beneficiary, status: MARRIAGE_STATUS.DATA_ENTERED }] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(calculateAndSnapshot({
      requestId: IDS.request,
      contributionsSum: 1000,
    })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('UPDATE marriage_support_requests'))).toBe(false);
  });
});

describe('legacy PDF stamp renders and validates before committing', () => {
  // Legal documents are disabled by default (env.js), so generatePdfAndStamp
  // takes the legacy path that must render the real Arabic PDF up-front.
  function stampClientMock(request) {
    return (sql, params) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {return emptyResult();}
      if (sql.includes('FROM marriage_support_requests') && sql.includes('FOR UPDATE')) {
        return { rows: [request] };
      }
      if (sql.includes('FROM members')) {
        return {
          rows: [
            { id: IDS.witness1, full_name_ar: 'الشاهد الأول' },
            { id: IDS.witness2, full_name_ar: 'الشاهد الثاني' },
          ],
        };
      }
      if (sql.includes('UPDATE marriage_support_requests')) {
        return {
          rows: [{
            ...request,
            status: params[0],
            pdf_data_hash: params[1],
            pdf_url: params[2],
            pdf_generated_at: params[3],
          }],
        };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    };
  }

  test('invokes the real renderer with the exact stamped snapshot before the update and commit', async () => {
    const request = requestFixture({ status: MARRIAGE_STATUS.DATA_ENTERED, pdf_data_hash: null });
    const expectedHash = generateRequestHash(request);
    let updatesBeforeRender = null;
    let commitsBeforeRender = null;
    mockGenerateMarriageSupportPdfBuffer.mockImplementation(() => {
      updatesBeforeRender = mockClient.query.mock.calls
        .filter(([sql]) => sql.includes('UPDATE marriage_support_requests')).length;
      commitsBeforeRender = mockClient.query.mock.calls
        .filter(([sql]) => sql === 'COMMIT').length;
      return Promise.resolve(validPdfBuffer());
    });
    mockClient.query.mockImplementation(stampClientMock(request));

    const result = await generatePdfAndStamp({
      requestId: IDS.request,
      changedById: IDS.chair,
      actorRole: 'marriage_committee_chair',
    });

    expect(mockGenerateMarriageSupportPdfBuffer).toHaveBeenCalledTimes(1);
    const snapshot = mockGenerateMarriageSupportPdfBuffer.mock.calls[0][0];
    expect(snapshot.status).toBe(MARRIAGE_STATUS.AWAITING_SIGNATURES);
    expect(snapshot.pdf_data_hash).toBe(expectedHash);
    expect(snapshot.pdf_generated_at).toBeInstanceOf(Date);

    // Rendering happens before any durable write or commit.
    expect(updatesBeforeRender).toBe(0);
    expect(commitsBeforeRender).toBe(0);

    // The frozen hash and the one shared timestamp flow unchanged into the UPDATE.
    const updateCall = mockClient.query.mock.calls
      .find(([sql]) => sql.includes('UPDATE marriage_support_requests'));
    expect(updateCall[1][0]).toBe(MARRIAGE_STATUS.AWAITING_SIGNATURES);
    expect(updateCall[1][1]).toBe(expectedHash);
    expect(updateCall[1][3]).toBe(snapshot.pdf_generated_at);

    const updateIdx = mockClient.query.mock.calls
      .findIndex(([sql]) => sql.includes('UPDATE marriage_support_requests'));
    const commitIdx = mockClient.query.mock.calls.findIndex(([sql]) => sql === 'COMMIT');
    expect(commitIdx).toBeGreaterThan(updateIdx);
    expect(mockRecordStatusChange).toHaveBeenCalledWith(expect.objectContaining({
      fromStatus: MARRIAGE_STATUS.DATA_ENTERED,
      toStatus: MARRIAGE_STATUS.AWAITING_SIGNATURES,
      client: mockClient,
    }));
    expect(result.status).toBe(MARRIAGE_STATUS.AWAITING_SIGNATURES);
  });

  test.each([
    [
      'the renderer throws',
      () => mockGenerateMarriageSupportPdfBuffer.mockRejectedValueOnce(new Error('pdfkit exploded')),
      { message: 'pdfkit exploded' },
    ],
    [
      'the renderer returns bytes without a %PDF- header',
      () => mockGenerateMarriageSupportPdfBuffer.mockResolvedValueOnce(Buffer.alloc(2048, 0x41)),
      { code: 'PDF_RENDER_INVALID' },
    ],
    [
      'the renderer returns a non-buffer value',
      () => mockGenerateMarriageSupportPdfBuffer.mockResolvedValueOnce('%PDF- pretending to be bytes'),
      { code: 'PDF_RENDER_INVALID' },
    ],
  ])('rolls back with no status or history mutation when %s', async (_label, arrangeFailure, expected) => {
    const request = requestFixture({ status: MARRIAGE_STATUS.DATA_ENTERED, pdf_data_hash: null });
    arrangeFailure();
    mockClient.query.mockImplementation(stampClientMock(request));

    await expect(generatePdfAndStamp({
      requestId: IDS.request,
      changedById: IDS.chair,
      actorRole: 'marriage_committee_chair',
    })).rejects.toMatchObject(expected);

    expect(mockClient.query.mock.calls.some(([sql]) => sql.includes('UPDATE marriage_support_requests'))).toBe(false);
    expect(mockRecordStatusChange).not.toHaveBeenCalled();
    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
    expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
    expect(mockCreateMemberNotification).not.toHaveBeenCalled();
  });

  test('preserves the member PDF URL and response contract on success', async () => {
    const request = requestFixture({ status: MARRIAGE_STATUS.DATA_ENTERED, pdf_data_hash: null });
    mockClient.query.mockImplementation(stampClientMock(request));

    const result = await generatePdfAndStamp({
      requestId: IDS.request,
      changedById: IDS.chair,
      actorRole: 'marriage_committee_chair',
    });

    expect(result.pdf_url).toBe(`/api/marriage-support/${IDS.request}/pdf`);
    expect(result.status).toBe(MARRIAGE_STATUS.AWAITING_SIGNATURES);
    expect(result.pdf_data_hash).toBe(generateRequestHash(request));
    expect(result).toHaveProperty('notification_delivery');
    expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
  });
});

describe('next-signer reminders and production notification delivery', () => {
  test.each([
    [MARRIAGE_STATUS.SUBMITTED, 'marriage_committee_chair', 'review_request'],
    [MARRIAGE_STATUS.SIGNATURES_COMPLETE, 'super_admin', 'approve_request'],
    [MARRIAGE_STATUS.APPROVED_BY_CHAIRMAN, 'super_admin', 'disburse_request'],
  ])('notifies the active action owner for %s', async (status, role, action) => {
    const ownerId = '99999999-9999-4999-8999-999999999999';
    mockQuery.mockImplementation((sql, params) => {
      if (sql.includes('FROM members m')) {
        return params[0] === role ? { rows: [{ id: ownerId }] } : { rows: [] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    const result = await dispatchActionOwnerNotifications(requestFixture({ status }), status);

    expect(result).toEqual(expect.objectContaining({ success: true, recipients: 1, role }));
    expect(mockCreateMemberNotification).toHaveBeenCalledWith(ownerId, expect.objectContaining({
      type: 'marriage_support_action_required',
      priority: 'high',
      relatedId: IDS.request,
      data: expect.objectContaining({ required_role: role, action, status }),
    }));
  });

  test.each([
    [MARRIAGE_STATUS.SIGNATURES_COMPLETE, 'approve_request'],
    [MARRIAGE_STATUS.APPROVED_BY_CHAIRMAN, 'disburse_request'],
  ])('also notifies the marriage committee chair for chairman step %s', async (status, action) => {
    const chairMemberId = '99999999-9999-4999-8999-999999999990';
    mockQuery.mockImplementation((sql, params) => {
      if (sql.includes('FROM members m')) {
        return params[0] === 'marriage_committee_chair' ? { rows: [{ id: chairMemberId }] } : { rows: [] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await dispatchActionOwnerNotifications(requestFixture({ status }), status);

    expect(mockCreateMemberNotification).toHaveBeenCalledWith(chairMemberId, expect.objectContaining({
      data: expect.objectContaining({ action, status }),
    }));
  });

  test('deduplicates reminders during the cooldown window', async () => {
    const requestId = '77777777-7777-4777-8777-777777777777';
    const request = requestFixture({ id: requestId });
    mockQuery.mockImplementation((sql) => {
      if (sql.includes('FROM marriage_support_requests')) {return { rows: [request] };}
      if (sql.includes('FROM marriage_support_signatures')) {
        return { rows: [{ signer_role: SIGNER_ROLE.BENEFICIARY }] };
      }
      if (sql.includes('FROM notifications')) {return emptyResult();}
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    const first = await notifyNextSigner({ requestId, requestedById: IDS.chair });
    const second = await notifyNextSigner({ requestId, requestedById: IDS.chair });

    expect(first).toEqual(expect.objectContaining({
      notified: true,
      next_signer_role: SIGNER_ROLE.WITNESS_1,
    }));
    expect(second).toEqual(expect.objectContaining({
      notified: false,
      cooldown_active: true,
      next_signer_role: SIGNER_ROLE.WITNESS_1,
    }));
    expect(mockCreateMemberNotification).toHaveBeenCalledTimes(1);
  });

  test('returns SUBMITTED notification delivery with a newly created request', async () => {
    const created = requestFixture({
      status: MARRIAGE_STATUS.SUBMITTED,
      pdf_data_hash: null,
    });
    mockAllocateSequence.mockResolvedValue({
      formatted: created.sequence_number,
      year: 2026,
      sequenceInYear: 1,
    });
    mockClient.query.mockImplementation((sql) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') {return emptyResult();}
      if (sql.includes('FROM members')) {
        return {
          rows: [{
            full_name_ar: created.applicant_name,
            national_id: created.national_id,
            date_of_birth: null,
          }],
        };
      }
      if (sql.includes('INSERT INTO marriage_support_requests')) {return { rows: [created] };}
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    const result = await createRequest({
      memberId: IDS.beneficiary,
      payload: {
        national_id: created.national_id,
        spouse_name_ar: created.spouse_name_ar,
        marriage_date: created.marriage_date,
      },
    });

    expect(result.notification_delivery).toEqual(expect.objectContaining({ success: true }));
    expect(mockCreateMemberNotification).toHaveBeenCalledWith(
      IDS.beneficiary,
      expect.objectContaining({
        title: 'تم استلام طلب دعم الزواج',
        type: 'marriage_support_status_update',
      })
    );
  });
});
