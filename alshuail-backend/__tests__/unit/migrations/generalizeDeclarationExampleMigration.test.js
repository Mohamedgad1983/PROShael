import { describe, expect, test } from '@jest/globals';
import { readFile } from 'node:fs/promises';

const sql = await readFile(
  new URL('../../../migrations/20260906_generalize_declaration_example.sql', import.meta.url),
  'utf8',
);

describe('general declaration example migration', () => {
  test('is transactional and changes only the marriage link validator', () => {
    expect(sql).toMatch(/BEGIN;[\s\S]*COMMIT;/);
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.validate_marriage_legal_document_link()');
    expect(sql).not.toMatch(/UPDATE\s+public\.legal_document_instances/i);
    expect(sql).not.toMatch(/DELETE\s+FROM/i);
  });

  test('accepts the generic declaration type and preserves legacy immutable links', () => {
    expect(sql).toContain("'marriage_support_declaration'");
    expect(sql).toContain("'marriage_support_debt_acknowledgment'");
    expect(sql).toContain("legal_instance.subject_type NOT IN");
  });
});
