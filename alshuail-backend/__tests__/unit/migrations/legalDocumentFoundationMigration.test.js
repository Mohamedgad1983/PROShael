import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const migrationPath = fileURLToPath(new URL(
  '../../../migrations/20260903_legal_document_foundation.sql',
  import.meta.url,
));
const sql = readFileSync(migrationPath, 'utf8');

const tableBlock = (tableName, nextMarker) => {
  const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS public.${tableName}`);
  const end = sql.indexOf(nextMarker, start);
  return sql.slice(start, end === -1 ? undefined : end);
};

describe('legal document foundation migration contract', () => {
  test('is additive, transactional, repeat-safe and schema-only', () => {
    expect(sql.trimStart().startsWith('--')).toBe(true);
    expect(sql).toMatch(/BEGIN;[\s\S]+COMMIT;\s*$/);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.legal_document_templates');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.legal_document_instances');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.legal_document_participants');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.legal_document_acceptances');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS');
    expect(sql).not.toMatch(/DROP TABLE|TRUNCATE/i);

    // No legal wording, approved template or source-personal data may become
    // effective merely by applying this schema migration.
    expect(sql).toContain('seeds NO legal text, NO approved template, and NO source-personal data');
    expect(sql).not.toMatch(/INSERT INTO public\.legal_document_templates/i);
    expect(sql).not.toMatch(/national_id|iban|spouse_national_id/i);
  });

  test('creates the exact service-integration columns for every legal table', () => {
    const templates = tableBlock('legal_document_templates', 'CREATE UNIQUE INDEX');
    for (const column of [
      'id UUID', 'template_key VARCHAR', 'document_type VARCHAR', 'version INTEGER',
      'locale VARCHAR', 'title_ar TEXT', 'content_json JSONB',
      'participant_roles_json JSONB', 'content_hash CHAR', 'status VARCHAR',
      'effective_at TIMESTAMPTZ', 'approved_at TIMESTAMPTZ', 'approved_by UUID',
      'retired_at TIMESTAMPTZ', 'created_at TIMESTAMPTZ', 'updated_at TIMESTAMPTZ',
    ]) {
      expect(templates).toContain(column);
    }

    const instances = tableBlock('legal_document_instances', 'CREATE INDEX');
    for (const column of [
      'id UUID', 'document_number VARCHAR', 'template_id UUID', 'template_key VARCHAR',
      'template_version INTEGER', 'template_content_hash CHAR', 'subject_type VARCHAR',
      'subject_id UUID', 'status VARCHAR', 'payload_snapshot JSONB', 'document_hash CHAR',
      'amount NUMERIC', 'currency CHAR', 'amount_words_ar TEXT', 'issued_at TIMESTAMPTZ',
      'completed_at TIMESTAMPTZ', 'final_pdf_path TEXT', 'final_pdf_hash CHAR',
      'final_pdf_size BIGINT', 'supersedes_instance_id UUID', 'retention_until DATE',
      'created_at TIMESTAMPTZ', 'updated_at TIMESTAMPTZ',
    ]) {
      expect(instances).toContain(column);
    }

    const participants = tableBlock('legal_document_participants', 'CREATE INDEX');
    for (const column of [
      'id UUID', 'instance_id UUID', 'member_id UUID', 'role VARCHAR',
      'signing_order INTEGER', 'display_name_snapshot TEXT', 'phone_last4 CHAR',
      'status VARCHAR', 'accepted_at TIMESTAMPTZ', 'created_at TIMESTAMPTZ',
    ]) {
      expect(participants).toContain(column);
    }

    const acceptances = tableBlock('legal_document_acceptances', 'CREATE INDEX');
    for (const column of [
      'id UUID', 'instance_id UUID', 'participant_id UUID', 'member_id UUID',
      'participant_role VARCHAR', 'otp_challenge_id UUID', 'template_version INTEGER',
      'document_hash CHAR', 'accepted_at TIMESTAMPTZ', 'ip_address INET',
      'user_agent_hash CHAR', 'method VARCHAR', 'receipt_number VARCHAR',
      'created_at TIMESTAMPTZ',
    ]) {
      expect(acceptances).toContain(column);
    }
  });

  test('versions templates as draft, approved or retired and freezes effective content', () => {
    expect(sql).toContain("status IN ('draft', 'approved', 'retired')");
    expect(sql).toContain('uq_legal_document_templates_approved');
    expect(sql).toContain('Approved legal template content and approval identity are immutable');
    expect(sql).toContain('Retired legal templates are immutable');
    expect(sql).toContain('Approved or retired legal templates are retained evidence and cannot be deleted');
    expect(sql).toMatch(/status = 'approved'[\s\S]*?effective_at IS NOT NULL[\s\S]*?approved_at IS NOT NULL[\s\S]*?approved_by IS NOT NULL/);
  });

  test('snapshots the approved template and protects issued/completed instances', () => {
    expect(sql).toContain('template_content_json JSONB NOT NULL');
    expect(sql).toContain('participant_roles_json_snapshot JSONB NOT NULL');
    expect(sql).toContain('Legal document instance template snapshot does not match its approved template');
    expect(sql).toContain('Issued legal document identity and snapshots are immutable');
    expect(sql).toContain('Completed legal document instances are immutable; use a superseding correction');
    expect(sql).toContain('A correction must supersede a completed instance for the same subject');
    expect(sql).toContain('A completed correction must exist before superseding legal evidence');
    expect(sql).toContain('supersedes_instance_id');
  });

  test('requires an exact ordered participant set and preserves issued assignments', () => {
    expect(sql).toContain('legal_document_participants_order_unique');
    expect(sql).toContain('legal_document_participants_role_unique');
    expect(sql).toContain('Legal template participant roles must be unique');
    expect(sql).toContain('Issued legal document participants must exactly match the ordered template roles');
    expect(sql).toContain('Legal document participants must accept in signing order');
    expect(sql).toContain('Issued legal document participants are immutable except through a valid acceptance');
  });

  test('binds each append-only acceptance to instance, hash, version, member, role and consumed OTP', () => {
    expect(sql).toMatch(/FOREIGN KEY \(instance_id, template_version, document_hash\)[\s\S]*?legal_document_instances\(id, template_version, document_hash\)/);
    expect(sql).toMatch(/FOREIGN KEY \(participant_id, instance_id, member_id, participant_role\)[\s\S]*?legal_document_participants\(id, instance_id, member_id, role\)/);
    expect(sql).toContain('otp_challenge_id UUID NOT NULL UNIQUE');
    expect(sql).toContain("challenge_row.purpose <> 'document_acceptance'");
    expect(sql).toContain("challenge_row.subject_type <> 'legal_document_instance'");
    expect(sql).toContain('challenge_row.subject_id IS DISTINCT FROM NEW.instance_id');
    expect(sql).toContain('challenge_row.member_id IS DISTINCT FROM NEW.member_id');
    expect(sql).toContain('challenge_row.participant_role IS DISTINCT FROM NEW.participant_role');
    expect(sql).toContain('challenge_row.template_version IS DISTINCT FROM NEW.template_version::text');
    expect(sql).toContain('challenge_row.document_hash IS DISTINCT FROM NEW.document_hash');
    expect(sql).toContain('challenge_row.consumed_at IS NULL');
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON public.legal_document_acceptances');
    expect(sql).toContain('Legal document acceptances are append-only');
  });

  test('adds private-PDF, RBAC and retention controls without public document URLs', () => {
    expect(sql).toContain('access_scope');
    expect(sql).toContain('required_approval_role');
    expect(sql).toContain('created_by_role');
    expect(sql).toContain('retention_policy_key');
    expect(sql).toContain('legal_hold BOOLEAN NOT NULL DEFAULT false');
    expect(sql).toContain('idx_legal_document_instances_retention');
    expect(sql).toContain("final_pdf_path !~* '^(https?://|file://|/)'");
    expect(sql).toContain('Private storage key only, never a public URL');
  });
});
