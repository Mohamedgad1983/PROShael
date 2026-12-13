import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const migrationPath = fileURLToPath(new URL(
  '../../../migrations/20260909_public_initiative_share_links.sql',
  import.meta.url,
));
const sql = readFileSync(migrationPath, 'utf8');

describe('public initiative share links migration', () => {
  test('adds a constrained unique slug and assigns the approved Frjat link', () => {
    expect(sql).toMatch(/BEGIN;/);
    expect(sql).toMatch(/COMMIT;/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS public_share_slug VARCHAR\(32\)/);
    expect(sql).toContain('initiatives_public_share_slug_format_check');
    expect(sql).toContain('initiatives_public_share_slug_unique');
    expect(sql).toContain("public_share_slug = 'frjt'");
    expect(sql).toContain("c8add63b-87bd-413a-b82a-d3d88256e5a4");
  });
});
