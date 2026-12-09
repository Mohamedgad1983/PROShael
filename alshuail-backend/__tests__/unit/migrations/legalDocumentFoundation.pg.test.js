import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Client } = pg;

// Opt-in real-PostgreSQL rehearsal. The database name guard ensures this test
// can only run against an explicitly disposable Codex database.
const enabled = process.env.LEGAL_DOCUMENT_FOUNDATION_PG_REHEARSAL === '1';
const databaseName = process.env.DATABASE_URL
  ? new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '')
  : process.env.DB_NAME || '';

if (enabled && !/^codex_[a-z0-9_]+$/.test(databaseName)) {
  throw new Error('Refusing legal-document rehearsal outside a codex disposable database');
}

const describeRehearsal = enabled ? describe : describe.skip;
const migrationUrl = new URL(
  '../../../migrations/20260903_legal_document_foundation.sql',
  import.meta.url,
);

describeRehearsal('legal document foundation on real PostgreSQL', () => {
  let client;
  const memberOne = randomUUID();
  const memberTwo = randomUUID();
  const approvingActor = randomUUID();
  const subjectId = randomUUID();
  const templateId = randomUUID();
  const instanceIds = [];
  const participantIds = [];
  const challengeIds = [];
  const acceptanceIds = [];
  const templateHash = 'a'.repeat(64);
  const documentHash = 'b'.repeat(64);
  const finalPdfHash = 'c'.repeat(64);
  const correctionDocumentHash = 'd'.repeat(64);
  const correctionPdfHash = 'e'.repeat(64);
  const bcryptShape = `$2b$12$${'A'.repeat(53)}`;
  const roles = ['beneficiary', 'committee_chair'];
  let originalInstanceId;
  let correctionInstanceId;

  const connectConfig = process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || 5432),
        database: process.env.DB_NAME,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
      };

  async function createDraftInstance({
    hash,
    number = `LEGAL-${randomUUID()}`,
    supersedes = null,
  }) {
    const id = randomUUID();
    instanceIds.push(id);
    await client.query(
      `INSERT INTO legal_document_instances (
         id, document_number, template_id, template_key, template_version,
         template_content_hash, subject_type, subject_id, payload_snapshot,
         amount, currency, amount_words_ar, supersedes_instance_id,
         template_locale, template_title_ar, template_content_json,
         participant_roles_json_snapshot, created_by, created_by_role
       ) VALUES (
         $1, $2, $3, 'family_financing_declaration', 1,
         $4, 'family_financing', $5, $6::jsonb,
         100, 'SAR', 'مائة ريال سعودي', $7,
         'ar', 'قالب اختبار قانوني', $8::jsonb,
         $9::jsonb, $10, 'legal_operations'
       )`,
      [
        id, number, templateId, templateHash, subjectId,
        JSON.stringify({ test_reference: hash }), supersedes,
        JSON.stringify({ sections: [{ key: 'generic_clause', text: 'REDACTED TEST CONTENT' }] }),
        JSON.stringify(roles), approvingActor,
      ],
    );
    return id;
  }

  async function assignParticipants(instanceId) {
    const first = randomUUID();
    const second = randomUUID();
    participantIds.push(first, second);
    await client.query(
      `INSERT INTO legal_document_participants (
         id, instance_id, member_id, role, signing_order,
         display_name_snapshot, phone_last4, assigned_by, assigned_by_role
       ) VALUES
         ($1, $3, $4, 'beneficiary', 1, 'Codex legal member one', '0001', $6, 'legal_operations'),
         ($2, $3, $5, 'committee_chair', 2, 'Codex legal member two', '0002', $6, 'legal_operations')`,
      [first, second, instanceId, memberOne, memberTwo, approvingActor],
    );
    return { first, second };
  }

  async function issue(instanceId, hash) {
    await client.query(
      `UPDATE legal_document_instances
          SET status = 'awaiting_acceptance', document_hash = $2,
              issued_at = NOW(), issued_by = $3, issued_by_role = 'legal_operations'
        WHERE id = $1`,
      [instanceId, hash, approvingActor],
    );
  }

  async function consumedChallenge({ instanceId, memberId, role, hash, phone }) {
    const id = randomUUID();
    challengeIds.push(id);
    await client.query(
      `INSERT INTO otp_challenges (
         id, member_id, phone_e164, purpose, subject_type, subject_id,
         participant_role, template_version, document_hash, otp_hash,
         expires_at, consumed_at, provider_status
       ) VALUES (
         $1, $2, $3, 'document_acceptance', 'legal_document_instance', $4,
         $5, '1', $6, $7, NOW() + INTERVAL '5 minutes', NOW(), 'delivered'
       )`,
      [id, memberId, phone, instanceId, role, hash, bcryptShape],
    );
    return id;
  }

  async function accept({ instanceId, participantId, memberId, role, challengeId, hash }) {
    const id = randomUUID();
    acceptanceIds.push(id);
    await client.query(
      `INSERT INTO legal_document_acceptances (
         id, instance_id, participant_id, member_id, participant_role,
         otp_challenge_id, template_version, document_hash,
         ip_address, user_agent_hash, receipt_number
       ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, '127.0.0.1', $8, $9)`,
      [
        id, instanceId, participantId, memberId, role, challengeId, hash,
        'f'.repeat(64), `LEGAL-RECEIPT-${id}`,
      ],
    );
    return id;
  }

  async function complete(instanceId, pdfHash, path) {
    await client.query(
      `UPDATE legal_document_instances
          SET status = 'completed', completed_at = NOW(), completed_by = $2,
              completed_by_role = 'legal_operations', final_pdf_path = $3,
              final_pdf_hash = $4, final_pdf_size = 4096,
              final_pdf_generated_at = NOW()
        WHERE id = $1`,
      [instanceId, approvingActor, path, pdfHash],
    );
  }

  beforeAll(async () => {
    client = new Client(connectConfig);
    await client.connect();

    const prerequisite = await client.query(
      "SELECT to_regclass('public.otp_challenges') IS NOT NULL AS ready",
    );
    if (!prerequisite.rows[0].ready) {
      throw new Error('20260830_otp_challenge_store.sql must run before the legal-document migration');
    }

    const migration = await readFile(migrationUrl, 'utf8');
    await client.query(migration);
    await client.query(migration);

    await client.query(
      `INSERT INTO members (id, full_name, phone, status)
       VALUES ($1, 'Codex legal member one', $3, 'active'),
              ($2, 'Codex legal member two', $4, 'active')`,
      [memberOne, memberTwo, `+9665${memberOne.replaceAll('-', '').slice(0, 8)}`, `+9665${memberTwo.replaceAll('-', '').slice(0, 8)}`],
    );
  });

  afterAll(async () => {
    if (!client) {
      return;
    }
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query('DELETE FROM legal_document_acceptances WHERE id = ANY($1::uuid[])', [acceptanceIds]);
      await client.query('DELETE FROM otp_challenges WHERE id = ANY($1::uuid[])', [challengeIds]);
      await client.query('DELETE FROM legal_document_participants WHERE id = ANY($1::uuid[])', [participantIds]);
      await client.query('DELETE FROM legal_document_instances WHERE id = ANY($1::uuid[])', [instanceIds]);
      await client.query('DELETE FROM legal_document_templates WHERE id = $1', [templateId]);
      await client.query('DELETE FROM members WHERE id = ANY($1::uuid[])', [[memberOne, memberTwo]]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      await client.end();
    }
  });

  test('applies and reapplies with every guarded table and no seeded legal text', async () => {
    const probe = await client.query(
      `SELECT
         to_regclass('public.legal_document_templates') IS NOT NULL AS templates,
         to_regclass('public.legal_document_instances') IS NOT NULL AS instances,
         to_regclass('public.legal_document_participants') IS NOT NULL AS participants,
         to_regclass('public.legal_document_acceptances') IS NOT NULL AS acceptances,
         (SELECT COUNT(*)::int FROM legal_document_templates) AS template_rows`,
    );
    expect(probe.rows[0]).toEqual({
      templates: true,
      instances: true,
      participants: true,
      acceptances: true,
      template_rows: 0,
    });
  });

  test('allows explicit approval but freezes approved content and blocks deletion', async () => {
    await client.query(
      `INSERT INTO legal_document_templates (
         id, template_key, document_type, version, locale, title_ar,
         content_json, participant_roles_json, content_hash,
         created_by, created_by_role
       ) VALUES (
         $1, 'family_financing_declaration', 'family_financing', 1, 'ar',
         'قالب اختبار قانوني', $2::jsonb, $3::jsonb, $4, $5, 'legal_operations'
       )`,
      [
        templateId,
        JSON.stringify({ sections: [{ key: 'generic_clause', text: 'REDACTED TEST CONTENT' }] }),
        JSON.stringify(roles), templateHash, approvingActor,
      ],
    );

    await expect(createDraftInstance({ hash: 'draft-before-approval' }))
      .rejects.toMatchObject({ code: '23514' });
    instanceIds.pop();

    await client.query(
      `UPDATE legal_document_templates
          SET status = 'approved', effective_at = NOW(), approved_at = NOW(),
              approved_by = $2, approved_by_role = 'legal_template_approver'
        WHERE id = $1`,
      [templateId, approvingActor],
    );

    await expect(client.query(
      "UPDATE legal_document_templates SET title_ar = 'mutated' WHERE id = $1",
      [templateId],
    )).rejects.toMatchObject({ code: '23514' });
    await expect(client.query(
      'DELETE FROM legal_document_templates WHERE id = $1',
      [templateId],
    )).rejects.toMatchObject({ code: '23514' });
  });

  test('enforces ordered participants and exact consumed-OTP acceptance binding', async () => {
    originalInstanceId = await createDraftInstance({ hash: 'original' });
    const first = randomUUID();
    participantIds.push(first);
    await client.query(
      `INSERT INTO legal_document_participants (
         id, instance_id, member_id, role, signing_order,
         display_name_snapshot, phone_last4
       ) VALUES ($1, $2, $3, 'beneficiary', 1, 'Codex legal member one', '0001')`,
      [first, originalInstanceId, memberOne],
    );

    await expect(issue(originalInstanceId, documentHash))
      .rejects.toMatchObject({ code: '23514' });

    const second = randomUUID();
    participantIds.push(second);
    await client.query(
      `INSERT INTO legal_document_participants (
         id, instance_id, member_id, role, signing_order,
         display_name_snapshot, phone_last4
       ) VALUES ($1, $2, $3, 'committee_chair', 2, 'Codex legal member two', '0002')`,
      [second, originalInstanceId, memberTwo],
    );
    await issue(originalInstanceId, documentHash);

    const secondChallenge = await consumedChallenge({
      instanceId: originalInstanceId, memberId: memberTwo,
      role: 'committee_chair', hash: documentHash, phone: '+966500000002',
    });
    await expect(accept({
      instanceId: originalInstanceId, participantId: second, memberId: memberTwo,
      role: 'committee_chair', challengeId: secondChallenge, hash: documentHash,
    })).rejects.toMatchObject({ code: '23514' });
    acceptanceIds.pop();

    const misboundChallenge = await consumedChallenge({
      instanceId: originalInstanceId, memberId: memberOne,
      role: 'beneficiary', hash: '9'.repeat(64), phone: '+966500000003',
    });
    await expect(accept({
      instanceId: originalInstanceId, participantId: first, memberId: memberOne,
      role: 'beneficiary', challengeId: misboundChallenge, hash: documentHash,
    })).rejects.toMatchObject({ code: '23514' });
    acceptanceIds.pop();

    const firstChallenge = await consumedChallenge({
      instanceId: originalInstanceId, memberId: memberOne,
      role: 'beneficiary', hash: documentHash, phone: '+966500000001',
    });
    const firstAcceptance = await accept({
      instanceId: originalInstanceId, participantId: first, memberId: memberOne,
      role: 'beneficiary', challengeId: firstChallenge, hash: documentHash,
    });

    await expect(client.query(
      'UPDATE legal_document_acceptances SET ip_address = NULL WHERE id = $1',
      [firstAcceptance],
    )).rejects.toMatchObject({ code: '23514' });

    await accept({
      instanceId: originalInstanceId, participantId: second, memberId: memberTwo,
      role: 'committee_chair', challengeId: secondChallenge, hash: documentHash,
    });

    const state = await client.query(
      `SELECT status, fully_accepted_at IS NOT NULL AS fully_accepted
         FROM legal_document_instances WHERE id = $1`,
      [originalInstanceId],
    );
    expect(state.rows[0]).toEqual({ status: 'fully_accepted', fully_accepted: true });
  });

  test('freezes completed evidence and permits only a completed superseding correction', async () => {
    await complete(originalInstanceId, finalPdfHash, 'legal/original-final.pdf');

    await expect(client.query(
      `UPDATE legal_document_instances
          SET payload_snapshot = '{"mutated":true}'::jsonb
        WHERE id = $1`,
      [originalInstanceId],
    )).rejects.toMatchObject({ code: '23514' });

    await expect(client.query(
      `UPDATE legal_document_instances
          SET status = 'superseded', superseded_at = NOW(),
              supersession_reason = 'correction pending'
        WHERE id = $1`,
      [originalInstanceId],
    )).rejects.toMatchObject({ code: '23514' });

    correctionInstanceId = await createDraftInstance({
      hash: 'correction',
      supersedes: originalInstanceId,
    });
    const correctionParticipants = await assignParticipants(correctionInstanceId);
    await issue(correctionInstanceId, correctionDocumentHash);
    const correctionFirstChallenge = await consumedChallenge({
      instanceId: correctionInstanceId, memberId: memberOne,
      role: 'beneficiary', hash: correctionDocumentHash, phone: '+966500000004',
    });
    const correctionSecondChallenge = await consumedChallenge({
      instanceId: correctionInstanceId, memberId: memberTwo,
      role: 'committee_chair', hash: correctionDocumentHash, phone: '+966500000005',
    });
    await accept({
      instanceId: correctionInstanceId, participantId: correctionParticipants.first,
      memberId: memberOne, role: 'beneficiary',
      challengeId: correctionFirstChallenge, hash: correctionDocumentHash,
    });
    await accept({
      instanceId: correctionInstanceId, participantId: correctionParticipants.second,
      memberId: memberTwo, role: 'committee_chair',
      challengeId: correctionSecondChallenge, hash: correctionDocumentHash,
    });
    await complete(correctionInstanceId, correctionPdfHash, 'legal/correction-final.pdf');

    await client.query(
      `UPDATE legal_document_instances
          SET status = 'superseded', superseded_at = NOW(),
              supersession_reason = 'completed correction issued'
        WHERE id = $1`,
      [originalInstanceId],
    );

    const evidence = await client.query(
      `SELECT original.status AS original_status,
              correction.status AS correction_status,
              correction.supersedes_instance_id
         FROM legal_document_instances original
         JOIN legal_document_instances correction
           ON correction.supersedes_instance_id = original.id
        WHERE original.id = $1`,
      [originalInstanceId],
    );
    expect(evidence.rows[0]).toEqual({
      original_status: 'superseded',
      correction_status: 'completed',
      supersedes_instance_id: originalInstanceId,
    });

    await expect(client.query(
      'DELETE FROM legal_document_acceptances WHERE instance_id = $1',
      [correctionInstanceId],
    )).rejects.toMatchObject({ code: '23514' });
  });
});
