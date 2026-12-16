import express from 'express';
import { resolveLegalDocumentSubject } from '../services/legalDocumentSubjectService.js';
import {
  downloadLegalDocumentPdf,
  getLegalDocumentHistory,
  getMyLegalDocument,
  listMyLegalDocuments,
  requestLegalDocumentChallenge,
  retryLegalDocumentFinalization,
  verifyAndAcceptLegalDocument,
} from '../controllers/legalDocumentController.js';
import { authenticateToken } from '../middleware/auth.js';
import { attachActorMemberIdentity } from '../middleware/actorMemberIdentity.js';

const router = express.Router();

router.use(authenticateToken);
// Legal-document participants are members. A staff account (users table) acts
// here as its explicitly linked member; unlinked accounts are unchanged.
router.use(attachActorMemberIdentity({ replaceUserId: true }));

router.get('/me', listMyLegalDocuments);
router.get('/subject/:type/:subjectId', async (req, res) => {
  try {
    const data = await resolveLegalDocumentSubject({ subjectType:req.params.type, subjectId:req.params.subjectId, memberId:req.user.id });
    return res.json({success:true,data});
  } catch (error) {
    const status = error.statusCode || 503;
    return res.status(status).json({success:false,message:status < 500 ? error.message : 'تعذر تحميل حالة الوثيقة حالياً'});
  }
});
router.get('/:id', getMyLegalDocument);
router.post('/:id/challenge', requestLegalDocumentChallenge);
router.post('/:id/verify-and-accept', verifyAndAcceptLegalDocument);
router.post('/:id/finalize', retryLegalDocumentFinalization);
router.get('/:id/pdf', downloadLegalDocumentPdf);
router.get('/:id/history', getLegalDocumentHistory);

export default router;
