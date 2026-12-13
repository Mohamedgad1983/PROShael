import crypto from 'node:crypto';
import { getClient, query } from './database.js';
import {
  OTP_CHALLENGE_CODES,
  OTP_PURPOSE,
  issueChallenge,
  normalizeToE164,
  verifyDocumentChallengeInTransaction,
} from './otpChallengeService.js';
import { enqueueTransactionalMemberEvent } from './notificationOutboxService.js';
import { consumeOtpRequestRateLimits } from './otpRateLimitService.js';
import { getLegalDocumentsReadiness } from './rolloutReadiness.js';
import { generateLegalDocumentPdfBuffer } from './legalDocumentPdf.js';
import {
  deleteFromSupabase,
  readFile,
  uploadToSupabase,
} from '../config/documentStorage.js';

export const LEGAL_DOCUMENT_STATUS = Object.freeze({
  DRAFT: 'draft',
  AWAITING_ACCEPTANCE: 'awaiting_acceptance',
  FULLY_ACCEPTED: 'fully_accepted',
  COMPLETED: 'completed',
  SUPERSEDED: 'superseded',
  VOIDED: 'voided',
});

export const LEGAL_SUBJECT_TYPE = Object.freeze({
  LOAN_REQUEST: 'loan_request',
  MARRIAGE_APPLICATION: 'marriage_support_application',
  MARRIAGE_COMMITTEE_DECISION: 'marriage_support_committee_decision',
  MARRIAGE_SUPPORT_DECLARATION: 'marriage_support_declaration',
  // Read-only compatibility for instances issued before the source document
  // was clarified as an example rather than a mandatory debt form.
  MARRIAGE_DEBT_ACKNOWLEDGMENT: 'marriage_support_debt_acknowledgment',
});

const HASH_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEMPLATE_KEY_RE = /^[a-z][a-z0-9_]{2,80}$/;
const SUBJECT_TYPE_RE = /^[a-z][a-z0-9_]{1,63}$/;
const ROLE_RE = /^[a-z][a-z0-9_]{1,47}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const MAX_SNAPSHOT_BYTES = 128 * 1024;

const REQUIRED_TABLES = Object.freeze([
  'legal_document_templates',
  'legal_document_instances',
  'legal_document_participants',
  'legal_document_acceptances',
]);

const REQUIRED_INSTANCE_COLUMNS = Object.freeze([
  'id', 'document_number', 'template_id', 'template_key', 'template_version',
  'template_content_hash', 'subject_type', 'subject_id', 'status',
  'payload_snapshot', 'document_hash', 'amount', 'currency', 'amount_words_ar',
  'issued_at', 'completed_at', 'final_pdf_path', 'final_pdf_hash',
  'final_pdf_size', 'final_pdf_generated_at',
  'template_locale', 'template_title_ar', 'template_content_json',
  'participant_roles_json_snapshot', 'fully_accepted_at',
  'supersedes_instance_id', 'retention_until', 'created_at', 'updated_at',
]);

let readinessCache = null;
let readinessRefresh = null;
const READINESS_TTL_MS = 60_000;

function legalError(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function requireUuid(value, code = 'INVALID_ID') {
  const normalized = String(value || '').trim();
  if (!UUID_RE.test(normalized)) {
    throw legalError(code, 'Invalid identifier');
  }
  return normalized;
}

function stableValue(value) {
  if (Array.isArray(value)) {
    return value.map(stableValue);
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, stableValue(value[key])]),
    );
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

export function stableStringify(value) {
  return JSON.stringify(stableValue(value));
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function computeTemplateContentHash(template) {
  return sha256(stableStringify({
    template_key: String(template.template_key || ''),
    document_type: String(template.document_type || ''),
    version: String(template.version || ''),
    locale: String(template.locale || 'ar'),
    title_ar: String(template.title_ar || ''),
    content_json: template.content_json || {},
    participant_roles_json: template.participant_roles_json || [],
  }));
}

export function computeInstanceDocumentHash(instance) {
  return sha256(stableStringify({
    id: String(instance.id),
    document_number: String(instance.document_number),
    template_key: String(instance.template_key),
    template_version: String(instance.template_version),
    template_content_hash: String(instance.template_content_hash),
    subject_type: String(instance.subject_type),
    subject_id: String(instance.subject_id),
    amount: instance.amount === null || instance.amount === undefined
      ? null
      : Number(instance.amount).toFixed(2),
    currency: String(instance.currency || ''),
    amount_words_ar: String(instance.amount_words_ar || ''),
    payload_snapshot: instance.payload_snapshot || {},
    participants: (instance.participants || []).map((participant) => ({
      id: String(participant.id),
      member_id: String(participant.member_id),
      role: String(participant.role),
      signing_order: Number(participant.signing_order),
      display_name_snapshot: String(participant.display_name_snapshot || ''),
      phone_last4: String(participant.phone_last4 || ''),
    })),
  }));
}

function validateJsonSize(value, code) {
  const serialized = stableStringify(value || {});
  if (Buffer.byteLength(serialized, 'utf8') > MAX_SNAPSHOT_BYTES) {
    throw legalError(code, 'Document snapshot is too large', 413);
  }
  return value || {};
}

function mask(value) {
  const text = String(value || '');
  if (text.length <= 4) { return '••••'; }
  return `${'•'.repeat(Math.min(8, text.length - 4))}${text.slice(-4)}`;
}

function maskSensitivePayload(value, key = '') {
  if (Array.isArray(value)) {
    return value.map((item) => maskSensitivePayload(item));
  }
  if (!value || typeof value !== 'object') {
    if (/(?:national.?id|civil.?id|iban|account.?number|license.?number)/i.test(key)) {
      return mask(value);
    }
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([childKey, child]) => [
      childKey,
      maskSensitivePayload(child, childKey),
    ]),
  );
}

function publicInstance(instance) {
  const safe = {
    ...instance,
    payload_snapshot: maskSensitivePayload(instance.payload_snapshot || {}),
  };
  delete safe.final_pdf_path;
  return safe;
}

function normalizeParticipants(participants) {
  if (!Array.isArray(participants) || participants.length === 0) {
    throw legalError('PARTICIPANTS_REQUIRED', 'At least one participant is required');
  }
  const normalized = participants.map((participant, index) => {
    const memberId = requireUuid(participant.memberId, 'INVALID_PARTICIPANT_MEMBER');
    const role = String(participant.role || '').trim();
    const signingOrder = Number(participant.signingOrder ?? index + 1);
    if (!ROLE_RE.test(role) || !Number.isSafeInteger(signingOrder) || signingOrder < 1) {
      throw legalError('INVALID_PARTICIPANT', 'Invalid participant role or signing order');
    }
    return { memberId, role, signingOrder };
  });
  if (new Set(normalized.map((item) => item.role)).size !== normalized.length
      || new Set(normalized.map((item) => item.signingOrder)).size !== normalized.length) {
    throw legalError('DUPLICATE_PARTICIPANT_ROLE_OR_ORDER', 'Participant roles and order must be unique');
  }
  const orders = normalized.map((item) => item.signingOrder).sort((a, b) => a - b);
  if (orders.some((order, index) => order !== index + 1)) {
    throw legalError('NON_CONTIGUOUS_SIGNING_ORDER', 'Signing order must start at one without gaps');
  }
  return normalized.sort((a, b) => a.signingOrder - b.signingOrder);
}

function assertTemplateIdentity(templateKey) {
  const key = String(templateKey || '').trim();
  if (!TEMPLATE_KEY_RE.test(key)) {
    throw legalError('INVALID_TEMPLATE_KEY', 'Invalid legal template key');
  }
  return key;
}

export function normalizeLegalSubjectType(value) {
  const subjectType = String(value || '').trim();
  if (!SUBJECT_TYPE_RE.test(subjectType)) {
    throw legalError('INVALID_SUBJECT_TYPE', 'Invalid legal document subject type');
  }
  return subjectType;
}

function normalizeTemplateRoles(roles) {
  if (!Array.isArray(roles) || roles.length === 0) {
    throw legalError('LEGAL_TEMPLATE_ROLES_REQUIRED', 'An ordered role list is required');
  }
  const normalized = roles.map((role) => String(role || '').trim());
  if (normalized.some((role) => !ROLE_RE.test(role))
      || new Set(normalized).size !== normalized.length) {
    throw legalError('INVALID_LEGAL_TEMPLATE_ROLES', 'Template roles must be unique normalized values');
  }
  return normalized;
}

export async function listLegalTemplates({ status = null, templateKey = null } = {}) {
  const params = [];
  const filters = [];
  if (status) {
    if (!['draft', 'approved', 'retired'].includes(status)) {
      throw legalError('INVALID_TEMPLATE_STATUS', 'Invalid legal template status');
    }
    params.push(status);
    filters.push(`status = $${params.length}`);
  }
  if (templateKey) {
    params.push(assertTemplateIdentity(templateKey));
    filters.push(`template_key = $${params.length}`);
  }
  const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT id, template_key, document_type, version, locale, title_ar,
            content_json, participant_roles_json, content_hash, status,
            effective_at, approved_at, approved_by, approved_by_role,
            retired_at, retirement_reason, created_at, updated_at
       FROM legal_document_templates
       ${where}
      ORDER BY template_key, locale, version DESC`,
    params,
  );
  return rows;
}

export async function createDraftLegalTemplate({
  templateKey,
  documentType,
  version,
  locale = 'ar',
  titleAr,
  content,
  participantRoles,
  createdBy,
  createdByRole,
} = {}) {
  const key = assertTemplateIdentity(templateKey);
  const type = String(documentType || '').trim();
  const normalizedVersion = Number(version);
  const normalizedLocale = String(locale || '').trim().toLowerCase();
  const title = String(titleAr || '').trim();
  const roles = normalizeTemplateRoles(participantRoles);
  const body = validateJsonSize(content, 'LEGAL_TEMPLATE_CONTENT_TOO_LARGE');
  if (!TEMPLATE_KEY_RE.test(type)
      || !Number.isSafeInteger(normalizedVersion)
      || normalizedVersion < 1
      || !['ar', 'en'].includes(normalizedLocale)
      || !title) {
    throw legalError('INVALID_LEGAL_TEMPLATE', 'Legal template identity is invalid');
  }
  const template = {
    template_key: key,
    document_type: type,
    version: normalizedVersion,
    locale: normalizedLocale,
    title_ar: title,
    content_json: body,
    participant_roles_json: roles,
  };
  const contentHash = computeTemplateContentHash(template);
  const { rows } = await query(
    `INSERT INTO legal_document_templates (
       template_key, document_type, version, locale, title_ar,
       content_json, participant_roles_json, content_hash, status,
       created_by, created_by_role
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, 'draft', $9, $10)
     RETURNING *`,
    [
      key, type, normalizedVersion, normalizedLocale, title,
      JSON.stringify(body), JSON.stringify(roles), contentHash,
      requireUuid(createdBy, 'INVALID_TEMPLATE_ACTOR'), String(createdByRole || 'super_admin'),
    ],
  );
  return rows[0];
}

export async function approveDraftLegalTemplate({
  templateId,
  approvedBy,
  approvedByRole,
  effectiveAt = new Date(),
} = {}) {
  const id = requireUuid(templateId, 'INVALID_TEMPLATE_ID');
  const actor = requireUuid(approvedBy, 'INVALID_TEMPLATE_ACTOR');
  const effectiveDate = effectiveAt instanceof Date ? effectiveAt : new Date(effectiveAt);
  if (Number.isNaN(effectiveDate.getTime())) {
    throw legalError('INVALID_EFFECTIVE_DATE', 'Invalid template effective date');
  }
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM legal_document_templates WHERE id = $1 FOR UPDATE',
      [id],
    );
    const template = rows[0];
    if (!template) {
      throw legalError('LEGAL_TEMPLATE_NOT_FOUND', 'Legal template not found', 404);
    }
    if (template.status !== 'draft') {
      throw legalError('LEGAL_TEMPLATE_NOT_DRAFT', 'Only a draft template can be approved', 409);
    }
    if (computeTemplateContentHash(template) !== template.content_hash) {
      throw legalError('LEGAL_TEMPLATE_HASH_MISMATCH', 'Template content hash mismatch', 409);
    }
    const updated = await client.query(
      `UPDATE legal_document_templates
          SET status = 'approved', effective_at = $2,
              approved_at = NOW(), approved_by = $3, approved_by_role = $4
        WHERE id = $1 AND status = 'draft'
        RETURNING *`,
      [id, effectiveDate, actor, String(approvedByRole || 'super_admin')],
    );
    if (updated.rows.length !== 1) {
      throw legalError('LEGAL_TEMPLATE_APPROVAL_CONFLICT', 'Template approval conflict', 409);
    }
    await client.query('COMMIT');
    resetLegalDocumentReadinessCache();
    return updated.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function retireApprovedLegalTemplate({
  templateId,
  retiredBy,
  retiredByRole,
  reason,
} = {}) {
  const id = requireUuid(templateId, 'INVALID_TEMPLATE_ID');
  const actor = requireUuid(retiredBy, 'INVALID_TEMPLATE_ACTOR');
  const retirementReason = String(reason || '').trim();
  if (!retirementReason) {
    throw legalError('RETIREMENT_REASON_REQUIRED', 'A retirement reason is required');
  }
  const { rows } = await query(
    `UPDATE legal_document_templates
        SET status = 'retired', retired_at = NOW(), retired_by = $2,
            retired_by_role = $3, retirement_reason = $4
      WHERE id = $1 AND status = 'approved'
      RETURNING *`,
    [id, actor, String(retiredByRole || 'super_admin'), retirementReason],
  );
  if (rows.length !== 1) {
    throw legalError('LEGAL_TEMPLATE_NOT_APPROVED', 'Only an approved template can be retired', 409);
  }
  resetLegalDocumentReadinessCache();
  return rows[0];
}

export async function getLegalDocumentSchemaReadiness({
  forceRefresh = false,
  executeQuery = query,
  now = Date.now(),
} = {}) {
  const at = Number(now);
  if (!forceRefresh && readinessCache && at - readinessCache.checkedAt < READINESS_TTL_MS) {
    return readinessCache.result;
  }
  if (readinessRefresh) { return readinessRefresh; }
  const refresh = (async () => {
    let result;
    try {
      const { rows } = await executeQuery(
        `SELECT
           (SELECT COUNT(*) = $1::int
              FROM unnest($2::text[]) AS expected(name)
             WHERE to_regclass('public.' || expected.name) IS NOT NULL) AS tables_ready,
           (SELECT COUNT(*) = $3::int
              FROM pg_attribute a
             WHERE a.attrelid = to_regclass('public.legal_document_instances')
               AND a.attname = ANY($4::text[])
               AND a.attnum > 0
               AND NOT a.attisdropped) AS columns_ready`,
        [
          REQUIRED_TABLES.length,
          REQUIRED_TABLES,
          REQUIRED_INSTANCE_COLUMNS.length,
          REQUIRED_INSTANCE_COLUMNS,
        ],
      );
      const ready = rows[0]?.tables_ready === true && rows[0]?.columns_ready === true;
      result = Object.freeze({
        ready,
        code: ready ? null : 'LEGAL_DOCUMENT_SCHEMA_NOT_READY',
        checked_at: new Date(at).toISOString(),
      });
    } catch {
      result = Object.freeze({
        ready: false,
        code: 'LEGAL_DOCUMENT_SCHEMA_NOT_READY',
        checked_at: new Date(at).toISOString(),
      });
    }
    readinessCache = { checkedAt: at, result };
    return result;
  })();
  readinessRefresh = refresh;
  try {
    return await refresh;
  } finally {
    if (readinessRefresh === refresh) { readinessRefresh = null; }
  }
}

export function resetLegalDocumentReadinessCache() {
  readinessCache = null;
  readinessRefresh = null;
}

export async function getApprovedTemplateReadiness({
  templateKey = null,
  executeQuery = query,
} = {}) {
  try {
    const params = [];
    const keyFilter = templateKey ? 'AND template_key = $1' : '';
    if (templateKey) { params.push(assertTemplateIdentity(templateKey)); }
    const { rows } = await executeQuery(
      `SELECT EXISTS (
         SELECT 1
           FROM legal_document_templates
          WHERE status = 'approved'
            AND effective_at IS NOT NULL
            AND effective_at <= NOW()
            AND retired_at IS NULL
            ${keyFilter}
       ) AS ready`,
      params,
    );
    return Object.freeze({
      ready: rows[0]?.ready === true,
      code: rows[0]?.ready === true ? null : 'LEGAL_DOCUMENT_TEMPLATE_NOT_APPROVED',
    });
  } catch {
    return Object.freeze({ ready: false, code: 'LEGAL_DOCUMENT_TEMPLATE_NOT_APPROVED' });
  }
}

export async function getLegalDocumentOperationalReadiness({ templateKey = null } = {}) {
  const [schema, template] = await Promise.all([
    getLegalDocumentSchemaReadiness(),
    getApprovedTemplateReadiness({ templateKey }),
  ]);
  return getLegalDocumentsReadiness({
    documentSchemaReady: schema.ready === true,
    approvedTemplateReady: template.ready === true,
  });
}

export async function getApprovedTemplateParticipantRoles(templateKey) {
  const key = assertTemplateIdentity(templateKey);
  const { rows } = await query(
    `SELECT participant_roles_json
       FROM legal_document_templates
      WHERE template_key = $1
        AND status = 'approved'
        AND effective_at IS NOT NULL
        AND effective_at <= NOW()
        AND retired_at IS NULL
      ORDER BY effective_at DESC, created_at DESC
      LIMIT 1`,
    [key],
  );
  if (!rows[0]) {
    throw legalError('LEGAL_TEMPLATE_NOT_APPROVED', 'No approved legal template is available', 503);
  }
  return normalizeTemplateRoles(rows[0].participant_roles_json);
}

export async function createInstanceFromApprovedTemplate({
  templateKey,
  subjectType,
  subjectId,
  amount = null,
  currency = 'SAR',
  amountWordsAr = null,
  payloadSnapshot = {},
  participants,
  retentionUntil = null,
  supersedesInstanceId = null,
  transactionClient = null,
} = {}) {
  const key = assertTemplateIdentity(templateKey);
  const normalizedSubjectType = normalizeLegalSubjectType(subjectType);
  const subject = requireUuid(subjectId, 'INVALID_SUBJECT_ID');
  const normalizedCurrency = String(currency || '').trim().toUpperCase();
  if (!CURRENCY_RE.test(normalizedCurrency)) {
    throw legalError('INVALID_CURRENCY', 'Currency must be an ISO 4217 code');
  }
  const hasAmount = amount !== null && amount !== undefined;
  if (hasAmount && String(amountWordsAr || '').trim() === '') {
    throw legalError('AMOUNT_WORDS_REQUIRED', 'The Arabic amount in words is required');
  }
  const storedCurrency = hasAmount ? normalizedCurrency : null;
  const normalizedParticipants = normalizeParticipants(participants);
  const snapshot = validateJsonSize(payloadSnapshot, 'PAYLOAD_TOO_LARGE');
  const ownsTransaction = !transactionClient;
  const client = transactionClient || await getClient();
  try {
    if (ownsTransaction) { await client.query('BEGIN'); }
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1 || $2 || $3::text, 0))',
      [key, normalizedSubjectType, subject],
    );
    const existing = await client.query(
      `SELECT * FROM legal_document_instances
        WHERE template_key = $1 AND subject_type = $2 AND subject_id = $3
          AND status IN ('awaiting_acceptance', 'fully_accepted', 'completed')
        ORDER BY issued_at DESC
        LIMIT 1`,
      [key, normalizedSubjectType, subject],
    );
    if (existing.rows[0]) {
      if (ownsTransaction) { await client.query('COMMIT'); }
      return { instance: existing.rows[0], created: false };
    }

    const templateResult = await client.query(
      `SELECT * FROM legal_document_templates
        WHERE template_key = $1
          AND status = 'approved'
          AND effective_at IS NOT NULL
          AND effective_at <= NOW()
          AND retired_at IS NULL
        ORDER BY effective_at DESC, created_at DESC
        LIMIT 1
        FOR SHARE`,
      [key],
    );
    const template = templateResult.rows[0];
    if (!template) {
      throw legalError('LEGAL_TEMPLATE_NOT_APPROVED', 'No approved legal template is available', 503);
    }
    const computedTemplateHash = computeTemplateContentHash(template);
    if (!HASH_RE.test(String(template.content_hash || ''))
        || computedTemplateHash !== template.content_hash) {
      throw legalError('LEGAL_TEMPLATE_HASH_MISMATCH', 'Approved template hash does not match its content', 409);
    }

    const roleRules = Array.isArray(template.participant_roles_json)
      ? template.participant_roles_json
      : [];
    const expectedRoles = roleRules.map((rule) => String(rule.role || rule));
    if (expectedRoles.length > 0
        && stableStringify(expectedRoles) !== stableStringify(normalizedParticipants.map((item) => item.role))) {
      throw legalError('LEGAL_TEMPLATE_ROLE_MISMATCH', 'Participant roles do not match the approved template', 409);
    }

    const memberIds = normalizedParticipants.map((item) => item.memberId);
    const memberResult = await client.query(
      `SELECT id, COALESCE(NULLIF(full_name_ar, ''), NULLIF(full_name, ''), full_name_en) AS display_name,
              regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g') AS phone_digits
         FROM members
        WHERE id = ANY($1::uuid[])`,
      [memberIds],
    );
    const members = new Map(memberResult.rows.map((member) => [String(member.id), member]));
    if (members.size !== new Set(memberIds).size) {
      throw legalError('LEGAL_PARTICIPANT_NOT_FOUND', 'One or more participants do not exist', 409);
    }

    const instanceId = crypto.randomUUID();
    const documentNumber = `LD-${new Date().getUTCFullYear()}-${instanceId.slice(0, 8).toUpperCase()}`;
    const participantRows = normalizedParticipants.map((participant) => {
      const member = members.get(participant.memberId);
      return {
        id: crypto.randomUUID(),
        member_id: participant.memberId,
        role: participant.role,
        signing_order: participant.signingOrder,
        display_name_snapshot: member.display_name || '',
        phone_last4: String(member.phone_digits || '').slice(-4),
      };
    });
    const templateSnapshot = {
      title_ar: template.title_ar,
      locale: template.locale,
      content_json: template.content_json,
      participant_roles_json: template.participant_roles_json,
      data: snapshot,
    };
    validateJsonSize(templateSnapshot, 'PAYLOAD_TOO_LARGE');
    const instanceForHash = {
      id: instanceId,
      document_number: documentNumber,
      template_key: template.template_key,
      template_version: template.version,
      template_content_hash: template.content_hash,
      subject_type: normalizedSubjectType,
      subject_id: subject,
      amount,
      currency: storedCurrency,
      amount_words_ar: amountWordsAr,
      payload_snapshot: templateSnapshot,
      participants: participantRows,
    };
    const documentHash = computeInstanceDocumentHash(instanceForHash);

    const inserted = await client.query(
      `INSERT INTO legal_document_instances (
         id, document_number, template_id, template_key, template_version,
         template_content_hash, subject_type, subject_id, status,
         payload_snapshot, document_hash, amount, currency, amount_words_ar,
         supersedes_instance_id, retention_until,
         template_locale, template_title_ar, template_content_json,
         participant_roles_json_snapshot
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, 'draft',
         $9::jsonb, NULL, $10, $11, $12,
         $13, $14,
         $15, $16, $17::jsonb,
         $18::jsonb
       ) RETURNING *`,
      [
        instanceId, documentNumber, template.id, template.template_key, template.version,
        template.content_hash, normalizedSubjectType, subject, JSON.stringify(templateSnapshot),
        amount, storedCurrency, hasAmount ? amountWordsAr : null,
        supersedesInstanceId ? requireUuid(supersedesInstanceId) : null, retentionUntil,
        template.locale, template.title_ar, JSON.stringify(template.content_json),
        JSON.stringify(template.participant_roles_json),
      ],
    );
    for (const participant of participantRows) {
      await client.query(
        `INSERT INTO legal_document_participants (
           id, instance_id, member_id, role, signing_order,
           display_name_snapshot, phone_last4, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')`,
        [
          participant.id, instanceId, participant.member_id, participant.role,
          participant.signing_order, participant.display_name_snapshot, participant.phone_last4,
        ],
      );
    }
    const issued = await client.query(
      `UPDATE legal_document_instances
          SET status = 'awaiting_acceptance',
              document_hash = $2,
              issued_at = NOW()
        WHERE id = $1 AND status = 'draft'
        RETURNING *`,
      [instanceId, documentHash],
    );
    if (issued.rows.length !== 1) {
      throw legalError('LEGAL_DOCUMENT_ISSUE_CONFLICT', 'Document could not be issued', 409);
    }
    const firstParticipant = participantRows.find((participant) => Number(participant.signing_order) === 1);
    if (firstParticipant) {
      await enqueueTransactionalMemberEvent(client, {
        memberId: firstParticipant.member_id,
        logicalEventKey: `legal-document-signature-requested:${instanceId}:${firstParticipant.id}`,
        templateKey: 'legal_document_signature_requested',
        templateVersion: 1,
        language: 'ar',
        templateVariables: {
          document_number: documentNumber,
          participant_role: firstParticipant.role,
        },
        preferenceColumn: 'document_signature_requests',
        priority: 'high',
        relatedId: instanceId,
        relatedType: 'legal_document',
        actionUrl: `/legal-documents/${instanceId}`,
        data: {
          type: 'legal_document_signature_requested',
          instance_id: instanceId,
          participant_role: firstParticipant.role,
        },
      });
    }
    if (ownsTransaction) { await client.query('COMMIT'); }
    return {
      instance: { ...inserted.rows[0], ...issued.rows[0], participants: participantRows },
      created: true,
    };
  } catch (error) {
    if (ownsTransaction) { await client.query('ROLLBACK'); }
    throw error;
  } finally {
    if (ownsTransaction) { client.release(); }
  }
}

export async function listMemberDocuments(memberId) {
  const member = requireUuid(memberId, 'INVALID_MEMBER_ID');
  const { rows } = await query(
    `SELECT i.id, i.document_number, i.template_key, i.template_version,
            i.subject_type, i.subject_id, i.status, i.amount, i.currency,
            i.amount_words_ar, i.document_hash, i.issued_at, i.completed_at,
            p.id AS participant_id, p.role AS participant_role,
            p.signing_order, p.status AS participant_status, p.accepted_at
       FROM legal_document_instances i
       JOIN legal_document_participants p ON p.instance_id = i.id
      WHERE p.member_id = $1
      ORDER BY i.issued_at DESC`,
    [member],
  );
  return rows;
}

async function loadMemberDocument(instanceId, memberId, executor = query, lock = false) {
  const id = requireUuid(instanceId, 'INVALID_DOCUMENT_ID');
  const member = requireUuid(memberId, 'INVALID_MEMBER_ID');
  const lockClause = lock ? 'FOR UPDATE OF i, p' : '';
  const { rows } = await executor(
    `SELECT i.*, p.id AS participant_id, p.member_id AS participant_member_id,
            p.role AS participant_role, p.signing_order,
            p.display_name_snapshot, p.phone_last4,
            p.status AS participant_status, p.accepted_at AS participant_accepted_at
       FROM legal_document_instances i
       JOIN legal_document_participants p ON p.instance_id = i.id
      WHERE i.id = $1 AND p.member_id = $2
      ${lockClause}`,
    [id, member],
  );
  return rows[0] || null;
}

async function loadInstanceParticipants(instanceId, executor = query, lock = false) {
  const lockClause = lock ? 'FOR UPDATE' : '';
  const { rows } = await executor(
    `SELECT * FROM legal_document_participants
      WHERE instance_id = $1
      ORDER BY signing_order ASC
      ${lockClause}`,
    [instanceId],
  );
  return rows;
}

export async function getMemberDocument(instanceId, memberId) {
  const instance = await loadMemberDocument(instanceId, memberId);
  if (!instance) { return null; }
  const [participants, acceptanceResult] = await Promise.all([
    loadInstanceParticipants(instance.id),
    query(
      `SELECT id, participant_id, participant_role, accepted_at, method,
              receipt_number, document_hash, template_version
         FROM legal_document_acceptances
        WHERE instance_id = $1
        ORDER BY accepted_at ASC`,
      [instance.id],
    ),
  ]);
  return publicInstance({ ...instance, participants, acceptances: acceptanceResult.rows });
}

function assertParticipantMayAccept(instance, participant, participants) {
  if (instance.status !== LEGAL_DOCUMENT_STATUS.AWAITING_ACCEPTANCE) {
    throw legalError('DOCUMENT_NOT_ACCEPTABLE', 'The document is not awaiting acceptance', 409);
  }
  if (participant.status === 'accepted') {
    throw legalError('DOCUMENT_ALREADY_ACCEPTED', 'This participant already accepted the document', 409);
  }
  const earlierPending = participants.some((candidate) => (
    Number(candidate.signing_order) < Number(participant.signing_order)
      && candidate.status !== 'accepted'
  ));
  if (earlierPending) {
    throw legalError('DOCUMENT_ACCEPTANCE_OUT_OF_ORDER', 'An earlier participant must accept first', 409);
  }
  const recomputed = computeInstanceDocumentHash({ ...instance, participants });
  if (recomputed !== instance.document_hash) {
    throw legalError('DOCUMENT_HASH_MISMATCH', 'The document content has changed', 409);
  }
}

async function memberPhone(memberId, executor = query) {
  const { rows } = await executor(
    'SELECT phone FROM members WHERE id = $1 AND COALESCE(is_active, true) = true LIMIT 1',
    [memberId],
  );
  const phone = normalizeToE164(rows[0]?.phone);
  if (!phone) {
    throw legalError('MEMBER_PHONE_NOT_AVAILABLE', 'No verified mobile number is available', 409);
  }
  return phone;
}

function documentSubject(instance, participant) {
  return Object.freeze({
    subjectType: 'legal_document_instance',
    subjectId: instance.id,
    participantRole: participant.participant_role || participant.role,
    templateVersion: String(instance.template_version),
    documentHash: instance.document_hash,
  });
}

export async function issueDocumentAcceptanceChallenge({
  instanceId,
  memberId,
  ipAddress = 'unknown',
  installationId = null,
} = {}) {
  const instance = await loadMemberDocument(instanceId, memberId);
  if (!instance) {
    throw legalError('DOCUMENT_NOT_FOUND', 'Document not found', 404);
  }
  const participants = await loadInstanceParticipants(instance.id);
  const participant = participants.find((item) => String(item.id) === String(instance.participant_id));
  assertParticipantMayAccept(instance, participant, participants);
  const phone = await memberPhone(memberId);
  await consumeOtpRequestRateLimits({
    phoneE164: phone,
    ipAddress,
    memberId,
    installationId,
    purpose: OTP_PURPOSE.DOCUMENT_ACCEPTANCE,
  });
  const challenge = await issueChallenge({
    purpose: OTP_PURPOSE.DOCUMENT_ACCEPTANCE,
    phone,
    memberId,
    subject: documentSubject(instance, participant),
    ttlSeconds: 5 * 60,
    maxAttempts: 5,
  });
  return {
    challenge,
    instance,
    participant,
    phoneE164: phone,
  };
}

export async function verifyAndAcceptDocument({
  instanceId,
  memberId,
  challengeId,
  code,
  ipAddress = null,
  userAgent = null,
} = {}, deps = {}) {
  const verifyOtp = deps.verifyOtp || verifyDocumentChallengeInTransaction;
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const instance = await loadMemberDocument(
      instanceId,
      memberId,
      (...args) => client.query(...args),
      true,
    );
    if (!instance) {
      throw legalError('DOCUMENT_NOT_FOUND', 'Document not found', 404);
    }
    const participants = await loadInstanceParticipants(
      instance.id,
      (...args) => client.query(...args),
      true,
    );
    const participant = participants.find((item) => String(item.id) === String(instance.participant_id));
    if (!participant) {
      throw legalError('DOCUMENT_PARTICIPANT_NOT_FOUND', 'Document participant not found', 403);
    }
    assertParticipantMayAccept(instance, participant, participants);
    const phone = await memberPhone(memberId, (...args) => client.query(...args));
    const verification = await verifyOtp({
      client,
      challengeId,
      code,
      phone,
      expectedMemberId: memberId,
      subject: documentSubject(instance, participant),
    });
    if (verification.ok !== true) {
      await client.query('COMMIT');
      return { ok: false, code: verification.code || OTP_CHALLENGE_CODES.WRONG_CODE };
    }

    const receiptNumber = `LAR-${crypto.randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase()}`;
    const userAgentHash = userAgent ? sha256(String(userAgent).slice(0, 2048)) : null;
    const accepted = await client.query(
      `INSERT INTO legal_document_acceptances (
         instance_id, participant_id, member_id, participant_role,
         otp_challenge_id, template_version, document_hash,
         ip_address, user_agent_hash, method, receipt_number
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'sms_otp', $10)
       ON CONFLICT (otp_challenge_id) DO NOTHING
       RETURNING *`,
      [
        instance.id, participant.id, memberId, participant.role,
        verification.challenge.id, instance.template_version, instance.document_hash,
        ipAddress, userAgentHash, receiptNumber,
      ],
    );
    if (accepted.rows.length === 0) {
      throw legalError('DOCUMENT_ACCEPTANCE_REPLAY', 'This OTP acceptance was already recorded', 409);
    }
    const nextParticipant = participants.find((candidate) => (
      Number(candidate.signing_order) === Number(participant.signing_order) + 1
    ));
    if (nextParticipant) {
      await enqueueTransactionalMemberEvent(client, {
        memberId: nextParticipant.member_id,
        logicalEventKey: `legal-document-signature-requested:${instance.id}:${nextParticipant.id}`,
        templateKey: 'legal_document_signature_requested',
        templateVersion: 1,
        language: 'ar',
        templateVariables: {
          document_number: instance.document_number,
          participant_role: nextParticipant.role,
        },
        preferenceColumn: 'document_signature_requests',
        priority: 'high',
        relatedId: instance.id,
        relatedType: 'legal_document',
        actionUrl: `/legal-documents/${instance.id}`,
        data: {
          type: 'legal_document_signature_requested',
          instance_id: instance.id,
          participant_role: nextParticipant.role,
        },
      });
    }
    await client.query('COMMIT');
    return {
      ok: true,
      receipt: {
        id: accepted.rows[0].id,
        receipt_number: accepted.rows[0].receipt_number,
        instance_id: instance.id,
        participant_role: participant.role,
        template_version: instance.template_version,
        document_hash: instance.document_hash,
        accepted_at: accepted.rows[0].accepted_at,
      },
      fully_accepted: !nextParticipant,
      completed: false,
      final_pdf_pending: !nextParticipant,
      next_participant_role: nextParticipant?.role || null,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function loadInternalDocument(instanceId, executor = query, lock = false) {
  const id = requireUuid(instanceId, 'INVALID_DOCUMENT_ID');
  const lockClause = lock ? 'FOR UPDATE' : '';
  const { rows } = await executor(
    `SELECT * FROM legal_document_instances WHERE id = $1 ${lockClause}`,
    [id],
  );
  if (!rows[0]) { return null; }
  const instance = rows[0];
  const [participants, acceptances] = await Promise.all([
    loadInstanceParticipants(id, executor, lock),
    executor(
      `SELECT id, instance_id, participant_id, member_id, participant_role,
              template_version, document_hash, accepted_at, method, receipt_number
         FROM legal_document_acceptances
        WHERE instance_id = $1
        ORDER BY accepted_at ASC`,
      [id],
    ).then((result) => result.rows),
  ]);
  return { ...instance, participants, acceptances };
}

/**
 * Persist the immutable final PDF after the last atomic acceptance. Filesystem
 * storage cannot join the PostgreSQL transaction, so this step is idempotent
 * and retryable. A storage failure leaves the instance `fully_accepted`; it can
 * never erase or fake an acceptance and a later retry can finish the artifact.
 */
export async function finalizeAcceptedDocument({
  instanceId,
  completedBy,
  completedByRole = 'member',
} = {}) {
  const actorId = requireUuid(completedBy, 'INVALID_COMPLETION_ACTOR');
  const snapshot = await loadInternalDocument(instanceId);
  if (!snapshot) {
    throw legalError('DOCUMENT_NOT_FOUND', 'Document not found', 404);
  }
  if (snapshot.status === LEGAL_DOCUMENT_STATUS.COMPLETED && snapshot.final_pdf_path) {
    return { instance: snapshot, finalized: false, already_completed: true };
  }
  if (snapshot.status !== LEGAL_DOCUMENT_STATUS.FULLY_ACCEPTED) {
    throw legalError('DOCUMENT_NOT_FULLY_ACCEPTED', 'Document is not fully accepted', 409);
  }
  const buffer = await generateLegalDocumentPdfBuffer(snapshot);
  const pdfHash = sha256(buffer);
  const upload = await uploadToSupabase({
    buffer,
    originalname: `${snapshot.document_number}.pdf`,
    size: buffer.length,
    mimetype: 'application/pdf',
  }, snapshot.id, 'legal-records');

  const client = await getClient();
  let committed = false;
  try {
    await client.query('BEGIN');
    const current = await client.query(
      'SELECT * FROM legal_document_instances WHERE id = $1 FOR UPDATE',
      [snapshot.id],
    );
    const instance = current.rows[0];
    if (instance?.status === LEGAL_DOCUMENT_STATUS.COMPLETED && instance.final_pdf_path) {
      await client.query('COMMIT');
      committed = true;
      await deleteFromSupabase(upload.path);
      return { instance, finalized: false, already_completed: true };
    }
    if (!instance
        || instance.status !== LEGAL_DOCUMENT_STATUS.FULLY_ACCEPTED
        || instance.document_hash !== snapshot.document_hash) {
      throw legalError('DOCUMENT_FINALIZATION_CONFLICT', 'Document changed before PDF finalization', 409);
    }
    const updated = await client.query(
      `UPDATE legal_document_instances
          SET status = 'completed',
              completed_at = NOW(),
              completed_by = $2,
              completed_by_role = $3,
              final_pdf_path = $4,
              final_pdf_hash = $5,
              final_pdf_size = $6,
              final_pdf_generated_at = NOW()
        WHERE id = $1 AND status = 'fully_accepted'
        RETURNING *`,
      [snapshot.id, actorId, completedByRole, upload.path, pdfHash, buffer.length],
    );
    if (updated.rows.length !== 1) {
      throw legalError('DOCUMENT_FINALIZATION_CONFLICT', 'Document could not be finalized', 409);
    }
    await client.query('COMMIT');
    committed = true;
    void notifyLegalDocumentCompleted(updated.rows[0], snapshot.participants);
    return { instance: updated.rows[0], finalized: true, already_completed: false };
  } catch (error) {
    if (!committed) {
      await client.query('ROLLBACK');
      try { await deleteFromSupabase(upload.path); } catch { /* best-effort own-file cleanup */ }
    }
    throw error;
  } finally {
    client.release();
  }
}

// Tell every participant the signed final document is ready. Runs only after
// the finalization commit and never throws into the signing flow.
export async function notifyLegalDocumentCompleted(instance, participants = []) {
  try {
    const memberIds = [...new Set((participants || []).map((p) => p?.member_id).filter(Boolean).map(String))];
    if (!instance?.id || memberIds.length === 0) { return { notified: 0 }; }
    const { createMemberNotification } = await import('./notificationService.js');
    const title = String(instance.template_title_ar || 'المستند').trim() || 'المستند';
    let notified = 0;
    for (const memberId of memberIds) {
      try {
        await createMemberNotification(memberId, {
          title: 'اكتمل توقيع المستند',
          body: `اكتمل توقيع جميع الأطراف على "${title}" رقم ${instance.document_number}. النسخة النهائية جاهزة للاطلاع والتنزيل.`,
          type: 'legal_document_completed',
          priority: 'normal',
          relatedId: instance.id,
          relatedType: 'legal_document',
          actionUrl: `/legal-documents/${instance.id}`,
          data: { instance_id: instance.id },
        });
        notified++;
      } catch { /* best-effort per participant */ }
    }
    return { notified };
  } catch {
    return { notified: 0 };
  }
}

export async function getMemberDocumentPdf(instanceId, memberId) {
  const authorized = await loadMemberDocument(instanceId, memberId);
  if (!authorized) { return null; }
  const document = await loadInternalDocument(authorized.id);
  if (document.status === LEGAL_DOCUMENT_STATUS.COMPLETED && document.final_pdf_path) {
    const buffer = await readFile(document.final_pdf_path);
    if (!buffer || sha256(buffer) !== document.final_pdf_hash) {
      throw legalError('FINAL_PDF_INTEGRITY_FAILED', 'Stored final PDF failed integrity verification', 500);
    }
    return { document, buffer, immutable: true };
  }
  return {
    document: publicInstance(document),
    buffer: await generateLegalDocumentPdfBuffer(publicInstance(document)),
    immutable: false,
  };
}

export default {
  LEGAL_DOCUMENT_STATUS,
  LEGAL_SUBJECT_TYPE,
  stableStringify,
  computeTemplateContentHash,
  computeInstanceDocumentHash,
  normalizeLegalSubjectType,
  listLegalTemplates,
  createDraftLegalTemplate,
  approveDraftLegalTemplate,
  retireApprovedLegalTemplate,
  getLegalDocumentSchemaReadiness,
  getApprovedTemplateReadiness,
  getLegalDocumentOperationalReadiness,
  getApprovedTemplateParticipantRoles,
  createInstanceFromApprovedTemplate,
  listMemberDocuments,
  getMemberDocument,
  issueDocumentAcceptanceChallenge,
  verifyAndAcceptDocument,
  finalizeAcceptedDocument,
  getMemberDocumentPdf,
};
