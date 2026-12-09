import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from '@jest/globals';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const migrationPath = path.resolve(
  currentDirectory,
  '../../../migrations/20260830_otp_challenge_store.sql',
);
const migration = fs.readFileSync(migrationPath, 'utf8');

describe('otp challenge store migration', () => {
  test('is transactional, repeat-safe and additive', () => {
    expect(migration.trim().startsWith('--')).toBe(true);
    expect(migration).toMatch(/BEGIN;/);
    expect(migration).toMatch(/COMMIT;/);
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS public\.otp_challenges/);
    // Repeat-safe index creation.
    expect(migration).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_otp_challenges_active_scope/);
    expect(migration).toMatch(/CREATE INDEX IF NOT EXISTS idx_otp_challenges_active_expiry/);
    // Additive only: this batch must not drop, truncate or alter existing objects.
    expect(migration).not.toMatch(/DROP TABLE/i);
    expect(migration).not.toMatch(/TRUNCATE/i);
  });

  test('stores only a hash and structurally forbids persisting plaintext codes', () => {
    expect(migration).toMatch(/otp_hash TEXT NOT NULL/);
    // A bcrypt-shaped hash is required, so a six-digit plaintext code cannot be
    // stored in otp_hash.
    expect(migration).toMatch(/otp_challenges_otp_hash_check/);
    expect(migration).toMatch(/\^\\\$2\[aby\]\\\$\[0-9\]\{2\}\\\$\[\.\/A-Za-z0-9\]\{53\}\$/);
  });

  test('binds a nullable member and a normalized E.164 phone', () => {
    // Nullable member for anti-enumeration decoy issuance; deletion never blocked.
    expect(migration).toMatch(/member_id UUID REFERENCES public\.members\(id\) ON DELETE SET NULL/);
    expect(migration).toMatch(/phone_e164 VARCHAR\(20\) NOT NULL/);
    expect(migration).toMatch(/otp_challenges_phone_e164_check/);
    expect(migration).toMatch(/\^\\\+\[1-9\]\[0-9\]\{6,14\}\$/);
  });

  test('allow-lists exactly the three purposes', () => {
    expect(migration).toMatch(/otp_challenges_purpose_check/);
    expect(migration).toMatch(/purpose IN \('login', 'password_reset', 'document_acceptance'\)/);
  });

  test('enforces the purpose/subject boundary in both directions', () => {
    expect(migration).toMatch(/otp_challenges_subject_binding_check/);
    // login / password_reset carry NO subject binding.
    expect(migration).toMatch(/purpose IN \('login', 'password_reset'\)[\s\S]*?subject_type IS NULL[\s\S]*?subject_id IS NULL[\s\S]*?participant_role IS NULL[\s\S]*?template_version IS NULL[\s\S]*?document_hash IS NULL/);
    // document_acceptance REQUIRES the full binding.
    expect(migration).toMatch(/purpose = 'document_acceptance'[\s\S]*?subject_type IS NOT NULL[\s\S]*?subject_id IS NOT NULL[\s\S]*?participant_role IS NOT NULL[\s\S]*?template_version IS NOT NULL[\s\S]*?document_hash IS NOT NULL/);
    // SHA-256 document hash shape.
    expect(migration).toMatch(/otp_challenges_document_hash_check/);
    expect(migration).toMatch(/\^\[0-9a-f\]\{64\}\$/);
  });

  test('does NOT create a foreign key to the not-yet-existent legal document tables', () => {
    // Inspect the actual subject_id COLUMN DECLARATION line rather than scanning
    // across the file (which would otherwise run into the unrelated member_id
    // REFERENCES clause). The declaration must be a bare UUID column with no FK.
    const subjectIdDeclaration = migration
      .split('\n')
      .find((line) => /^\s*subject_id\s+/.test(line));
    expect(subjectIdDeclaration).toBeDefined();
    expect(subjectIdDeclaration.trim()).toBe('subject_id UUID,');
    expect(subjectIdDeclaration).not.toMatch(/REFERENCES/i);
    // And no FK anywhere targets a legal-document table (which does not exist in
    // this batch), under either spelling.
    expect(migration).not.toMatch(/REFERENCES\s+(public\.)?legal[_-]document/i);
  });

  test('guarantees one active challenge per scope via a column-only partial predicate (no NOW())', () => {
    // Generated dedup identity keeps NULL subject columns from defeating the
    // unique index for login scopes.
    expect(migration).toMatch(/scope_key TEXT GENERATED ALWAYS AS \([\s\S]*?\) STORED/);
    // The partial predicate must be column-only.
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS uq_otp_challenges_active_scope\s+ON public\.otp_challenges \(scope_key\)\s+WHERE consumed_at IS NULL AND invalidated_at IS NULL/,
    );
    // A NOW()-based predicate is explicitly forbidden for the active-scope index.
    const activeIndexBlock = migration.slice(
      migration.indexOf('uq_otp_challenges_active_scope'),
      migration.indexOf('idx_otp_challenges_active_expiry'),
    );
    expect(activeIndexBlock).not.toMatch(/NOW\(\)/i);
  });

  test('tracks attempts, single-use consumption, invalidation and delivery placeholders', () => {
    expect(migration).toMatch(/attempts INTEGER NOT NULL DEFAULT 0/);
    expect(migration).toMatch(/max_attempts INTEGER NOT NULL DEFAULT 5/);
    expect(migration).toMatch(/otp_challenges_attempts_check[\s\S]*?attempts <= max_attempts/);
    expect(migration).toMatch(/consumed_at TIMESTAMPTZ/);
    expect(migration).toMatch(/invalidated_at TIMESTAMPTZ/);
    // Terminal state is consumed XOR invalidated, never both.
    expect(migration).toMatch(/otp_challenges_terminal_state_check[\s\S]*?consumed_at IS NULL OR invalidated_at IS NULL/);
    // Provider fields are placeholders for the future SMS caller.
    expect(migration).toMatch(/provider_message_id VARCHAR\(128\)/);
    expect(migration).toMatch(/provider_status VARCHAR\(30\)/);
    expect(migration).toMatch(/created_at TIMESTAMPTZ NOT NULL DEFAULT NOW\(\)/);
  });

  test('adds review/cleanup indexes for expiry, rate limiting and document lookup', () => {
    expect(migration).toMatch(/CREATE INDEX IF NOT EXISTS idx_otp_challenges_phone_purpose_recent/);
    expect(migration).toMatch(/CREATE INDEX IF NOT EXISTS idx_otp_challenges_member_recent/);
    expect(migration).toMatch(/CREATE INDEX IF NOT EXISTS idx_otp_challenges_subject/);
  });
});
