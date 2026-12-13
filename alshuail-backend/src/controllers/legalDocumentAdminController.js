import {
  approveDraftLegalTemplate,
  createDraftLegalTemplate,
  listLegalTemplates,
  retireApprovedLegalTemplate,
} from '../services/legalDocumentService.js';
import { log } from '../utils/logger.js';

function respondError(res, error) {
  const status = Number(error?.statusCode) || (error?.code === '23505' ? 409 : 500);
  if (status >= 500) {
    log.error('[legalDocumentAdmin] operation failed', { code: error?.code || 'UNEXPECTED' });
  }
  return res.status(status).json({
    success: false,
    code: status >= 500 ? 'LEGAL_TEMPLATE_OPERATION_FAILED' : error.code,
    message: status >= 500 ? 'تعذر تنفيذ عملية القالب القانوني' : error.message,
  });
}

export const listTemplates = async (req, res) => {
  try {
    const templates = await listLegalTemplates({
      status: req.query.status || null,
      templateKey: req.query.template_key || null,
    });
    return res.json({ success: true, data: templates });
  } catch (error) {
    return respondError(res, error);
  }
};

export const createDraftTemplate = async (req, res) => {
  try {
    const template = await createDraftLegalTemplate({
      templateKey: req.body?.template_key,
      documentType: req.body?.document_type,
      version: req.body?.version,
      locale: req.body?.locale || 'ar',
      titleAr: req.body?.title_ar,
      content: req.body?.content_json,
      participantRoles: req.body?.participant_roles,
      createdBy: req.user.id,
      createdByRole: req.user.role,
    });
    return res.status(201).json({ success: true, data: template });
  } catch (error) {
    return respondError(res, error);
  }
};

export const approveTemplate = async (req, res) => {
  try {
    const template = await approveDraftLegalTemplate({
      templateId: req.params.id,
      approvedBy: req.user.id,
      approvedByRole: req.user.role,
      effectiveAt: req.body?.effective_at ? new Date(req.body.effective_at) : new Date(),
    });
    return res.json({ success: true, data: template });
  } catch (error) {
    return respondError(res, error);
  }
};

export const retireTemplate = async (req, res) => {
  try {
    const template = await retireApprovedLegalTemplate({
      templateId: req.params.id,
      retiredBy: req.user.id,
      retiredByRole: req.user.role,
      reason: req.body?.reason,
    });
    return res.json({ success: true, data: template });
  } catch (error) {
    return respondError(res, error);
  }
};

export default { listTemplates, createDraftTemplate, approveTemplate, retireTemplate };
