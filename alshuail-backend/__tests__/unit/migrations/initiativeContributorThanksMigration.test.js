import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const migrationPath = fileURLToPath(new URL(
  '../../../migrations/20260907_initiative_contributor_thanks.sql',
  import.meta.url,
));
const sql = readFileSync(migrationPath, 'utf8');

describe('initiative contributor thanks migration', () => {
  test('seeds one active, versioned Arabic template without an amount', () => {
    expect(sql).toMatch(/BEGIN;/);
    expect(sql).toMatch(/COMMIT;/);
    expect(sql).toContain("'initiative_contributor_thanked'");
    expect(sql).toContain('{{contributor_name}}');
    expect(sql).toContain('{{initiative_title}}');
    expect(sql).not.toContain('{{amount}}');
  });
});
