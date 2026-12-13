import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Client } = pg;
const enabled = process.env.LEGAL_DOCUMENT_WORKFLOW_LINKS_PG_REHEARSAL === '1';
const databaseName = process.env.DATABASE_URL
  ? new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '')
  : process.env.DB_NAME || '';

if (enabled && !/^codex_[a-z0-9_]+$/.test(databaseName)) {
  throw new Error('Refusing workflow-link rehearsal outside a codex disposable database');
}

const describeRehearsal = enabled ? describe : describe.skip;
const migrationUrl = new URL(
  '../../../migrations/20260904_link_legal_documents_to_workflows.sql',
  import.meta.url,
);
const generalizationMigrationUrl = new URL(
  '../../../migrations/20260906_generalize_declaration_example.sql',
  import.meta.url,
);

describeRehearsal('legal-document workflow links on real PostgreSQL', () => {
  let client;
  const member = randomUUID();
  const witnessOne = randomUUID();
  const witnessTwo = randomUUID();
  const committeeChair = randomUUID();
  const actor = randomUUID();
  const loanTemplate = randomUUID();
  const marriageTemplate = randomUUID();
  const loanInstance = randomUUID();
  const marriageInstance = randomUUID();
  const loanParticipant = randomUUID();
  const challenge = randomUUID();
  const loanAcceptance = randomUUID();
  const loanId = randomUUID();
  const marriageId = randomUUID();
  const templateHash = '1'.repeat(64);
  const marriageTemplateHash = '2'.repeat(64);
  const loanDocumentHash = '3'.repeat(64);
  const marriageDocumentHash = '4'.repeat(64);
  const acceptanceReceipt = `LAR-${randomUUID()}`;
  const bcryptShape = `$2b$12$${'A'.repeat(53)}`;

  const connectConfig = process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || 5432),
        database: process.env.DB_NAME,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
      };

  beforeAll(async () => {
    client = new Client(connectConfig);
    await client.connect();
    const prerequisites = await client.query(
      `SELECT to_regclass('public.loan_requests') IS NOT NULL AS loans,
              to_regclass('public.legal_document_instances') IS NOT NULL AS legal`,
    );
    if (!prerequisites.rows[0].loans || !prerequisites.rows[0].legal) {
      throw new Error('Loan and legal-document foundations must run before this rehearsal');
    }
    // Some narrow disposable databases intentionally omit the older marriage
    // module. A minimal table is sufficient to rehearse only this additive FK
    // and trigger without pretending to test the full marriage migration.
    await client.query(
      `CREATE TABLE IF NOT EXISTS public.marriage_support_requests (
         id UUID PRIMARY KEY,
         member_id UUID NOT NULL REFERENCES public.members(id) ON DELETE RESTRICT
       )`,
    );
    const migration = await readFile(migrationUrl, 'utf8');
    const generalizationMigration = await readFile(generalizationMigrationUrl, 'utf8');
    await client.query(migration);
    await client.query(migration);
    await client.query(generalizationMigration);
    await client.query(generalizationMigration);

    await client.query(
      `INSERT INTO members (id, full_name, phone, status)
       VALUES ($1, 'Codex workflow member', $6, 'active'),
              ($2, 'Codex workflow witness one', $7, 'active'),
              ($3, 'Codex workflow witness two', $8, 'active'),
              ($4, 'Codex workflow committee chair', $9, 'active'),
              ($5, 'Codex workflow actor', $10, 'active')`,
      [
        member, witnessOne, witnessTwo, committeeChair, actor,
        `+9665${member.replaceAll('-', '').slice(0, 8)}`,
        `+9665${witnessOne.replaceAll('-', '').slice(0, 8)}`,
        `+9665${witnessTwo.replaceAll('-', '').slice(0, 8)}`,
        `+9665${committeeChair.replaceAll('-', '').slice(0, 8)}`,
        `+9665${actor.replaceAll('-', '').slice(0, 8)}`,
      ],
    );

    await client.query(
      `INSERT INTO legal_document_templates (
         id, template_key, document_type, version, locale, title_ar,
         content_json, participant_roles_json, content_hash, status,
         effective_at, approved_at, approved_by, approved_by_role,
         created_by, created_by_role
       ) VALUES
         ($1, 'family_financing_declaration', 'family_financing', 1, 'ar',
          'قالب تمويل اختباري', $3::jsonb, $4::jsonb, $5, 'approved',
          NOW(), NOW(), $7, 'legal_template_approver', $7, 'legal_operations'),
         ($2, 'marriage_support_document_pack', 'marriage_support', 1, 'ar',
          'حزمة زواج اختبارية', $3::jsonb, $6::jsonb, $8, 'approved',
          NOW(), NOW(), $7, 'legal_template_approver', $7, 'legal_operations')`,
      [
        loanTemplate,
        marriageTemplate,
        JSON.stringify({ sections: [{ heading_ar: 'اختبار', paragraphs: ['REDACTED'] }] }),
        JSON.stringify(['beneficiary']),
        templateHash,
        JSON.stringify(['beneficiary', 'witness_1', 'witness_2', 'committee_chair']),
        actor,
        marriageTemplateHash,
      ],
    );
  });

  afterAll(async () => {
    if (!client) { return; }
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query('DELETE FROM loan_requests WHERE id = $1', [loanId]);
      await client.query('DELETE FROM marriage_support_requests WHERE id = $1', [marriageId]);
      await client.query('DELETE FROM legal_document_acceptances WHERE id = $1', [loanAcceptance]);
      await client.query('DELETE FROM otp_challenges WHERE id = $1', [challenge]);
      await client.query(
        'DELETE FROM legal_document_participants WHERE instance_id = ANY($1::uuid[])',
        [[loanInstance, marriageInstance]],
      );
      await client.query(
        'DELETE FROM legal_document_instances WHERE id = ANY($1::uuid[])',
        [[loanInstance, marriageInstance]],
      );
      await client.query(
        'DELETE FROM legal_document_templates WHERE id = ANY($1::uuid[])',
        [[loanTemplate, marriageTemplate]],
      );
      await client.query(
        'DELETE FROM members WHERE id = ANY($1::uuid[])',
        [[member, witnessOne, witnessTwo, committeeChair, actor]],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      await client.end();
    }
  });

  test('accepts only a completed member-bound financing declaration and exact receipt', async () => {
    await client.query(
      `INSERT INTO legal_document_instances (
         id, document_number, template_id, template_key, template_version,
         template_content_hash, subject_type, subject_id, payload_snapshot,
         amount, currency, amount_words_ar, template_locale, template_title_ar,
         template_content_json, participant_roles_json_snapshot,
         created_by, created_by_role
       ) VALUES ($1, $2, $3, 'family_financing_declaration', 1, $4,
         'loan_request', $5, $6::jsonb, 3300, 'SAR', 'ثلاثة آلاف وثلاثمائة ريال',
         'ar', 'قالب تمويل اختباري', $7::jsonb, $8::jsonb, $9, 'legal_operations')`,
      [
        loanInstance, `LD-${loanInstance}`, loanTemplate, templateHash, loanId,
        JSON.stringify({ data: { test: true } }),
        JSON.stringify({ sections: [{ heading_ar: 'اختبار', paragraphs: ['REDACTED'] }] }),
        JSON.stringify(['beneficiary']), actor,
      ],
    );
    await client.query(
      `INSERT INTO legal_document_participants (
         id, instance_id, member_id, role, signing_order, display_name_snapshot
       ) VALUES ($1, $2, $3, 'beneficiary', 1, 'Codex workflow member')`,
      [loanParticipant, loanInstance, member],
    );
    await client.query(
      `UPDATE legal_document_instances SET status = 'awaiting_acceptance',
         document_hash = $2, issued_at = NOW() WHERE id = $1`,
      [loanInstance, loanDocumentHash],
    );
    await client.query(
      `INSERT INTO otp_challenges (
         id, member_id, phone_e164, purpose, subject_type, subject_id,
         participant_role, template_version, document_hash, otp_hash,
         expires_at, consumed_at, provider_status
       ) VALUES ($1, $2, '+966555000001', 'document_acceptance',
         'legal_document_instance', $3, 'beneficiary', '1', $4, $5,
         NOW() + INTERVAL '5 minutes', NOW(), 'delivered')`,
      [challenge, member, loanInstance, loanDocumentHash, bcryptShape],
    );
    await client.query(
      `INSERT INTO legal_document_acceptances (
         id, instance_id, participant_id, member_id, participant_role,
         otp_challenge_id, template_version, document_hash,
         user_agent_hash, receipt_number
       ) VALUES ($1, $2, $3, $4, 'beneficiary', $5, 1, $6, $7, $8)`,
      [
        loanAcceptance, loanInstance, loanParticipant, member, challenge,
        loanDocumentHash, '5'.repeat(64), acceptanceReceipt,
      ],
    );
    await client.query(
      `UPDATE legal_document_instances SET status = 'completed',
         completed_at = NOW(), completed_by = $2, completed_by_role = 'member',
         final_pdf_path = $3, final_pdf_hash = $4, final_pdf_size = 1024,
         final_pdf_generated_at = NOW() WHERE id = $1`,
      [loanInstance, member, `legal-records/${loanInstance}.pdf`, '6'.repeat(64)],
    );
    await client.query(
      `INSERT INTO loan_requests (
         id, sequence_number, sequence_year, sequence_in_year, member_id,
         applicant_name, national_id, date_of_birth, employment_type,
         monthly_salary, monthly_obligations, loan_amount, terms_accepted_at,
         legal_document_instance_id, legal_acceptance_receipt_number
       ) VALUES ($1, $2, 2026, 99001, $3, 'Codex workflow member', 'TEST-ID',
         DATE '1990-01-01', 'government', 10000, 0, 3000, NOW(), $4, $5)`,
      [loanId, `2026-${loanId.slice(0, 8)}`, member, loanInstance, acceptanceReceipt],
    );

    await expect(client.query(
      `UPDATE loan_requests SET legal_acceptance_receipt_number = 'WRONG' WHERE id = $1`,
      [loanId],
    )).rejects.toMatchObject({ code: '23514' });
  });

  test('links a marriage request only to its issued approved-template document pack', async () => {
    await client.query(
      `INSERT INTO legal_document_instances (
         id, document_number, template_id, template_key, template_version,
         template_content_hash, subject_type, subject_id, payload_snapshot,
         amount, currency, amount_words_ar, template_locale, template_title_ar,
         template_content_json, participant_roles_json_snapshot,
         created_by, created_by_role
       ) VALUES ($1, $2, $3, 'marriage_support_document_pack', 1, $4,
         'marriage_support_declaration', $5, $6::jsonb,
         10000, 'SAR', 'عشرة آلاف ريال', 'ar', 'حزمة زواج اختبارية',
         $7::jsonb, $8::jsonb, $9, 'legal_operations')`,
      [
        marriageInstance, `LD-${marriageInstance}`, marriageTemplate,
        marriageTemplateHash, marriageId, JSON.stringify({ data: { test: true } }),
        JSON.stringify({ sections: [{ heading_ar: 'اختبار', paragraphs: ['REDACTED'] }] }),
        JSON.stringify(['beneficiary', 'witness_1', 'witness_2', 'committee_chair']),
        actor,
      ],
    );
    const participants = [member, witnessOne, witnessTwo, committeeChair];
    const roles = ['beneficiary', 'witness_1', 'witness_2', 'committee_chair'];
    for (let index = 0; index < participants.length; index += 1) {
      await client.query(
        `INSERT INTO legal_document_participants (
           instance_id, member_id, role, signing_order, display_name_snapshot
         ) VALUES ($1, $2, $3, $4, $5)`,
        [marriageInstance, participants[index], roles[index], index + 1, `Signer ${index + 1}`],
      );
    }
    await client.query(
      `UPDATE legal_document_instances SET status = 'awaiting_acceptance',
         document_hash = $2, issued_at = NOW() WHERE id = $1`,
      [marriageInstance, marriageDocumentHash],
    );
    await client.query(
      `INSERT INTO marriage_support_requests (id, member_id, legal_document_instance_id)
       VALUES ($1, $2, $3)`,
      [marriageId, member, marriageInstance],
    );
    await expect(client.query(
      'UPDATE marriage_support_requests SET id = $1 WHERE id = $2',
      [randomUUID(), marriageId],
    )).rejects.toMatchObject({ code: '23514' });
  });
});
