import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const migrationPath = fileURLToPath(new URL(
  '../../../migrations/20260904_link_legal_documents_to_workflows.sql',
  import.meta.url,
));
const sql = readFileSync(migrationPath, 'utf8');

describe('legal-document workflow links migration contract', () => {
  test('is additive, transactional and preserves historical rows', () => {
    expect(sql).toMatch(/BEGIN;[\s\S]+COMMIT;\s*$/);
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS legal_document_instance_id UUID');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS legal_acceptance_receipt_number');
    expect(sql).toContain('WHERE legal_document_instance_id IS NOT NULL');
    expect(sql).not.toMatch(/DELETE FROM|TRUNCATE|DROP TABLE/i);
  });

  test('requires exact completed financing evidence and beneficiary receipt', () => {
    expect(sql).toContain("legal_instance.status <> 'completed'");
    expect(sql).toContain("legal_instance.template_key <> 'family_financing_declaration'");
    expect(sql).toContain("legal_instance.subject_type <> 'loan_request'");
    expect(sql).toContain('legal_instance.subject_id IS DISTINCT FROM NEW.id');
    expect(sql).toContain("acceptance.participant_role = 'beneficiary'");
    expect(sql).toContain('acceptance.member_id = NEW.member_id');
    expect(sql).toContain('NEW.legal_acceptance_receipt_number IS DISTINCT FROM beneficiary_receipt');
  });

  test('binds marriage requests only to the issued document pack for that request', () => {
    expect(sql).toContain("legal_instance.template_key <> 'marriage_support_document_pack'");
    expect(sql).toContain("legal_instance.subject_type <> 'marriage_support_debt_acknowledgment'");
    expect(sql).toContain('legal_instance.subject_id IS DISTINCT FROM NEW.id');
    expect(sql).toContain("legal_instance.status NOT IN ('awaiting_acceptance', 'fully_accepted', 'completed')");
  });
});
