import { WORKFLOW_LEGAL_TEMPLATES } from '../src/services/workflowLegalTemplates.js';
import { computeTemplateContentHash } from '../src/services/legalDocumentService.js';
import { getClient, pool } from '../src/services/database.js';

// Deployment identity, NOT a member, lawyer, committee chair, or signatory.
// Approval here records the owner's authorized migration of existing product
// text into operational templates. Member acceptances always require real OTP.
const actor = 'b343ae09-8a3c-4616-99e4-202609190001';
const authorization = process.argv.find(arg => arg.startsWith('--authorization-reference='))?.split('=').slice(1).join('=');
const apply = process.argv.includes('--apply');
const templates = WORKFLOW_LEGAL_TEMPLATES.map(template => ({ ...template, content_hash: computeTemplateContentHash(template) }));
if (!apply) {
  process.stdout.write(JSON.stringify({ mode: 'preview', templates: templates.map(t => ({ key: t.template_key, hash: t.content_hash, roles: t.participant_roles_json })) }, null, 2) + '\n');
} else {
  if (!authorization) { throw new Error('An explicit deployment authorization reference is required'); }
  const client = await getClient();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('workflow-legal-templates-20260919', 0))");
    for (const t of templates) {
      const existing = await client.query('SELECT * FROM legal_document_templates WHERE template_key=$1 AND locale=$2 FOR UPDATE', [t.template_key, t.locale]);
      if (existing.rows.length) {
        if (!existing.rows.some(row => row.content_hash === t.content_hash && row.status === 'approved')) {
          throw new Error(`Existing template differs; refusing to replace ${t.template_key}`);
        }
        continue;
      }
      await client.query(`INSERT INTO legal_document_templates
        (template_key, document_type, version, locale, title_ar, content_json,
         participant_roles_json, content_hash, status, effective_at, approved_at,
         approved_by, approved_by_role, created_by, created_by_role, required_approval_role)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,'approved',NOW(),NOW(),$9,$10,$9,$10,'product_owner')`,
      [t.template_key,t.document_type,t.version,t.locale,t.title_ar,JSON.stringify(t.content_json),JSON.stringify(t.participant_roles_json),t.content_hash,actor,'authorized_release_migration']);
    }
    // A durable reference identifies the actual authorization instead of
    // attributing deployment to an unrelated human administrator.
    await client.query(`INSERT INTO legal_document_template_deployments(release_key,authorization_reference,actor_id,template_hashes)
      VALUES ('workflow-legal-templates-20260919',$1,$2,$3::jsonb) ON CONFLICT(release_key) DO NOTHING`,
    [authorization,actor,JSON.stringify(templates.map(t => ({key:t.template_key,hash:t.content_hash})))]);
    await client.query('COMMIT');
    process.stdout.write(JSON.stringify({ installed: templates.length, authorization_reference: authorization }) + '\n');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
await pool.end();
