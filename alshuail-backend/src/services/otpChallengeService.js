/**
 * Canonical OTP challenge service (persistence + verification foundation).
 *
 * This is the single, hashed, single-use OTP store that a later batch will wire
 * to SMS delivery and to controllers. It deliberately exposes NO route and
 * sends NOTHING: it only issues (persist a hashed challenge, returning the
 * plaintext transiently to its caller) and verifies (atomically consume once).
 *
 * Security contract:
 *   • The plaintext code exists ONLY in memory, is returned to the immediate
 *     caller for delivery, and is NEVER persisted or logged. Only its bcrypt
 *     hash is stored (bcryptjs — the same primitive as password_reset_tokens).
 *   • Purposes are allow-listed. login / password_reset carry no document
 *     subject; document_acceptance MUST carry instance id, participant role,
 *     template version and a SHA-256 document hash. Both the service and the DB
 *     CHECK constraint enforce this boundary.
 *   • At most one ACTIVE challenge exists per logical scope. Issuing a
 *     replacement invalidates the prior active challenge atomically, serialized
 *     by a per-scope advisory lock and backstopped by a partial UNIQUE index.
 *   • Verification is atomic (SELECT ... FOR UPDATE), binds the challenge to the
 *     expected purpose/phone/subject/role/version/hash, rejects
 *     expired/consumed/invalidated/cross-scope use, increments attempts,
 *     invalidates at the maximum, and consumes exactly once on success. Replay
 *     and concurrent verification can never both succeed.
 *   • Errors and logs never reveal the code, its hash, the full phone, account
 *     existence, or any identity data — only sanitized machine codes.
 *
 * Conventions reused: query/getClient from ./database.js, generateSecureOTP from
 * utils/secureOtp.js, and the bounded-cache / single-flight / fail-closed
 * readiness probe shape from moyasarService.js.
 */

import bcrypt from 'bcryptjs';
import { getClient, query } from './database.js';
import { generateSecureOTP } from '../utils/secureOtp.js';
import { log } from '../utils/logger.js';

// ─── constants ──────────────────────────────────────────────────────────────

export const OTP_PURPOSE = Object.freeze({
  LOGIN: 'login',
  PASSWORD_RESET: 'password_reset',
  DOCUMENT_ACCEPTANCE: 'document_acceptance',
});

const ALLOWED_PURPOSES = Object.freeze(new Set(Object.values(OTP_PURPOSE)));

/**
 * Sanitized, stable machine codes. These are the ONLY things surfaced to a
 * caller: never the code, its hash, the phone, or whether an account exists.
 */
export const OTP_CHALLENGE_CODES = Object.freeze({
  VERIFIED: 'VERIFIED',
  NOT_FOUND: 'NOT_FOUND',
  WRONG_CODE: 'WRONG_CODE',
  EXPIRED: 'EXPIRED',
  CONSUMED: 'CONSUMED',
  INVALIDATED: 'INVALIDATED',
  MAX_ATTEMPTS: 'MAX_ATTEMPTS',
  PURPOSE_MISMATCH: 'PURPOSE_MISMATCH',
  PHONE_MISMATCH: 'PHONE_MISMATCH',
  MEMBER_MISMATCH: 'MEMBER_MISMATCH',
  SUBJECT_MISMATCH: 'SUBJECT_MISMATCH',
  ROLE_MISMATCH: 'ROLE_MISMATCH',
  VERSION_MISMATCH: 'VERSION_MISMATCH',
  DOCUMENT_HASH_MISMATCH: 'DOCUMENT_HASH_MISMATCH',
  // Caller-side misuse (throws, not verification outcomes):
  INVALID_PURPOSE: 'INVALID_PURPOSE',
  INVALID_PHONE: 'INVALID_PHONE',
  INVALID_CHALLENGE_ID: 'INVALID_CHALLENGE_ID',
  INVALID_MEMBER_ID: 'INVALID_MEMBER_ID',
  INVALID_SUBJECT_BINDING: 'INVALID_SUBJECT_BINDING',
  INVALID_REQUEST: 'INVALID_REQUEST',
  CHALLENGE_CONFLICT: 'CHALLENGE_CONFLICT',
});

const OTP_LENGTH = 6;
const BCRYPT_ROUNDS = 10;
const DEFAULT_TTL_SECONDS = 5 * 60;
const MAX_TTL_SECONDS = 60 * 60;
const DEFAULT_MAX_ATTEMPTS = 5;
const MAX_MAX_ATTEMPTS = 10;
const SHA256_HEX = /^[0-9a-f]{64}$/;
// Accept any RFC-4122-shaped UUID (8-4-4-4-12 hex). Deliberately not version- or
// variant-locked so it never rejects a legitimate pre-existing member id, while
// still stopping malformed input before it reaches a PostgreSQL uuid cast.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CHALLENGE_STORE_READINESS_TTL_MS = 60_000;
const CHALLENGE_STORE_NOT_READY_CODE = 'OTP_CHALLENGE_STORE_NOT_READY';
const REQUIRED_CHALLENGE_COLUMNS = Object.freeze([
  'id', 'member_id', 'phone_e164', 'purpose',
  'subject_type', 'subject_id', 'participant_role', 'template_version', 'document_hash',
  'scope_key', 'otp_hash', 'expires_at', 'attempts', 'max_attempts',
  'consumed_at', 'invalidated_at', 'provider_message_id', 'created_at',
]);
const REQUIRED_ACTIVE_SCOPE_INDEX = 'uq_otp_challenges_active_scope';
const REQUIRED_SUBJECT_BINDING_CONSTRAINT = 'otp_challenges_subject_binding_check';

// ─── errors / helpers ─────────────────────────────────────────────────────────

/** Build a sanitized error carrying only a machine code — never sensitive data. */
function challengeError(code) {
  const error = new Error(`OTP challenge rejected: ${code}`);
  error.code = code;
  error.isOtpChallengeError = true;
  return error;
}

function fail(code, extra = {}) {
  return Object.freeze({ ok: false, code, ...extra });
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

/**
 * Validate an id at the service boundary and return its canonical trimmed form,
 * or throw the given sanitized code. This keeps a raw PostgreSQL cast error
 * ("invalid input syntax for type uuid") from ever becoming the normal contract.
 */
function requireUuid(value, code) {
  if (!isUuid(value)) {
    throw challengeError(code);
  }
  return value.trim();
}

function toDate(value) {
  if (value instanceof Date) { return value; }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_REQUEST);
  }
  return parsed;
}

function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) { return fallback; }
  return Math.min(max, Math.max(min, parsed));
}

async function safeRollback(client) {
  try {
    await client.query('ROLLBACK');
  } catch (error) {
    log.error('[otpChallenge] rollback failed', { error: error.message });
  }
}

/**
 * Normalize a raw phone to E.164 (`+` + country digits). Mirrors the Saudi /
 * Kuwait heuristics already used by the WhatsApp/password flows, but yields a
 * true E.164 string. Returns null when it cannot produce a valid E.164, so the
 * caller fails closed rather than persisting a malformed number.
 */
export function normalizeToE164(phone) {
  if (phone === null || phone === undefined) { return null; }
  const raw = String(phone).trim();
  if (!raw) { return null; }

  // Drop spacing/formatting and any leading '+'; we re-add a single '+' below.
  let digits = raw.replace(/[\s\-()+]/g, '');
  if (!/^\d+$/.test(digits) || digits.length === 0) { return null; }

  if (/^05\d{8}$/.test(digits)) {
    digits = `966${digits.slice(1)}`;          // Saudi 05XXXXXXXX
  } else if (/^5\d{8}$/.test(digits)) {
    digits = `966${digits}`;                    // Saudi 5XXXXXXXX
  } else if (/^[569]\d{7}$/.test(digits)) {
    digits = `965${digits}`;                    // Kuwait 8-digit local
  }
  // Otherwise assume the number already carries its country code.

  const e164 = `+${digits}`;
  return /^\+[1-9]\d{6,14}$/.test(e164) ? e164 : null;
}

function normalizePurpose(purpose) {
  if (!ALLOWED_PURPOSES.has(purpose)) {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_PURPOSE);
  }
  return purpose;
}

const EMPTY_BINDING = Object.freeze({
  subjectType: null,
  subjectId: null,
  participantRole: null,
  templateVersion: null,
  documentHash: null,
});

/**
 * Validate and normalize the subject binding against the purpose boundary.
 * Throws INVALID_SUBJECT_BINDING when a login/password_reset call carries a
 * subject, or when a document_acceptance call is missing any required field or
 * supplies a non-SHA-256 document hash.
 */
function normalizeSubjectBinding(purpose, subject) {
  const hasSubject = subject !== null && subject !== undefined
    && (isNonEmptyString(subject.subjectType) || isNonEmptyString(subject.subjectId)
      || isNonEmptyString(subject.participantRole) || isNonEmptyString(subject.templateVersion)
      || isNonEmptyString(subject.documentHash));

  if (purpose !== OTP_PURPOSE.DOCUMENT_ACCEPTANCE) {
    if (hasSubject) {
      throw challengeError(OTP_CHALLENGE_CODES.INVALID_SUBJECT_BINDING);
    }
    return EMPTY_BINDING;
  }

  if (!subject
    || !isNonEmptyString(subject.subjectType)
    || !isNonEmptyString(subject.subjectId)
    || !isNonEmptyString(subject.participantRole)
    || !isNonEmptyString(subject.templateVersion)
    || !isNonEmptyString(subject.documentHash)) {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_SUBJECT_BINDING);
  }
  const documentHash = subject.documentHash.trim().toLowerCase();
  if (!SHA256_HEX.test(documentHash)) {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_SUBJECT_BINDING);
  }
  // The document subject id is a legal-document instance UUID; reject malformed
  // input here rather than letting the uuid cast fail deep inside a transaction.
  const subjectId = requireUuid(subject.subjectId, OTP_CHALLENGE_CODES.INVALID_SUBJECT_BINDING);
  return Object.freeze({
    subjectType: subject.subjectType.trim(),
    subjectId,
    participantRole: subject.participantRole.trim(),
    templateVersion: subject.templateVersion.trim(),
    documentHash,
  });
}

// ─── issue ────────────────────────────────────────────────────────────────────

/**
 * Issue a fresh challenge for a logical scope, atomically invalidating any prior
 * active challenge for the same scope. The returned `otp` is TRANSIENT plaintext
 * for the delivery caller only — never persist or log it.
 *
 * @param {{
 *   purpose: string,
 *   phone: string,
 *   memberId?: string|null,
 *   subject?: object|null,
 *   ttlSeconds?: number,
 *   maxAttempts?: number,
 *   now?: Date|number|string,
 * }} params
 * @returns {Promise<{ challengeId: string, otp: string, purpose: string,
 *   phoneE164: string, expiresAt: Date, maxAttempts: number }>}
 */
export async function issueChallenge({
  purpose,
  phone,
  memberId = null,
  subject = null,
  ttlSeconds = DEFAULT_TTL_SECONDS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  now = new Date(),
} = {}) {
  const normalizedPurpose = normalizePurpose(purpose);
  const phoneE164 = normalizeToE164(phone);
  if (!phoneE164) {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_PHONE);
  }
  // A bound member is optional (NULL is a valid anti-enumeration decoy), but a
  // supplied member id must be a well-formed UUID.
  const boundMemberId = memberId === null || memberId === undefined
    ? null
    : requireUuid(memberId, OTP_CHALLENGE_CODES.INVALID_MEMBER_ID);
  const binding = normalizeSubjectBinding(normalizedPurpose, subject);
  const ttl = clampInt(ttlSeconds, 1, MAX_TTL_SECONDS, DEFAULT_TTL_SECONDS);
  const attemptsCap = clampInt(maxAttempts, 1, MAX_MAX_ATTEMPTS, DEFAULT_MAX_ATTEMPTS);

  // Cryptographically secure plaintext; kept only in memory for delivery.
  const otp = generateSecureOTP(OTP_LENGTH);
  const otpHash = await bcrypt.hash(otp, BCRYPT_ROUNDS);
  const issuedAt = toDate(now);
  const expiresAt = new Date(issuedAt.getTime() + ttl * 1000);

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Serialize issuance for this exact scope so "invalidate prior then insert"
    // is atomic and the partial unique active index cannot trip under a race.
    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtextextended(
           $1 || '|' || $2 || '|' || COALESCE($3, '') || '|'
             || COALESCE($4::text, '') || '|' || COALESCE($5, ''),
           0
         )
       )`,
      [phoneE164, normalizedPurpose, binding.subjectType, binding.subjectId, binding.participantRole],
    );

    await client.query(
      `UPDATE public.otp_challenges
          SET invalidated_at = $6, invalidated_reason = 'superseded'
        WHERE phone_e164 = $1
          AND purpose = $2
          AND subject_type IS NOT DISTINCT FROM $3
          AND subject_id IS NOT DISTINCT FROM $4
          AND participant_role IS NOT DISTINCT FROM $5
          AND consumed_at IS NULL
          AND invalidated_at IS NULL`,
      [phoneE164, normalizedPurpose, binding.subjectType, binding.subjectId, binding.participantRole, issuedAt],
    );

    const { rows } = await client.query(
      `INSERT INTO public.otp_challenges (
         member_id, phone_e164, purpose,
         subject_type, subject_id, participant_role, template_version, document_hash,
         otp_hash, expires_at, attempts, max_attempts, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, $11, $12)
       RETURNING id, expires_at, max_attempts`,
      [
        boundMemberId, phoneE164, normalizedPurpose,
        binding.subjectType, binding.subjectId, binding.participantRole,
        binding.templateVersion, binding.documentHash,
        otpHash, expiresAt, attemptsCap, issuedAt,
      ],
    );

    await client.query('COMMIT');
    const inserted = rows[0];
    // No phone, no code, no hash in logs.
    log.debug('[otpChallenge] issued', { challengeId: inserted.id, purpose: normalizedPurpose });

    return {
      challengeId: inserted.id,
      otp,
      purpose: normalizedPurpose,
      phoneE164,
      expiresAt: inserted.expires_at,
      maxAttempts: inserted.max_attempts,
    };
  } catch (error) {
    await safeRollback(client);
    if (error && error.code === '23505') {
      // Backstop: the partial unique index caught a concurrent active challenge.
      throw challengeError(OTP_CHALLENGE_CODES.CHALLENGE_CONFLICT);
    }
    throw error;
  } finally {
    client.release();
  }
}

// ─── verify ────────────────────────────────────────────────────────────────────

/**
 * Atomically verify a submitted code against a specific challenge. Binds the
 * challenge to the expected purpose/phone/member/subject/role/version/hash; a
 * mismatch rejects WITHOUT consuming or burning an attempt. A
 * wrong-but-correctly-bound code increments attempts and invalidates at the
 * maximum. A correct code is consumed exactly once; replay and concurrent
 * verification cannot both succeed.
 *
 * Expected-member contract (see bindChallenge):
 *   • document_acceptance REQUIRES a non-null `expectedMemberId` (the future
 *     authenticated controller's member) that must exactly match the challenge's
 *     bound member.
 *   • login / password_reset treat `expectedMemberId` as optional to preserve
 *     anti-enumeration for decoy issuance, but when one is supplied a challenge
 *     bound to a different (or NULL/decoy) member can never verify as that member.
 *
 * @param {{
 *   challengeId: string,
 *   code: string,
 *   expectedPurpose: string,
 *   phone?: string|null,
 *   expectedMemberId?: string|null,
 *   subject?: object|null,
 *   now?: Date|number|string,
 * }} params
 * @returns {Promise<{ ok: true, code: 'VERIFIED', challenge: object }
 *   | { ok: false, code: string, remainingAttempts?: number }>}
 */
export async function verifyChallenge({
  challengeId,
  code,
  expectedPurpose,
  phone = null,
  expectedMemberId = null,
  subject = null,
  now = new Date(),
} = {}) {
  // Reject a malformed challenge id at the boundary instead of surfacing a raw
  // uuid cast error.
  const normalizedChallengeId = requireUuid(challengeId, OTP_CHALLENGE_CODES.INVALID_CHALLENGE_ID);
  const normalizedPurpose = normalizePurpose(expectedPurpose);
  const submitted = String(code === null || code === undefined ? '' : code).trim();
  if (!submitted) {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_REQUEST);
  }
  const expectedPhone = phone === null || phone === undefined ? null : normalizeToE164(phone);
  if (phone !== null && phone !== undefined && !expectedPhone) {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_PHONE);
  }
  // document_acceptance must bind to an authenticated member; the other purposes
  // bind only when the caller supplies one. Either way a supplied id must be a
  // well-formed UUID.
  let expectedMember;
  if (normalizedPurpose === OTP_PURPOSE.DOCUMENT_ACCEPTANCE) {
    expectedMember = requireUuid(expectedMemberId, OTP_CHALLENGE_CODES.INVALID_MEMBER_ID);
  } else if (expectedMemberId === null || expectedMemberId === undefined) {
    expectedMember = null;
  } else {
    expectedMember = requireUuid(expectedMemberId, OTP_CHALLENGE_CODES.INVALID_MEMBER_ID);
  }
  const expectedBinding = normalizeSubjectBinding(normalizedPurpose, subject);
  const at = toDate(now);

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT id, member_id, phone_e164, purpose,
              subject_type, subject_id, participant_role, template_version, document_hash,
              otp_hash, expires_at, attempts, max_attempts, consumed_at, invalidated_at
         FROM public.otp_challenges
        WHERE id = $1
        FOR UPDATE`,
      [normalizedChallengeId],
    );

    if (rows.length === 0) {
      await client.query('COMMIT');
      return fail(OTP_CHALLENGE_CODES.NOT_FOUND);
    }
    const ch = rows[0];

    // Scope binding is checked BEFORE any state change: a mismatch means the
    // caller is verifying the wrong challenge and must never consume it or spend
    // an attempt against it.
    const bindingFailure = bindChallenge(ch, {
      purpose: normalizedPurpose,
      phoneE164: expectedPhone,
      memberId: expectedMember,
      requireMember: normalizedPurpose === OTP_PURPOSE.DOCUMENT_ACCEPTANCE,
      binding: expectedBinding,
    });
    if (bindingFailure) {
      await client.query('COMMIT');
      return fail(bindingFailure);
    }

    if (ch.consumed_at) {
      await client.query('COMMIT');
      return fail(OTP_CHALLENGE_CODES.CONSUMED);
    }
    if (ch.invalidated_at) {
      await client.query('COMMIT');
      return fail(OTP_CHALLENGE_CODES.INVALIDATED);
    }
    if (toDate(ch.expires_at).getTime() <= at.getTime()) {
      await client.query(
        `UPDATE public.otp_challenges
            SET invalidated_at = $2, invalidated_reason = 'expired'
          WHERE id = $1 AND invalidated_at IS NULL AND consumed_at IS NULL`,
        [ch.id, at],
      );
      await client.query('COMMIT');
      return fail(OTP_CHALLENGE_CODES.EXPIRED);
    }

    const matches = await bcrypt.compare(submitted, ch.otp_hash);
    if (!matches) {
      const nextAttempts = Number(ch.attempts) + 1;
      const exhausted = nextAttempts >= Number(ch.max_attempts);
      await client.query(
        `UPDATE public.otp_challenges
            SET attempts = $2,
                invalidated_at = CASE WHEN $3 THEN $4 ELSE invalidated_at END,
                invalidated_reason = CASE WHEN $3 THEN 'max_attempts' ELSE invalidated_reason END
          WHERE id = $1`,
        [ch.id, nextAttempts, exhausted, at],
      );
      await client.query('COMMIT');
      log.debug('[otpChallenge] wrong code', {
        challengeId: ch.id, purpose: ch.purpose, exhausted,
      });
      return fail(exhausted ? OTP_CHALLENGE_CODES.MAX_ATTEMPTS : OTP_CHALLENGE_CODES.WRONG_CODE, {
        remainingAttempts: Math.max(0, Number(ch.max_attempts) - nextAttempts),
      });
    }

    // Correct code — consume exactly once. The guarded WHERE plus the row lock
    // means a replay or a concurrent verifier can never also succeed.
    const consumed = await client.query(
      `UPDATE public.otp_challenges
          SET consumed_at = $2
        WHERE id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL
        RETURNING id`,
      [ch.id, at],
    );
    if (consumed.rows.length === 0) {
      await client.query('COMMIT');
      return fail(OTP_CHALLENGE_CODES.CONSUMED);
    }

    await client.query('COMMIT');
    log.debug('[otpChallenge] verified', { challengeId: ch.id, purpose: ch.purpose });

    return Object.freeze({
      ok: true,
      code: OTP_CHALLENGE_CODES.VERIFIED,
      challenge: Object.freeze({
        id: ch.id,
        purpose: ch.purpose,
        memberId: ch.member_id,
        phoneE164: ch.phone_e164,
        subject: normalizedPurpose === OTP_PURPOSE.DOCUMENT_ACCEPTANCE
          ? Object.freeze({
            subjectType: ch.subject_type,
            subjectId: ch.subject_id,
            participantRole: ch.participant_role,
            templateVersion: ch.template_version,
            documentHash: ch.document_hash,
          })
          : null,
      }),
    });
  } catch (error) {
    await safeRollback(client);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Verify and consume a document-acceptance challenge inside a caller-owned
 * PostgreSQL transaction.
 *
 * This deliberately supports document acceptance only. The legal-document
 * service holds the instance/participant locks, calls this helper with the same
 * transaction client, and inserts the append-only acceptance before committing.
 * Therefore consuming the OTP and recording the legal acceptance are one atomic
 * unit: neither can succeed without the other.
 *
 * The caller is responsible for BEGIN/COMMIT/ROLLBACK. This helper never commits
 * and never exposes the plaintext code or stored hash.
 */
export async function verifyDocumentChallengeInTransaction({
  client,
  challengeId,
  code,
  phone,
  expectedMemberId,
  subject,
  now = new Date(),
} = {}) {
  if (!client || typeof client.query !== 'function') {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_REQUEST);
  }

  const normalizedChallengeId = requireUuid(
    challengeId,
    OTP_CHALLENGE_CODES.INVALID_CHALLENGE_ID,
  );
  const submitted = String(code === null || code === undefined ? '' : code).trim();
  if (!submitted) {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_REQUEST);
  }
  const expectedPhone = normalizeToE164(phone);
  if (!expectedPhone) {
    throw challengeError(OTP_CHALLENGE_CODES.INVALID_PHONE);
  }
  const expectedMember = requireUuid(
    expectedMemberId,
    OTP_CHALLENGE_CODES.INVALID_MEMBER_ID,
  );
  const expectedBinding = normalizeSubjectBinding(
    OTP_PURPOSE.DOCUMENT_ACCEPTANCE,
    subject,
  );
  const at = toDate(now);

  const { rows } = await client.query(
    `SELECT id, member_id, phone_e164, purpose,
            subject_type, subject_id, participant_role, template_version, document_hash,
            otp_hash, expires_at, attempts, max_attempts, consumed_at, invalidated_at
       FROM public.otp_challenges
      WHERE id = $1
      FOR UPDATE`,
    [normalizedChallengeId],
  );
  if (rows.length === 0) {
    return fail(OTP_CHALLENGE_CODES.NOT_FOUND);
  }
  const challenge = rows[0];
  const bindingFailure = bindChallenge(challenge, {
    purpose: OTP_PURPOSE.DOCUMENT_ACCEPTANCE,
    phoneE164: expectedPhone,
    memberId: expectedMember,
    requireMember: true,
    binding: expectedBinding,
  });
  if (bindingFailure) {
    return fail(bindingFailure);
  }
  if (challenge.consumed_at) {
    return fail(OTP_CHALLENGE_CODES.CONSUMED);
  }
  if (challenge.invalidated_at) {
    return fail(OTP_CHALLENGE_CODES.INVALIDATED);
  }
  if (toDate(challenge.expires_at).getTime() <= at.getTime()) {
    await client.query(
      `UPDATE public.otp_challenges
          SET invalidated_at = $2, invalidated_reason = 'expired'
        WHERE id = $1 AND invalidated_at IS NULL AND consumed_at IS NULL`,
      [challenge.id, at],
    );
    return fail(OTP_CHALLENGE_CODES.EXPIRED);
  }

  const matches = await bcrypt.compare(submitted, challenge.otp_hash);
  if (!matches) {
    const nextAttempts = Number(challenge.attempts) + 1;
    const exhausted = nextAttempts >= Number(challenge.max_attempts);
    await client.query(
      `UPDATE public.otp_challenges
          SET attempts = $2,
              invalidated_at = CASE WHEN $3 THEN $4 ELSE invalidated_at END,
              invalidated_reason = CASE WHEN $3 THEN 'max_attempts' ELSE invalidated_reason END
        WHERE id = $1`,
      [challenge.id, nextAttempts, exhausted, at],
    );
    return fail(
      exhausted ? OTP_CHALLENGE_CODES.MAX_ATTEMPTS : OTP_CHALLENGE_CODES.WRONG_CODE,
      { remainingAttempts: Math.max(0, Number(challenge.max_attempts) - nextAttempts) },
    );
  }

  const consumed = await client.query(
    `UPDATE public.otp_challenges
        SET consumed_at = $2
      WHERE id = $1 AND consumed_at IS NULL AND invalidated_at IS NULL
      RETURNING id`,
    [challenge.id, at],
  );
  if (consumed.rows.length === 0) {
    return fail(OTP_CHALLENGE_CODES.CONSUMED);
  }

  return Object.freeze({
    ok: true,
    code: OTP_CHALLENGE_CODES.VERIFIED,
    challenge: Object.freeze({
      id: challenge.id,
      purpose: challenge.purpose,
      memberId: challenge.member_id,
      phoneE164: challenge.phone_e164,
      subject: Object.freeze({
        subjectType: challenge.subject_type,
        subjectId: challenge.subject_id,
        participantRole: challenge.participant_role,
        templateVersion: challenge.template_version,
        documentHash: challenge.document_hash,
      }),
    }),
  });
}

/**
 * Return the first scope-binding failure code, or null when the stored challenge
 * matches every expected dimension. document_acceptance additionally binds the
 * member and the subject/role/version/document-hash so a login code can never
 * accept a document, and a code for one document/role/member can never accept
 * another.
 *
 * Member binding: when `requireMember` is set the challenge MUST be bound to a
 * member equal to `expected.memberId`. Otherwise, a supplied `expected.memberId`
 * is still enforced (a challenge bound to a different or NULL/decoy member is
 * rejected), while omitting it preserves anti-enumeration for decoy issuance.
 */
function bindChallenge(ch, expected) {
  if (ch.purpose !== expected.purpose) {
    return OTP_CHALLENGE_CODES.PURPOSE_MISMATCH;
  }
  if (expected.phoneE164 !== null && ch.phone_e164 !== expected.phoneE164) {
    return OTP_CHALLENGE_CODES.PHONE_MISMATCH;
  }
  if (expected.requireMember || expected.memberId !== null) {
    if (ch.member_id === null || ch.member_id === undefined
      || String(ch.member_id) !== String(expected.memberId)) {
      return OTP_CHALLENGE_CODES.MEMBER_MISMATCH;
    }
  }
  if (expected.purpose === OTP_PURPOSE.DOCUMENT_ACCEPTANCE) {
    const b = expected.binding;
    if (ch.subject_type !== b.subjectType
      || String(ch.subject_id) !== String(b.subjectId)) {
      return OTP_CHALLENGE_CODES.SUBJECT_MISMATCH;
    }
    if (ch.participant_role !== b.participantRole) {
      return OTP_CHALLENGE_CODES.ROLE_MISMATCH;
    }
    if (ch.template_version !== b.templateVersion) {
      return OTP_CHALLENGE_CODES.VERSION_MISMATCH;
    }
    if (String(ch.document_hash).toLowerCase() !== b.documentHash) {
      return OTP_CHALLENGE_CODES.DOCUMENT_HASH_MISMATCH;
    }
  }
  return null;
}

// ─── operational readiness probe ───────────────────────────────────────────────

let challengeStoreReadinessCache = null;
let challengeStoreReadinessRefresh = null;

/**
 * Fail-closed capability probe for the canonical challenge store. Verifies the
 * table, its required columns, the partial UNIQUE active-scope index and the
 * purpose/subject boundary constraint all exist. Returns ONLY a boolean plus a
 * sanitized reason code (never schema internals or secrets), and caches the
 * result for a bounded TTL with single-flight refresh, mirroring the gateway
 * operational readiness probe.
 *
 * A later batch feeds `.ready` into rolloutReadiness.getOtpOverSmsReadiness as
 * `challengeStoreReady`.
 *
 * @param {{ forceRefresh?: boolean, executeQuery?: Function, now?: number }} [options]
 * @returns {Promise<{ ready: boolean, code: string|null, checked_at: string }>}
 */
export const getChallengeStoreReadiness = async ({
  forceRefresh = false,
  executeQuery = null,
  now = Date.now(),
} = {}) => {
  const nowMs = Number(now);
  const cacheAgeMs = challengeStoreReadinessCache
    ? nowMs - challengeStoreReadinessCache.checkedAtMs
    : null;
  if (
    !forceRefresh
    && challengeStoreReadinessCache
    && Number.isFinite(nowMs)
    && cacheAgeMs >= 0
    && cacheAgeMs < CHALLENGE_STORE_READINESS_TTL_MS
  ) {
    return challengeStoreReadinessCache.result;
  }
  if (challengeStoreReadinessRefresh) {
    return challengeStoreReadinessRefresh;
  }

  const refresh = (async () => {
    let result;
    try {
      const runQuery = executeQuery || (await import('./database.js')).query;
      const { rows } = await runQuery(
        `SELECT
           to_regclass('public.otp_challenges') IS NOT NULL AS table_ready,
           (
             SELECT COUNT(*) = $1::int
               FROM pg_attribute a
              WHERE a.attrelid = to_regclass('public.otp_challenges')
                AND a.attname = ANY($2::text[])
                AND a.attnum > 0
                AND NOT a.attisdropped
           ) AS columns_ready,
           (
             SELECT COUNT(*) = 1
               FROM pg_index i
               JOIN pg_class idx ON idx.oid = i.indexrelid
              WHERE idx.relname = $3
                AND i.indisunique
                AND i.indpred IS NOT NULL
                AND i.indrelid = to_regclass('public.otp_challenges')
           ) AS active_index_ready,
           (
             SELECT COUNT(*) = 1
               FROM pg_constraint c
              WHERE c.conname = $4
                AND c.conrelid = to_regclass('public.otp_challenges')
                AND c.contype = 'c'
           ) AS subject_constraint_ready`,
        [
          REQUIRED_CHALLENGE_COLUMNS.length,
          REQUIRED_CHALLENGE_COLUMNS,
          REQUIRED_ACTIVE_SCOPE_INDEX,
          REQUIRED_SUBJECT_BINDING_CONSTRAINT,
        ],
      );
      const probe = rows[0] || {};
      const ready = probe.table_ready === true
        && probe.columns_ready === true
        && probe.active_index_ready === true
        && probe.subject_constraint_ready === true;
      result = {
        ready,
        code: ready ? null : CHALLENGE_STORE_NOT_READY_CODE,
        checked_at: new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString(),
      };
    } catch {
      // Fail closed; never surface the underlying error detail.
      result = {
        ready: false,
        code: CHALLENGE_STORE_NOT_READY_CODE,
        checked_at: new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString(),
      };
    }

    challengeStoreReadinessCache = {
      checkedAtMs: Number.isFinite(nowMs) ? nowMs : Date.now(),
      result,
    };
    return result;
  })();

  challengeStoreReadinessRefresh = refresh;
  try {
    return await refresh;
  } finally {
    if (challengeStoreReadinessRefresh === refresh) {
      challengeStoreReadinessRefresh = null;
    }
  }
};

export const resetChallengeStoreReadinessCache = () => {
  challengeStoreReadinessCache = null;
  challengeStoreReadinessRefresh = null;
};

/**
 * Persist only non-secret provider delivery evidence. A failed delivery
 * invalidates the challenge so an undelivered code can never be accepted.
 */
export async function recordChallengeDelivery({
  challengeId,
  success,
  providerMessageId = null,
  providerStatus = null,
} = {}, { executeQuery = query, now = new Date() } = {}) {
  const id = requireUuid(challengeId, OTP_CHALLENGE_CODES.INVALID_CHALLENGE_ID);
  const messageId = providerMessageId === null || providerMessageId === undefined
    ? null
    : String(providerMessageId).trim().slice(0, 128) || null;
  const status = String(providerStatus || (success ? 'accepted' : 'failed'))
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 30);
  const at = toDate(now);
  const { rows } = await executeQuery(
    `UPDATE public.otp_challenges
        SET provider_message_id = $2,
            provider_status = $3,
            invalidated_at = CASE WHEN $4 = false THEN COALESCE(invalidated_at, $5) ELSE invalidated_at END,
            invalidated_reason = CASE WHEN $4 = false THEN COALESCE(invalidated_reason, 'delivery_failed') ELSE invalidated_reason END
      WHERE id = $1
        AND consumed_at IS NULL
      RETURNING id, provider_status, invalidated_at`,
    [id, messageId, status, success === true, at],
  );
  return rows[0] || null;
}

export default {
  OTP_PURPOSE,
  OTP_CHALLENGE_CODES,
  normalizeToE164,
  issueChallenge,
  verifyChallenge,
  verifyDocumentChallengeInTransaction,
  getChallengeStoreReadiness,
  resetChallengeStoreReadinessCache,
  recordChallengeDelivery,
};
