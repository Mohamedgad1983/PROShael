import bcrypt from 'bcryptjs';
import { beforeAll, describe, expect, jest, test } from '@jest/globals';

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const {
  OTP_CHALLENGE_CODES,
  verifyDocumentChallengeInTransaction,
} = await import('../../../src/services/otpChallengeService.js');

const MEMBER = '11111111-1111-4111-8111-111111111111';
const INSTANCE = '22222222-2222-4222-8222-222222222222';
const CHALLENGE = '33333333-3333-4333-8333-333333333333';
const HASH = 'a'.repeat(64);
let OTP_HASH;

beforeAll(async () => {
  OTP_HASH = await bcrypt.hash('654321', 4);
});

function subject(overrides = {}) {
  return {
    subjectType: 'legal_document_instance',
    subjectId: INSTANCE,
    participantRole: 'beneficiary',
    templateVersion: '1',
    documentHash: HASH,
    ...overrides,
  };
}

function challengeRow(overrides = {}) {
  return {
    id: CHALLENGE,
    member_id: MEMBER,
    phone_e164: '+966555000111',
    purpose: 'document_acceptance',
    subject_type: 'legal_document_instance',
    subject_id: INSTANCE,
    participant_role: 'beneficiary',
    template_version: '1',
    document_hash: HASH,
    otp_hash: OTP_HASH,
    expires_at: new Date('2026-08-30T01:00:00.000Z'),
    attempts: 0,
    max_attempts: 5,
    consumed_at: null,
    invalidated_at: null,
    ...overrides,
  };
}

function makeClient(row = challengeRow()) {
  return {
    query: jest.fn((sql) => {
      const statement = String(sql).trim();
      if (statement.startsWith('SELECT id, member_id')) {
        return { rows: row ? [row] : [] };
      }
      if (statement.startsWith('UPDATE public.otp_challenges')) {
        return { rows: statement.includes('RETURNING id') ? [{ id: CHALLENGE }] : [] };
      }
      throw new Error(`Unexpected SQL: ${statement}`);
    }),
  };
}

describe('caller-owned document OTP transaction helper', () => {
  test('consumes a correctly bound OTP without starting or committing a transaction', async () => {
    const client = makeClient();
    const result = await verifyDocumentChallengeInTransaction({
      client,
      challengeId: CHALLENGE,
      code: '654321',
      phone: '+966555000111',
      expectedMemberId: MEMBER,
      subject: subject(),
      now: new Date('2026-08-30T00:00:00.000Z'),
    });
    expect(result).toEqual(expect.objectContaining({
      ok: true,
      code: OTP_CHALLENGE_CODES.VERIFIED,
      challenge: expect.objectContaining({ id: CHALLENGE, memberId: MEMBER }),
    }));
    const statements = client.query.mock.calls.map(([sql]) => String(sql).trim());
    expect(statements).not.toContain('BEGIN');
    expect(statements).not.toContain('COMMIT');
    expect(statements).not.toContain('ROLLBACK');
    expect(statements.some((sql) => sql.includes('SET consumed_at'))).toBe(true);
  });

  test.each([
    ['MEMBER_MISMATCH', { expectedMemberId: '99999999-9999-4999-8999-999999999999' }],
    ['ROLE_MISMATCH', { subject: subject({ participantRole: 'witness_1' }) }],
    ['VERSION_MISMATCH', { subject: subject({ templateVersion: '2.0.0' }) }],
    ['DOCUMENT_HASH_MISMATCH', { subject: subject({ documentHash: 'b'.repeat(64) }) }],
  ])('rejects %s without consuming or incrementing attempts', async (expectedCode, override) => {
    const client = makeClient();
    const result = await verifyDocumentChallengeInTransaction({
      client,
      challengeId: CHALLENGE,
      code: '654321',
      phone: '+966555000111',
      expectedMemberId: MEMBER,
      subject: subject(),
      now: new Date('2026-08-30T00:00:00.000Z'),
      ...override,
    });
    expect(result).toEqual({ ok: false, code: expectedCode });
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  test('increments a bound wrong code and leaves commit/rollback to the caller', async () => {
    const client = makeClient();
    const result = await verifyDocumentChallengeInTransaction({
      client,
      challengeId: CHALLENGE,
      code: '111111',
      phone: '+966555000111',
      expectedMemberId: MEMBER,
      subject: subject(),
      now: new Date('2026-08-30T00:00:00.000Z'),
    });
    expect(result).toEqual({
      ok: false,
      code: OTP_CHALLENGE_CODES.WRONG_CODE,
      remainingAttempts: 4,
    });
    const statements = client.query.mock.calls.map(([sql]) => String(sql).trim());
    expect(statements.some((sql) => sql.includes('SET attempts'))).toBe(true);
    expect(statements).not.toContain('COMMIT');
  });
});
