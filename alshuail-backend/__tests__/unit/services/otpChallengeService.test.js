import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import bcrypt from 'bcryptjs';

// getClient drives the transactional issue/verify paths; query is unused by the
// service on these paths (readiness takes an injected executeQuery), but the
// module imports both at load time, so both are mocked.
const mockQuery = jest.fn();
const mockGetClient = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient,
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: {
    debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn(),
  },
}));

const {
  OTP_PURPOSE,
  OTP_CHALLENGE_CODES,
  normalizeToE164,
  issueChallenge,
  verifyChallenge,
  getChallengeStoreReadiness,
  resetChallengeStoreReadinessCache,
  recordChallengeDelivery,
} = await import('../../../src/services/otpChallengeService.js');

// ─── in-memory fake database ────────────────────────────────────────────────
//
// A single shared row store, with getClient() handing out a fresh client per
// call that records its own SQL sequence. The client.query dispatcher mimics
// exactly the statements the service issues, so issue → verify → replay run
// end-to-end through the real service logic (BEGIN/lock/supersede/insert/select
// FOR UPDATE/attempts/consume/commit) without a real database.

const eqOrNull = (a, b) => (a === null || a === undefined ? b === null || b === undefined : String(a) === String(b));

function makeFakeDb() {
  const store = new Map();
  const clients = [];

  function handle(sql, params, sqls) {
    sqls.push(sql);
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') { return { rows: [] }; }
    if (sql.includes('pg_advisory_xact_lock')) { return { rows: [{ pg_advisory_xact_lock: '' }] }; }

    if (sql.includes('FOR UPDATE')) {
      const row = store.get(params[0]);
      return { rows: row ? [{ ...row }] : [] };
    }

    if (sql.includes('INSERT INTO public.otp_challenges')) {
      const row = {
        id: randomUUID(),
        member_id: params[0] ?? null,
        phone_e164: params[1],
        purpose: params[2],
        subject_type: params[3] ?? null,
        subject_id: params[4] ?? null,
        participant_role: params[5] ?? null,
        template_version: params[6] ?? null,
        document_hash: params[7] ?? null,
        otp_hash: params[8],
        expires_at: params[9],
        attempts: 0,
        max_attempts: params[10],
        created_at: params[11],
        consumed_at: null,
        invalidated_at: null,
        invalidated_reason: null,
      };
      store.set(row.id, row);
      return { rows: [{ id: row.id, expires_at: row.expires_at, max_attempts: row.max_attempts }] };
    }

    if (sql.includes("invalidated_reason = 'superseded'")) {
      let rowCount = 0;
      for (const row of store.values()) {
        if (row.consumed_at === null && row.invalidated_at === null
          && row.phone_e164 === params[0] && row.purpose === params[1]
          && eqOrNull(row.subject_type, params[2]) && eqOrNull(row.subject_id, params[3])
          && eqOrNull(row.participant_role, params[4])) {
          row.invalidated_at = params[5];
          row.invalidated_reason = 'superseded';
          rowCount += 1;
        }
      }
      return { rows: [], rowCount };
    }

    if (sql.includes("invalidated_reason = 'expired'")) {
      const row = store.get(params[0]);
      if (row && row.consumed_at === null && row.invalidated_at === null) {
        row.invalidated_at = params[1];
        row.invalidated_reason = 'expired';
      }
      return { rows: [] };
    }

    if (sql.includes('SET attempts')) {
      const row = store.get(params[0]);
      if (row) {
        row.attempts = params[1];
        if (params[2]) { row.invalidated_at = params[3]; row.invalidated_reason = 'max_attempts'; }
      }
      return { rows: [] };
    }

    if (sql.includes('SET consumed_at')) {
      const row = store.get(params[0]);
      if (row && row.consumed_at === null && row.invalidated_at === null) {
        row.consumed_at = params[1];
        return { rows: [{ id: row.id }] };
      }
      return { rows: [] };
    }

    return { rows: [] };
  }

  const getClient = () => {
    const sqls = [];
    const client = {
      sqls,
      query: jest.fn((sql, params) => Promise.resolve(handle(sql, params, sqls))),
      release: jest.fn(),
    };
    clients.push(client);
    return Promise.resolve(client);
  };

  return { store, clients, getClient };
}

let fakeDb;

const T0 = new Date('2026-08-30T10:00:00.000Z');
const laterBy = (ms) => new Date(T0.getTime() + ms);

const PHONE_A = '0555000111'; // → +966555000111
const PHONE_A_E164 = '+966555000111';
const PHONE_B = '0555000222'; // → +966555000222
const MEMBER_A = randomUUID();
const MEMBER_B = randomUUID();
const DOC_A = randomUUID();
const DOC_B = randomUUID();
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

const docSubject = (overrides = {}) => ({
  subjectType: 'legal_document_instance',
  subjectId: DOC_A,
  participantRole: 'debtor',
  templateVersion: 'v1',
  documentHash: HASH_A,
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  resetChallengeStoreReadinessCache();
  fakeDb = makeFakeDb();
  mockGetClient.mockImplementation(fakeDb.getClient);
});

// ─── issue + replacement invalidation ───────────────────────────────────────

describe('issueChallenge', () => {
  test('issues one active challenge and normalizes the phone to E.164', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: MEMBER_A, now: T0 });

    expect(issued.challengeId).toBeDefined();
    expect(issued.phoneE164).toBe(PHONE_A_E164);
    expect(issued.purpose).toBe(OTP_PURPOSE.LOGIN);
    expect(/^\d{6}$/.test(issued.otp)).toBe(true);
    expect(fakeDb.store.size).toBe(1);
  });

  test('persists ONLY a bcrypt hash — never the returned plaintext code', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, now: T0 });

    const client = fakeDb.clients.at(-1);
    const insertCall = client.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO public.otp_challenges'));
    expect(insertCall).toBeDefined();
    const params = insertCall[1];
    const storedHash = params[8];

    // Stored value is a bcrypt hash, and the plaintext appears in NO parameter.
    expect(storedHash).toMatch(/^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$/);
    expect(storedHash).not.toBe(issued.otp);
    expect(bcrypt.compareSync(issued.otp, storedHash)).toBe(true);
    for (const value of params) {
      expect(String(value)).not.toContain(issued.otp);
    }
    // And the stored row keeps only the hash.
    const row = [...fakeDb.store.values()][0];
    expect(row.otp_hash).toBe(storedHash);
    expect(Object.values(row)).not.toContain(issued.otp);
  });

  test('a replacement invalidates the prior active challenge atomically in one transaction', async () => {
    const first = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: MEMBER_A, now: T0 });
    const second = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: MEMBER_A, now: laterBy(1000) });

    // Prior row invalidated with the supersede reason; only the new row active.
    const firstRow = fakeDb.store.get(first.challengeId);
    expect(firstRow.invalidated_at).not.toBeNull();
    expect(firstRow.invalidated_reason).toBe('superseded');
    const active = [...fakeDb.store.values()].filter((r) => r.consumed_at === null && r.invalidated_at === null);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe(second.challengeId);

    // The supersede + insert happened on ONE client, between BEGIN and COMMIT,
    // in order, with no ROLLBACK.
    const client = fakeDb.clients.at(-1);
    const kinds = client.sqls.map((sql) => {
      if (sql === 'BEGIN') { return 'begin'; }
      if (sql === 'COMMIT') { return 'commit'; }
      if (sql === 'ROLLBACK') { return 'rollback'; }
      if (sql.includes("invalidated_reason = 'superseded'")) { return 'supersede'; }
      if (sql.includes('INSERT INTO public.otp_challenges')) { return 'insert'; }
      return 'other';
    });
    expect(kinds).not.toContain('rollback');
    expect(kinds.indexOf('begin')).toBeLessThan(kinds.indexOf('supersede'));
    expect(kinds.indexOf('supersede')).toBeLessThan(kinds.indexOf('insert'));
    expect(kinds.indexOf('insert')).toBeLessThan(kinds.indexOf('commit'));
  });

  test('rejects invalid purpose, phone, subject binding and member id at the boundary', async () => {
    await expect(issueChallenge({ purpose: 'totp', phone: PHONE_A }))
      .rejects.toMatchObject({ code: OTP_CHALLENGE_CODES.INVALID_PURPOSE });
    await expect(issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: 'not-a-phone' }))
      .rejects.toMatchObject({ code: OTP_CHALLENGE_CODES.INVALID_PHONE });
    // login must not carry a subject binding.
    await expect(issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, subject: docSubject() }))
      .rejects.toMatchObject({ code: OTP_CHALLENGE_CODES.INVALID_SUBJECT_BINDING });
    // document_acceptance must carry a complete subject binding.
    await expect(issueChallenge({ purpose: OTP_PURPOSE.DOCUMENT_ACCEPTANCE, phone: PHONE_A, memberId: MEMBER_A }))
      .rejects.toMatchObject({ code: OTP_CHALLENGE_CODES.INVALID_SUBJECT_BINDING });
    // malformed member id must not reach a uuid cast.
    await expect(issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: 'oops' }))
      .rejects.toMatchObject({ code: OTP_CHALLENGE_CODES.INVALID_MEMBER_ID });
    // malformed document subject id is a binding error, not a raw cast error.
    await expect(issueChallenge({
      purpose: OTP_PURPOSE.DOCUMENT_ACCEPTANCE, phone: PHONE_A, memberId: MEMBER_A,
      subject: docSubject({ subjectId: 'not-a-uuid' }),
    })).rejects.toMatchObject({ code: OTP_CHALLENGE_CODES.INVALID_SUBJECT_BINDING });
  });

  test('translates the unique-active-scope violation into a sanitized conflict and releases', async () => {
    const conflictClient = {
      sqls: [],
      query: jest.fn((sql) => {
        if (sql.includes('INSERT INTO public.otp_challenges')) {
          const err = new Error('duplicate key value violates unique constraint');
          err.code = '23505';
          return Promise.reject(err);
        }
        return Promise.resolve({ rows: [] });
      }),
      release: jest.fn(),
    };
    mockGetClient.mockResolvedValueOnce(conflictClient);

    await expect(issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, now: T0 }))
      .rejects.toMatchObject({ code: OTP_CHALLENGE_CODES.CHALLENGE_CONFLICT });
    expect(conflictClient.query).toHaveBeenCalledWith('ROLLBACK');
    expect(conflictClient.release).toHaveBeenCalledTimes(1);
  });
});

// ─── verify: happy path, wrong, expired, max, replay ────────────────────────

describe('verifyChallenge — lifecycle', () => {
  test('consumes exactly once on the correct code, then rejects replay', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: MEMBER_A, now: T0 });

    const first = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.LOGIN,
      phone: PHONE_A, now: laterBy(1000),
    });
    expect(first).toMatchObject({ ok: true, code: OTP_CHALLENGE_CODES.VERIFIED });
    expect(first.challenge).toMatchObject({ purpose: OTP_PURPOSE.LOGIN, memberId: MEMBER_A, phoneE164: PHONE_A_E164 });
    expect(first.challenge.subject).toBeNull();

    const replay = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.LOGIN,
      phone: PHONE_A, now: laterBy(2000),
    });
    expect(replay).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.CONSUMED });

    // The successful verify used a row lock.
    const verifyClient = fakeDb.clients[1];
    expect(verifyClient.sqls.some((sql) => sql.includes('FOR UPDATE'))).toBe(true);
  });

  test('a wrong code increments attempts and reports the remaining count', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, maxAttempts: 5, now: T0 });

    const result = await verifyChallenge({
      challengeId: issued.challengeId, code: '000000', expectedPurpose: OTP_PURPOSE.LOGIN, now: laterBy(1000),
    });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.WRONG_CODE, remainingAttempts: 4 });
    expect(fakeDb.store.get(issued.challengeId).attempts).toBe(1);
  });

  test('invalidates at the maximum, then a later correct code is rejected as invalidated', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, maxAttempts: 2, now: T0 });

    const firstWrong = await verifyChallenge({
      challengeId: issued.challengeId, code: '000000', expectedPurpose: OTP_PURPOSE.LOGIN, now: laterBy(1000),
    });
    expect(firstWrong).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.WRONG_CODE, remainingAttempts: 1 });

    const exhausted = await verifyChallenge({
      challengeId: issued.challengeId, code: '111111', expectedPurpose: OTP_PURPOSE.LOGIN, now: laterBy(2000),
    });
    expect(exhausted).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.MAX_ATTEMPTS, remainingAttempts: 0 });
    expect(fakeDb.store.get(issued.challengeId).invalidated_reason).toBe('max_attempts');

    const afterMax = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.LOGIN, now: laterBy(3000),
    });
    expect(afterMax).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.INVALIDATED });
  });

  test('expires and invalidates the challenge, then reports invalidated on re-verify', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, ttlSeconds: 60, now: T0 });

    const expired = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.LOGIN, now: laterBy(61_000),
    });
    expect(expired).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.EXPIRED });
    expect(fakeDb.store.get(issued.challengeId).invalidated_reason).toBe('expired');

    const again = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.LOGIN, now: laterBy(62_000),
    });
    expect(again).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.INVALIDATED });
  });

  test('an unknown challenge id is not-found; a malformed one is rejected at the boundary', async () => {
    const missing = await verifyChallenge({
      challengeId: randomUUID(), code: '123456', expectedPurpose: OTP_PURPOSE.LOGIN,
    });
    expect(missing).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.NOT_FOUND });

    await expect(verifyChallenge({ challengeId: 'not-a-uuid', code: '123456', expectedPurpose: OTP_PURPOSE.LOGIN }))
      .rejects.toMatchObject({ code: OTP_CHALLENGE_CODES.INVALID_CHALLENGE_ID });
  });

  test('rolls back and releases when the row lookup fails', async () => {
    const brokenClient = {
      sqls: [],
      query: jest.fn((sql) => {
        if (sql.includes('FOR UPDATE')) { return Promise.reject(new Error('connection reset')); }
        return Promise.resolve({ rows: [] });
      }),
      release: jest.fn(),
    };
    mockGetClient.mockResolvedValueOnce(brokenClient);

    await expect(verifyChallenge({ challengeId: randomUUID(), code: '123456', expectedPurpose: OTP_PURPOSE.LOGIN }))
      .rejects.toThrow('connection reset');
    expect(brokenClient.query).toHaveBeenCalledWith('ROLLBACK');
    expect(brokenClient.release).toHaveBeenCalledTimes(1);
  });
});

// ─── verify: cross-scope rejections ─────────────────────────────────────────

describe('verifyChallenge — cross-scope binding is enforced before any state change', () => {
  test('cross-purpose: a login code cannot be verified as a password reset', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: MEMBER_A, now: T0 });
    const result = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.PASSWORD_RESET,
      phone: PHONE_A, now: laterBy(1000),
    });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.PURPOSE_MISMATCH });
    // No attempt was spent and the challenge remains active.
    expect(fakeDb.store.get(issued.challengeId).attempts).toBe(0);
    expect(fakeDb.store.get(issued.challengeId).consumed_at).toBeNull();
  });

  test('cross-phone: the correct code for one phone cannot verify against another', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: MEMBER_A, now: T0 });
    const result = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.LOGIN,
      phone: PHONE_B, now: laterBy(1000),
    });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.PHONE_MISMATCH });
    expect(fakeDb.store.get(issued.challengeId).attempts).toBe(0);
  });

  test('cross-member: a challenge bound to one member cannot verify as another', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: MEMBER_A, now: T0 });
    const result = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.LOGIN,
      phone: PHONE_A, expectedMemberId: MEMBER_B, now: laterBy(1000),
    });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.MEMBER_MISMATCH });
    expect(fakeDb.store.get(issued.challengeId).consumed_at).toBeNull();
  });

  test('cross-member: a decoy (null-member) challenge cannot verify as a real member', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: null, now: T0 });
    const result = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.LOGIN,
      phone: PHONE_A, expectedMemberId: MEMBER_A, now: laterBy(1000),
    });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.MEMBER_MISMATCH });
  });

  test('login without an expected member preserves anti-enumeration (still verifies)', async () => {
    const issued = await issueChallenge({ purpose: OTP_PURPOSE.LOGIN, phone: PHONE_A, memberId: MEMBER_A, now: T0 });
    const result = await verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.LOGIN,
      phone: PHONE_A, now: laterBy(1000),
    });
    expect(result).toMatchObject({ ok: true, code: OTP_CHALLENGE_CODES.VERIFIED });
  });

  test('password reset binds to the expected member only when the caller supplies one', async () => {
    const bound = await issueChallenge({ purpose: OTP_PURPOSE.PASSWORD_RESET, phone: PHONE_A, memberId: MEMBER_A, now: T0 });
    const mismatch = await verifyChallenge({
      challengeId: bound.challengeId, code: bound.otp, expectedPurpose: OTP_PURPOSE.PASSWORD_RESET,
      expectedMemberId: MEMBER_B, now: laterBy(1000),
    });
    expect(mismatch).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.MEMBER_MISMATCH });

    const ok = await verifyChallenge({
      challengeId: bound.challengeId, code: bound.otp, expectedPurpose: OTP_PURPOSE.PASSWORD_RESET,
      expectedMemberId: MEMBER_A, now: laterBy(2000),
    });
    expect(ok).toMatchObject({ ok: true, code: OTP_CHALLENGE_CODES.VERIFIED });
  });
});

// ─── verify: document acceptance binding ────────────────────────────────────

describe('verifyChallenge — document acceptance binds member/subject/role/version/hash', () => {
  const issueDoc = () => issueChallenge({
    purpose: OTP_PURPOSE.DOCUMENT_ACCEPTANCE, phone: PHONE_A, memberId: MEMBER_A, subject: docSubject(), now: T0,
  });

  const verifyDoc = (issued, { expectedMemberId = MEMBER_A, subject = docSubject(), code, now = laterBy(1000) }) =>
    verifyChallenge({
      challengeId: issued.challengeId, code: code ?? issued.otp,
      expectedPurpose: OTP_PURPOSE.DOCUMENT_ACCEPTANCE, phone: PHONE_A,
      expectedMemberId, subject, now,
    });

  test('accepts the correctly-bound document code and returns the subject snapshot', async () => {
    const issued = await issueDoc();
    const result = await verifyDoc(issued, {});
    expect(result).toMatchObject({ ok: true, code: OTP_CHALLENGE_CODES.VERIFIED });
    expect(result.challenge.subject).toMatchObject({
      subjectType: 'legal_document_instance', subjectId: DOC_A, participantRole: 'debtor',
      templateVersion: 'v1', documentHash: HASH_A,
    });
  });

  test('document acceptance REQUIRES a non-null expected member', async () => {
    const issued = await issueDoc();
    await expect(verifyChallenge({
      challengeId: issued.challengeId, code: issued.otp, expectedPurpose: OTP_PURPOSE.DOCUMENT_ACCEPTANCE,
      phone: PHONE_A, subject: docSubject(), now: laterBy(1000),
    })).rejects.toMatchObject({ code: OTP_CHALLENGE_CODES.INVALID_MEMBER_ID });
  });

  test('cross-document: a code for one instance cannot accept another', async () => {
    const issued = await issueDoc();
    const result = await verifyDoc(issued, { subject: docSubject({ subjectId: DOC_B }) });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.SUBJECT_MISMATCH });
  });

  test('cross-role: a code for one participant role cannot accept another', async () => {
    const issued = await issueDoc();
    const result = await verifyDoc(issued, { subject: docSubject({ participantRole: 'witness_1' }) });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.ROLE_MISMATCH });
  });

  test('cross-template-version: a code for one version cannot accept another', async () => {
    const issued = await issueDoc();
    const result = await verifyDoc(issued, { subject: docSubject({ templateVersion: 'v2' }) });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.VERSION_MISMATCH });
  });

  test('cross-document-hash: a one-byte content change is rejected', async () => {
    const issued = await issueDoc();
    const result = await verifyDoc(issued, { subject: docSubject({ documentHash: HASH_B }) });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.DOCUMENT_HASH_MISMATCH });
  });

  test('cross-member on a document challenge is rejected before consumption', async () => {
    const issued = await issueDoc();
    const result = await verifyDoc(issued, { expectedMemberId: MEMBER_B });
    expect(result).toMatchObject({ ok: false, code: OTP_CHALLENGE_CODES.MEMBER_MISMATCH });
    expect(fakeDb.store.get(issued.challengeId).consumed_at).toBeNull();
  });
});

// ─── phone normalization ────────────────────────────────────────────────────

describe('normalizeToE164', () => {
  test('normalizes Saudi and Kuwait local formats and rejects junk', () => {
    expect(normalizeToE164('0555000111')).toBe('+966555000111');
    expect(normalizeToE164('555000111')).toBe('+966555000111');
    expect(normalizeToE164('+966555000111')).toBe('+966555000111');
    expect(normalizeToE164('51234567')).toBe('+96551234567'); // Kuwait 8-digit
    expect(normalizeToE164('abc')).toBeNull();
    expect(normalizeToE164('')).toBeNull();
    expect(normalizeToE164(null)).toBeNull();
  });
});

describe('recordChallengeDelivery', () => {
  test('stores provider evidence only and invalidates an undelivered challenge', async () => {
    const challengeId = randomUUID();
    const executeQuery = jest.fn().mockResolvedValue({
      rows: [{ id: challengeId, provider_status: 'failed', invalidated_at: new Date() }],
    });
    const result = await recordChallengeDelivery({
      challengeId,
      success: false,
      providerMessageId: null,
      providerStatus: 'provider timeout!',
    }, {
      executeQuery,
      now: new Date('2026-08-30T10:00:00.000Z'),
    });
    expect(result.id).toBe(challengeId);
    const [sql, params] = executeQuery.mock.calls[0];
    expect(sql).toContain("invalidated_reason = CASE WHEN $4 = false");
    expect(params).toEqual([
      challengeId,
      null,
      'provider_timeout_',
      false,
      new Date('2026-08-30T10:00:00.000Z'),
    ]);
    expect(JSON.stringify(params)).not.toMatch(/\b\d{6}\b/);
  });
});

// ─── readiness probe ────────────────────────────────────────────────────────

describe('getChallengeStoreReadiness — fail-closed, cached, single-flight', () => {
  const readyRow = {
    table_ready: true, columns_ready: true, active_index_ready: true, subject_constraint_ready: true,
  };

  test('reports ready only when table, columns, active index and constraint all exist', async () => {
    const executeQuery = jest.fn().mockResolvedValue({ rows: [readyRow] });
    const result = await getChallengeStoreReadiness({ executeQuery, now: 1_000 });
    expect(result).toMatchObject({ ready: true, code: null });

    const [sql, params] = executeQuery.mock.calls[0];
    expect(sql).toContain("to_regclass('public.otp_challenges')");
    expect(sql).toContain('i.indisunique');
    expect(sql).toContain('i.indpred IS NOT NULL');
    expect(params).toEqual([
      expect.any(Number),
      expect.arrayContaining(['otp_hash', 'scope_key', 'purpose', 'expires_at', 'consumed_at', 'invalidated_at']),
      'uq_otp_challenges_active_scope',
      'otp_challenges_subject_binding_check',
    ]);
  });

  test('fails closed with a sanitized reason when the schema has drifted', async () => {
    const executeQuery = jest.fn().mockResolvedValue({
      rows: [{ ...readyRow, active_index_ready: false }],
    });
    const result = await getChallengeStoreReadiness({ executeQuery, now: 1_000 });
    expect(result).toEqual({
      ready: false,
      code: 'OTP_CHALLENGE_STORE_NOT_READY',
      checked_at: expect.any(String),
    });
  });

  test('fails closed (never throws) when the probe query errors', async () => {
    const executeQuery = jest.fn().mockRejectedValue(new Error('relation does not exist'));
    const result = await getChallengeStoreReadiness({ executeQuery, now: 1_000 });
    expect(result).toMatchObject({ ready: false, code: 'OTP_CHALLENGE_STORE_NOT_READY' });
  });

  test('serves a bounded cache and refreshes after the TTL', async () => {
    const executeQuery = jest.fn().mockResolvedValue({ rows: [readyRow] });
    await getChallengeStoreReadiness({ executeQuery, now: 1_000 });
    await getChallengeStoreReadiness({ executeQuery, now: 30_000 }); // within TTL → cached
    expect(executeQuery).toHaveBeenCalledTimes(1);

    await getChallengeStoreReadiness({ executeQuery, now: 1_000 + 61_000 }); // past TTL → refresh
    expect(executeQuery).toHaveBeenCalledTimes(2);
  });

  test('coalesces concurrent probes into a single query (single-flight)', async () => {
    let resolveProbe;
    const executeQuery = jest.fn(() => new Promise((resolve) => { resolveProbe = resolve; }));
    const a = getChallengeStoreReadiness({ executeQuery, forceRefresh: true, now: 1_000 });
    const b = getChallengeStoreReadiness({ executeQuery, now: 1_000 });
    resolveProbe({ rows: [readyRow] });
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra).toMatchObject({ ready: true });
    expect(rb).toMatchObject({ ready: true });
    expect(executeQuery).toHaveBeenCalledTimes(1);
  });
});
