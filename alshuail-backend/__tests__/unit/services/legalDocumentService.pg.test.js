import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { randomUUID } from 'node:crypto';

const enabled = process.env.LEGAL_DOCUMENT_SERVICE_PG_REHEARSAL === '1';
const databaseName = process.env.DATABASE_URL
  ? new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '')
  : process.env.DB_NAME || '';
if (enabled && !/^codex_[a-z0-9_]+$/.test(databaseName)) {
  throw new Error('Refusing legal-document service rehearsal outside a codex disposable database');
}

const describeRehearsal = enabled ? describe : describe.skip;
const MEMBER = randomUUID();
const SUBJECT = randomUUID();
let templateId = null;
let instanceId = null;

describeRehearsal('legal document service on real PostgreSQL', () => {
  let service;
  let database;

  beforeAll(async () => {
    service = await import('../../../src/services/legalDocumentService.js');
    database = await import('../../../src/services/database.js');
    await database.query(
      `INSERT INTO members (id, full_name, phone, status)
       VALUES ($1, 'Codex service member', '+966555000111', 'active')`,
      [MEMBER],
    );
  });

  afterAll(async () => {
    if (!database) { return; }
    const client = await database.getClient();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL session_replication_role = 'replica'");
      if (instanceId) {
        await client.query('DELETE FROM legal_document_participants WHERE instance_id = $1', [instanceId]);
        await client.query('DELETE FROM legal_document_instances WHERE id = $1', [instanceId]);
      }
      if (templateId) {
        await client.query('DELETE FROM legal_document_templates WHERE id = $1', [templateId]);
      }
      await client.query('DELETE FROM members WHERE id = $1', [MEMBER]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
      await database.pool.end();
    }
  });

  test('creates, approves and issues an immutable instance from the exact template snapshot', async () => {
    const draft = await service.createDraftLegalTemplate({
      templateKey: 'codex_member_general_declaration',
      documentType: 'general_declaration',
      version: 1,
      titleAr: 'قالب اختبار غير إنتاجي',
      content: {
        sections: [{
          heading_ar: 'إقرار اختبار',
          clauses: [{ text_ar: 'نص اختبار منقح لا يمثل إقرارًا قانونيًا.' }],
        }],
      },
      participantRoles: ['beneficiary'],
      createdBy: MEMBER,
      createdByRole: 'super_admin',
    });
    templateId = draft.id;
    expect(draft.status).toBe('draft');
    expect(draft.content_hash).toBe(service.computeTemplateContentHash(draft));

    const approved = await service.approveDraftLegalTemplate({
      templateId,
      approvedBy: MEMBER,
      approvedByRole: 'super_admin',
      effectiveAt: new Date(Date.now() - 1000),
    });
    expect(approved.status).toBe('approved');

    const created = await service.createInstanceFromApprovedTemplate({
      templateKey: approved.template_key,
      subjectType: 'member_general_correspondence',
      subjectId: SUBJECT,
      amount: 1000,
      currency: 'SAR',
      amountWordsAr: 'ألف ريال سعودي فقط لا غير',
      payloadSnapshot: { reference: 'redacted-test-only' },
      participants: [{ memberId: MEMBER, role: 'beneficiary', signingOrder: 1 }],
    });
    instanceId = created.instance.id;
    expect(created.created).toBe(true);
    expect(created.instance.status).toBe('awaiting_acceptance');
    expect(created.instance.template_version).toBe(1);
    expect(created.instance.document_hash).toMatch(/^[0-9a-f]{64}$/);

    const replay = await service.createInstanceFromApprovedTemplate({
      templateKey: approved.template_key,
      subjectType: 'member_general_correspondence',
      subjectId: SUBJECT,
      amount: 1000,
      currency: 'SAR',
      amountWordsAr: 'ألف ريال سعودي فقط لا غير',
      payloadSnapshot: { reference: 'redacted-test-only' },
      participants: [{ memberId: MEMBER, role: 'beneficiary', signingOrder: 1 }],
    });
    expect(replay.created).toBe(false);
    expect(replay.instance.id).toBe(instanceId);
  });
});
