import express from 'express';
import {
  approveTemplate,
  createDraftTemplate,
  listTemplates,
  retireTemplate,
} from '../controllers/legalDocumentAdminController.js';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbacMiddleware.js';

const router = express.Router();
const LEGAL_TEMPLATE_APPROVERS = ['super_admin'];

router.use(authenticateToken, requireRole(LEGAL_TEMPLATE_APPROVERS));
router.get('/templates', listTemplates);
router.post('/templates', createDraftTemplate);
router.post('/templates/:id/approve', approveTemplate);
router.post('/templates/:id/retire', retireTemplate);

export default router;
