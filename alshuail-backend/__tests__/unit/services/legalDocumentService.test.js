import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockIssueChallenge = jest.fn();
const mockVerifyInTransaction = jest.fn();
const mockNormalizeToE164 = jest.fn((phone) => (
  phone === '+966555000111' || phone === '0555000111' ? '+966555000111' : null
));
const mockEnqueue = jest.fn();
const mockRateLimits = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient,
}));
jest.unstable_mockModule('../../../src/services/otpChallengeService.js', () => ({
  OTP_CHALLENGE_CODES: {
    VERIFIED: 'VERIFIED',
    WRONG_CODE: 'WRONG_CODE',
  },
  OTP_PURPOSE: { DOCUMENT_ACCEPTANCE: 'document_acceptance' },
  issueChallenge: mockIssueChallenge,
  normalizeToE164: mockNormalizeToE164,
  verifyDocumentChallengeInTransaction: mockVerifyInTransaction,
}));
jest.unstable_mockModule('../../../src/services/notificationOutboxService.js', () => ({
  enqueueTransactionalMemberEvent: mockEnqueue,
}));
jest.unstable_mockModule('../../../src/services/otpRateLimitService.js', () => ({
  consumeOtpRequestRateLimits: mockRateLimits,
}));
jest.unstable_mockModule('../../../src/services/rolloutReadiness.js', () => ({
  getLegalDocumentsReadiness: jest.fn((evidence) => ({
    ready: evidence.documentSchemaReady && evidence.approvedTemplateReady,
  })),
}));

const {
  createInstanceFromApprovedTemplate,
  computeInstanceDocumentHash,
  computeTemplateContentHash,
  normalizeLegalSubjectType,
  stableStringify,
  verifyAndAcceptDocument,
} = await import('../../../src/services/legalDocumentService.js');

const MEMBER = '11111111-1111-4111-8111-111111111111';
const INSTANCE = '22222222-2222-4222-8222-222222222222';
const PARTICIPANT = '33333333-3333-4333-8333-333333333333';
const CHALLENGE = '44444444-4444-4444-8444-444444444444';
const ACCEPTANCE = '55555555-5555-4555-8555-555555555555';
const TEMPLATE_HASH = 'a'.repeat(64);

function fixture() {
  const participants = [{
    id: PARTICIPANT,
    instance_id: INSTANCE,
    member_id: MEMBER,
    role: 'beneficiary',
    signing_order: 1,
    display_name_snapshot: 'عضو اختبار',
    phone_last4: '0111',
    status: 'pending',
    accepted_at: null,
  }];
  const instance = {
    id: INSTANCE,
    document_number: 'LD-2026-TEST',
    template_id: '66666666-6666-4666-8666-666666666666',
    template_key: 'family_financing_debt_acknowledgment',
    template_version: 1,
    template_content_hash: TEMPLATE_HASH,
    subject_type: 'loan_request',
    subject_id: '77777777-7777-4777-8777-777777777777',
    status: 'awaiting_acceptance',
    payload_snapshot: {
      title_ar: 'إقرار تمويل',
      content_json: { sections: [] },
      participant_roles_json: [{ role: 'beneficiary' }],
      data: { amount: '1000.00' },
    },
    amount: '1000.00',
    currency: 'SAR',
    amount_words_ar: 'ألف ريال فقط لا غير',
    participant_id: PARTICIPANT,
    participant_member_id: MEMBER,
    participant_role: 'beneficiary',
    signing_order: 1,
    participant_status: 'pending',
    participants,
  };
  instance.document_hash = computeInstanceDocumentHash(instance);
  return { instance, participants };
}

function clientForAcceptance({ wrongOtp = false, replay = false } = {}) {
  const { instance, participants } = fixture();
  const client = {
    query: jest.fn((sql) => {
      const statement = String(sql).trim();
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) {
        return { rows: [] };
      }
      if (statement.includes('FROM legal_document_instances i')) {
        return { rows: [instance] };
      }
      if (statement.includes('FROM legal_document_participants')) {
        return { rows: participants };
      }
      if (statement.startsWith('SELECT phone FROM members')) {
        return { rows: [{ phone: '0555000111' }] };
      }
      if (statement.startsWith('INSERT INTO legal_document_acceptances')) {
        return replay ? { rows: [] } : {
          rows: [{
            id: ACCEPTANCE,
            receipt_number: 'LAR-TEST-RECEIPT',
            accepted_at: '2026-08-30T00:00:00.000Z',
          }],
        };
      }
      throw new Error(`Unexpected SQL: ${statement}`);
    }),
    release: jest.fn(),
  };
  mockGetClient.mockResolvedValue(client);
  mockVerifyInTransaction.mockResolvedValue(wrongOtp
    ? { ok: false, code: 'WRONG_CODE' }
    : { ok: true, challenge: { id: CHALLENGE } });
  return { client, instance, participants };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockEnqueue.mockResolvedValue({ notificationId: 'notification-1' });
  mockRateLimits.mockResolvedValue({ allowed: true });
});

describe('legal document canonical hashes', () => {
  test('accepts new normalized declaration types without deriving them from the example PDF', () => {
    expect(normalizeLegalSubjectType('member_general_undertaking'))
      .toBe('member_general_undertaking');
    expect(normalizeLegalSubjectType('initiative_commitment'))
      .toBe('initiative_commitment');
    try {
      normalizeLegalSubjectType('Debt Example / شاهد');
      throw new Error('Expected invalid subject type');
    } catch (error) {
      expect(error).toMatchObject({ code: 'INVALID_SUBJECT_TYPE' });
    }
  });

  test('stable stringification and template hashes ignore object key insertion order', () => {
    const left = {
      template_key: 'member_general_declaration',
      document_type: 'general_declaration',
      version: '1.0.0',
      locale: 'ar',
      title_ar: 'وثيقة الإقرار',
      content_json: { b: 2, a: 1 },
      participant_roles_json: [{ order: 1, role: 'beneficiary' }],
    };
    const right = {
      participant_roles_json: [{ role: 'beneficiary', order: 1 }],
      content_json: { a: 1, b: 2 },
      title_ar: 'وثيقة الإقرار',
      locale: 'ar',
      version: '1.0.0',
      document_type: 'general_declaration',
      template_key: 'member_general_declaration',
    };
    expect(stableStringify(left)).toBe(stableStringify(right));
    expect(computeTemplateContentHash(left)).toBe(computeTemplateContentHash(right));
    expect(computeTemplateContentHash(left)).toMatch(/^[0-9a-f]{64}$/);
  });

  test('document hash binds participant identity, role, order, version, amount and snapshot', () => {
    const { instance } = fixture();
    const original = computeInstanceDocumentHash(instance);
    const changedRole = computeInstanceDocumentHash({
      ...instance,
      participants: instance.participants.map((item) => ({ ...item, role: 'witness_1' })),
    });
    const changedVersion = computeInstanceDocumentHash({ ...instance, template_version: '1.0.1' });
    const changedAmount = computeInstanceDocumentHash({ ...instance, amount: '1001.00' });
    expect(new Set([original, changedRole, changedVersion, changedAmount]).size).toBe(4);
  });
});

describe('legal document issuance notifications', () => {
  test('enqueues the first participant action before committing the issued document', async () => {
    const secondMember = '88888888-8888-4888-8888-888888888888';
    const subjectId = '77777777-7777-4777-8777-777777777777';
    const template = {
      id: '66666666-6666-4666-8666-666666666666',
      template_key: 'marriage_support_document_pack',
      document_type: 'marriage_support_declaration',
      version: '1',
      locale: 'ar',
      title_ar: 'إقرار دعم الزواج',
      content_json: { sections: [] },
      participant_roles_json: [{ role: 'beneficiary' }, { role: 'witness_1' }],
      status: 'approved',
    };
    template.content_hash = computeTemplateContentHash(template);
    const client = {
      query: jest.fn((sql) => {
        const statement = String(sql).trim();
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)
            || statement.startsWith('SELECT pg_advisory_xact_lock')) {
          return { rows: [] };
        }
        if (statement.startsWith('SELECT * FROM legal_document_instances')) {
          return { rows: [] };
        }
        if (statement.startsWith('SELECT * FROM legal_document_templates')) {
          return { rows: [template] };
        }
        if (statement.startsWith('SELECT id, COALESCE')) {
          return {
            rows: [
              { id: MEMBER, display_name: 'المستفيد', phone_digits: '966555000111' },
              { id: secondMember, display_name: 'الشاهد', phone_digits: '966555000222' },
            ],
          };
        }
        if (statement.startsWith('INSERT INTO legal_document_instances')) {
          return { rows: [{ template_key: template.template_key, status: 'draft' }] };
        }
        if (statement.startsWith('INSERT INTO legal_document_participants')) {
          return { rows: [] };
        }
        if (statement.startsWith('UPDATE legal_document_instances')) {
          return { rows: [{ status: 'awaiting_acceptance' }] };
        }
        throw new Error(`Unexpected SQL: ${statement}`);
      }),
      release: jest.fn(),
    };
    mockGetClient.mockResolvedValue(client);

    const result = await createInstanceFromApprovedTemplate({
      templateKey: template.template_key,
      subjectType: 'marriage_support_declaration',
      subjectId,
      amount: 10000,
      currency: 'SAR',
      amountWordsAr: 'عشرة آلاف ريال فقط لا غير',
      participants: [
        { memberId: MEMBER, role: 'beneficiary', signingOrder: 1 },
        { memberId: secondMember, role: 'witness_1', signingOrder: 2 },
      ],
    });

    expect(result.created).toBe(true);
    expect(mockEnqueue).toHaveBeenCalledWith(client, expect.objectContaining({
      memberId: MEMBER,
      templateKey: 'legal_document_signature_requested',
      preferenceColumn: 'document_signature_requests',
      priority: 'high',
      relatedType: 'legal_document',
      data: expect.objectContaining({
        type: 'legal_document_signature_requested',
        participant_role: 'beneficiary',
      }),
    }));
    const commitOrder = client.query.mock.calls
      .find(([sql]) => String(sql).trim() === 'COMMIT');
    expect(commitOrder).toBeDefined();
    expect(mockEnqueue.mock.invocationCallOrder[0])
      .toBeLessThan(client.query.mock.invocationCallOrder[client.query.mock.calls.indexOf(commitOrder)]);
  });
});

describe('atomic verify-and-accept', () => {
  test('consumes the OTP and records the acceptance in one caller-owned transaction', async () => {
    const { client, instance } = clientForAcceptance();
    const result = await verifyAndAcceptDocument({
      instanceId: INSTANCE,
      memberId: MEMBER,
      challengeId: CHALLENGE,
      code: '654321',
      ipAddress: '127.0.0.1',
      userAgent: 'Unit Test Agent',
    });

    expect(result).toEqual(expect.objectContaining({
      ok: true,
      fully_accepted: true,
      completed: false,
      receipt: expect.objectContaining({
        id: ACCEPTANCE,
        instance_id: INSTANCE,
        participant_role: 'beneficiary',
        document_hash: instance.document_hash,
      }),
    }));
    expect(mockVerifyInTransaction).toHaveBeenCalledWith(expect.objectContaining({
      client,
      challengeId: CHALLENGE,
      expectedMemberId: MEMBER,
      subject: expect.objectContaining({
        subjectType: 'legal_document_instance',
        subjectId: INSTANCE,
        participantRole: 'beneficiary',
        templateVersion: '1',
        documentHash: instance.document_hash,
      }),
    }));
    const statements = client.query.mock.calls.map(([sql]) => String(sql).trim());
    expect(statements.indexOf('BEGIN')).toBeLessThan(
      statements.findIndex((sql) => sql.startsWith('INSERT INTO legal_document_acceptances')),
    );
    expect(statements.findIndex((sql) => sql.startsWith('INSERT INTO legal_document_acceptances')))
      .toBeLessThan(statements.indexOf('COMMIT'));
    expect(statements.some((sql) => sql.startsWith('UPDATE legal_document_instances'))).toBe(false);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('commits a wrong-code attempt without creating an acceptance', async () => {
    const { client } = clientForAcceptance({ wrongOtp: true });
    const result = await verifyAndAcceptDocument({
      instanceId: INSTANCE,
      memberId: MEMBER,
      challengeId: CHALLENGE,
      code: '111111',
    });
    expect(result).toEqual({ ok: false, code: 'WRONG_CODE' });
    const statements = client.query.mock.calls.map(([sql]) => String(sql).trim());
    expect(statements).toContain('COMMIT');
    expect(statements.some((sql) => sql.startsWith('INSERT INTO legal_document_acceptances')))
      .toBe(false);
    expect(statements).not.toContain('ROLLBACK');
  });

  test('rolls back the consumed OTP when its acceptance receipt is replayed', async () => {
    const { client } = clientForAcceptance({ replay: true });
    await expect(verifyAndAcceptDocument({
      instanceId: INSTANCE,
      memberId: MEMBER,
      challengeId: CHALLENGE,
      code: '654321',
    })).rejects.toMatchObject({ code: 'DOCUMENT_ACCEPTANCE_REPLAY', statusCode: 409 });
    const statements = client.query.mock.calls.map(([sql]) => String(sql).trim());
    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
  });

  test('rejects hash drift before touching the OTP challenge', async () => {
    const { client, instance } = clientForAcceptance();
    instance.document_hash = 'f'.repeat(64);
    await expect(verifyAndAcceptDocument({
      instanceId: INSTANCE,
      memberId: MEMBER,
      challengeId: CHALLENGE,
      code: '654321',
    })).rejects.toMatchObject({ code: 'DOCUMENT_HASH_MISMATCH', statusCode: 409 });
    expect(mockVerifyInTransaction).not.toHaveBeenCalled();
    const statements = client.query.mock.calls.map(([sql]) => String(sql).trim());
    expect(statements).toContain('ROLLBACK');
  });
});

test('keeps commit, rollback and release ownership with a supplied workflow transaction', async () => {
  const transactionClient = {query:jest.fn(async sql => ({rows:sql.includes('SELECT * FROM legal_document_instances') ? [{id:INSTANCE}] : []})),release:jest.fn()};
  const result = await createInstanceFromApprovedTemplate({templateKey:'family_financing_declaration',subjectType:'loan_request',subjectId:INSTANCE,
    participants:[{memberId:MEMBER,role:'beneficiary',signingOrder:1}],transactionClient});
  expect(result.created).toBe(false);
  expect(transactionClient.query.mock.calls.map(([sql])=>sql)).not.toEqual(expect.arrayContaining(['BEGIN','COMMIT','ROLLBACK']));
  expect(transactionClient.release).not.toHaveBeenCalled();
});
