import { getChallengeStoreReadiness, recordChallengeDelivery } from '../services/otpChallengeService.js';
import {
  getLegalDocumentOperationalReadiness,
  getMemberDocumentPdf,
  getMemberDocument,
  finalizeAcceptedDocument,
  issueDocumentAcceptanceChallenge,
  listMemberDocuments,
  verifyAndAcceptDocument,
} from '../services/legalDocumentService.js';
import { isOtpProviderReady } from '../services/otpDeliveryService.js';

import { getDocumentOtpReadiness, deliverDocumentOtp } from '../services/documentOtpDeliveryService.js';

import { log } from '../utils/logger.js';

const INSTALLATION_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const OTP_RE = /^\d{6}$/;

function installationId(req) {
  const value = String(req.get?.('x-installation-id') || '').trim();
  return INSTALLATION_ID_RE.test(value) ? value : null;
}

function maskPhone(phoneE164) {
  return `${phoneE164.slice(0, 4)}••••••${phoneE164.slice(-3)}`;
}

function safeError(res, error, fallbackMessage = 'تعذر معالجة المستند') {
  if (error?.code === 'OTP_RATE_LIMITED') {
    res.set?.('Retry-After', String(error.retryAfterSeconds || 60));
    return res.status(429).json({
      success: false,
      code: 'OTP_RATE_LIMITED',
      message: 'يرجى الانتظار قبل طلب رمز جديد',
      retry_after_seconds: error.retryAfterSeconds || 60,
    });
  }
  if (error?.code === 'DOCUMENT_OTP_DELIVERY_FAILED') {
    return res.status(503).json({ success: false, code: error.code,
      message: 'تعذر إرسال رمز التحقق عبر القنوات المتاحة. يرجى المحاولة لاحقًا.' });
  }
  const status = Number(error?.statusCode) || 500;
  const safeCodes = new Set([
    'DOCUMENT_NOT_FOUND',
    'DOCUMENT_NOT_ACCEPTABLE',
    'DOCUMENT_ALREADY_ACCEPTED',
    'DOCUMENT_ACCEPTANCE_OUT_OF_ORDER',
    'DOCUMENT_HASH_MISMATCH',
    'DOCUMENT_NOT_FULLY_ACCEPTED',
    'DOCUMENT_FINALIZATION_CONFLICT',
    'MEMBER_PHONE_NOT_AVAILABLE',
    'LEGAL_DOCUMENTS_DISABLED',
    'LEGAL_DOCUMENTS_SCHEMA_NOT_READY',
    'LEGAL_DOCUMENTS_TEMPLATE_NOT_APPROVED',
  ]);
  const code = safeCodes.has(error?.code) ? error.code : 'LEGAL_DOCUMENT_REQUEST_FAILED';
  if (status >= 500) {
    log.error('[legalDocuments] request failed', { code: error?.code || 'UNEXPECTED' });
  }
  return res.status(status).json({
    success: false,
    code,
    message: status >= 500 ? fallbackMessage : error.message,
  });
}

function notReadyError(result) {
  const error = new Error(result?.message || 'الخدمة غير متاحة حالياً');
  error.code = result?.code || 'LEGAL_DOCUMENTS_NOT_READY';
  error.statusCode = 503;
  return error;
}

async function synchronizeCompletedWorkflow(instance, actorId) {
  if (![
    'marriage_support_declaration',
    'marriage_support_debt_acknowledgment',
  ].includes(instance?.subject_type)) {
    return { synchronized: true, applicable: false };
  }
  const { completeLegalAcceptanceWorkflow } = await import('../services/marriageSupportService.js');
  await completeLegalAcceptanceWorkflow({
    requestId: instance.subject_id,
    legalDocumentInstanceId: instance.id,
    changedById: actorId,
  });
  return { synchronized: true, applicable: true };
}

export function createLegalDocumentHandlers(deps = {}) {
  const {
    listDocuments = listMemberDocuments,
    getDocument = getMemberDocument,
    readLegalReadiness = getLegalDocumentOperationalReadiness,
    readChallengeReadiness = getChallengeStoreReadiness,
    readOtpReadiness = getDocumentOtpReadiness,
    providerReady = isOtpProviderReady,
    issueChallenge = issueDocumentAcceptanceChallenge,
    recordDelivery = recordChallengeDelivery,
    deliverOtp = deliverDocumentOtp,
    acceptDocument = verifyAndAcceptDocument,
    finalizeDocument = finalizeAcceptedDocument,
    synchronizeWorkflow = synchronizeCompletedWorkflow,
    getPdf = getMemberDocumentPdf,
  } = deps;

  const assertReady = async () => {
    const legal = await readLegalReadiness();
    if (legal?.ready !== true) { throw notReadyError(legal); }
    const challengeStore = await readChallengeReadiness();
    const otp = readOtpReadiness({
      challengeStoreReady: challengeStore?.ready === true,
      sms: { providerAdapterReady: providerReady() === true },
    });
    if (otp?.ready !== true) { throw notReadyError(otp); }
  };

  const listMy = async (req, res) => {
    try {
      const documents = await listDocuments(req.user.id);
      return res.json({ success: true, data: documents });
    } catch (error) {
      return safeError(res, error, 'تعذر جلب المستندات');
    }
  };

  const getMy = async (req, res) => {
    try {
      const document = await getDocument(req.params.id, req.user.id);
      if (!document) {
        return res.status(404).json({
          success: false,
          code: 'DOCUMENT_NOT_FOUND',
          message: 'المستند غير موجود',
        });
      }
      return res.json({ success: true, data: document });
    } catch (error) {
      return safeError(res, error, 'تعذر جلب المستند');
    }
  };

  const requestAcceptanceChallenge = async (req, res) => {
    let issued = null;
    try {
      await assertReady();
      issued = await issueChallenge({
        instanceId: req.params.id,
        memberId: req.user.id,
        ipAddress: req.ip || req.socket?.remoteAddress || 'unknown',
        installationId: installationId(req),
      });
      let delivery;
      try {
        delivery = await deliverOtp({
          phoneE164: issued.phoneE164,
          code: issued.challenge.otp,
          purpose: 'document_acceptance',
          expiresInSeconds: 5 * 60,
        });
      } catch (error) {
        delivery = { success: false, errorCode: error?.code || 'SMS_DELIVERY_FAILED' };
      }
      await recordDelivery({
        challengeId: issued.challenge.challengeId,
        success: delivery?.success === true,
        providerMessageId: delivery?.messageId || null,
        providerStatus: delivery?.status || (delivery?.success ? 'accepted' : 'failed'),
      });
      if (delivery?.success !== true) {
        const error = new Error('تعذر إرسال رمز التحقق');
        error.code = 'DOCUMENT_OTP_DELIVERY_FAILED';
        error.statusCode = 503;
        throw error;
      }
      return res.status(202).json({
        success: true,
        challenge_id: issued.challenge.challengeId,
        masked_phone: maskPhone(issued.phoneE164),
        expires_in_seconds: delivery.expiresInSeconds ?? 5 * 60,
        delivery_channel: delivery.channel || 'unknown',
        delivery_status: delivery.deliveryStatus || 'pending',
        fallback_reason: delivery.fallbackReason || null,
        resend_after_seconds: 60,
        document_hash: issued.instance.document_hash,
        template_version: issued.instance.template_version,
        participant_role: issued.participant.role,
      });
    } catch (error) {
      return safeError(res, error, 'خدمة توقيع المستند غير متاحة حالياً');
    } finally {
      if (issued?.challenge) {
        // Explicitly release the only remaining reference to the transient OTP.
        issued.challenge.otp = undefined;
      }
    }
  };

  const verifyAndAccept = async (req, res) => {
    const challengeId = String(req.body?.challenge_id || '').trim();
    const code = String(req.body?.code || '').trim();
    if (!challengeId || !OTP_RE.test(code)) {
      return res.status(400).json({
        success: false,
        code: 'DOCUMENT_OTP_INVALID',
        message: 'رمز التحقق غير صالح أو منتهي الصلاحية',
      });
    }
    try {
      await assertReady();
      const result = await acceptDocument({
        instanceId: req.params.id,
        memberId: req.user.id,
        challengeId,
        code,
        ipAddress: req.ip || null,
        userAgent: req.get?.('user-agent') || null,
      });
      if (result.ok !== true) {
        return res.status(400).json({
          success: false,
          code: 'DOCUMENT_OTP_INVALID',
          message: 'رمز التحقق غير صالح أو منتهي الصلاحية',
        });
      }
      let finalization = null;
      if (result.fully_accepted === true) {
        try {
          finalization = await finalizeDocument({
            instanceId: req.params.id,
            completedBy: req.user.id,
            completedByRole: req.user.role || 'member',
          });
        } catch (error) {
          // Acceptance is already durable and must never be reported as failed
          // merely because private PDF storage needs a retry.
          log.error('[legalDocuments] final PDF pending retry', {
            instanceId: req.params.id,
            code: error?.code || 'FINALIZATION_FAILED',
          });
          finalization = { finalized: false, retry_required: true };
        }
      }
      const completed = finalization?.instance?.status === 'completed';
      let workflowSynchronization = null;
      if (completed) {
        try {
          workflowSynchronization = await synchronizeWorkflow(
            finalization.instance,
            req.user.id,
          );
        } catch (error) {
          log.error('[legalDocuments] completed workflow synchronization pending retry', {
            instanceId: req.params.id,
            code: error?.code || 'WORKFLOW_SYNC_FAILED',
          });
          workflowSynchronization = { synchronized: false, retry_required: true };
        }
      }
      return res.json({
        success: true,
        message: result.fully_accepted ? 'اكتملت جميع القبولات' : 'تم تسجيل قبولك',
        data: {
          ...result,
          completed,
          final_pdf_pending: result.fully_accepted === true && !completed,
          workflow_sync_pending: completed && workflowSynchronization?.synchronized === false,
        },
      });
    } catch (error) {
      return safeError(res, error, 'تعذر تسجيل القبول');
    }
  };

  const downloadPdf = async (req, res) => {
    try {
      const pdf = await getPdf(req.params.id, req.user.id);
      if (!pdf) {
        return res.status(404).json({
          success: false,
          code: 'DOCUMENT_NOT_FOUND',
          message: 'المستند غير موجود',
        });
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="legal-document-${pdf.document.document_number}.pdf"`,
      );
      res.end(pdf.buffer);
      return undefined;
    } catch (error) {
      return safeError(res, error, 'تعذر إنشاء ملف المستند');
    }
  };

  const retryFinalization = async (req, res) => {
    try {
      // Prove participant authorization before invoking the idempotent storage
      // retry. Durable acceptances must remain finalizable even if a rollout
      // flag is closed after the last signer accepted.
      const authorized = await getDocument(req.params.id, req.user.id);
      if (!authorized) {
        return res.status(404).json({
          success: false,
          code: 'DOCUMENT_NOT_FOUND',
          message: 'المستند غير موجود',
        });
      }
      const finalization = await finalizeDocument({
        instanceId: req.params.id,
        completedBy: req.user.id,
        completedByRole: req.user.role || 'member',
      });
      let workflowSynchronization = null;
      try {
        workflowSynchronization = await synchronizeWorkflow(
          finalization.instance,
          req.user.id,
        );
      } catch (error) {
        log.error('[legalDocuments] finalization workflow synchronization pending retry', {
          instanceId: req.params.id,
          code: error?.code || 'WORKFLOW_SYNC_FAILED',
        });
        workflowSynchronization = { synchronized: false, retry_required: true };
      }
      const document = await getDocument(req.params.id, req.user.id);
      return res.json({
        success: true,
        data: {
          document,
          finalized: finalization.finalized === true,
          already_completed: finalization.already_completed === true,
          workflow_sync_pending: workflowSynchronization?.synchronized === false,
        },
      });
    } catch (error) {
      return safeError(res, error, 'تعذر استكمال ملف المستند');
    }
  };

  const history = async (req, res) => {
    try {
      const document = await getDocument(req.params.id, req.user.id);
      if (!document) {
        return res.status(404).json({
          success: false,
          code: 'DOCUMENT_NOT_FOUND',
          message: 'المستند غير موجود',
        });
      }
      return res.json({
        success: true,
        data: {
          document_number: document.document_number,
          status: document.status,
          template_version: document.template_version,
          document_hash: document.document_hash,
          participants: document.participants,
          acceptances: document.acceptances,
        },
      });
    } catch (error) {
      return safeError(res, error, 'تعذر جلب سجل القبولات');
    }
  };

  return {
    listMy,
    getMy,
    requestAcceptanceChallenge,
    verifyAndAccept,
    retryFinalization,
    downloadPdf,
    history,
  };
}

const handlers = createLegalDocumentHandlers();
export const listMyLegalDocuments = handlers.listMy;
export const getMyLegalDocument = handlers.getMy;
export const requestLegalDocumentChallenge = handlers.requestAcceptanceChallenge;
export const verifyAndAcceptLegalDocument = handlers.verifyAndAccept;
export const retryLegalDocumentFinalization = handlers.retryFinalization;
export const downloadLegalDocumentPdf = handlers.downloadPdf;
export const getLegalDocumentHistory = handlers.history;

export default handlers;
