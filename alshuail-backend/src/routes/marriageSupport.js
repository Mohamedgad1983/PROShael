/**
 * Marriage Support Routes
 *
 *   /api/marriage-support/*       member-side endpoints
 *   /api/admin/marriage-support/* committee chair + chairman endpoints
 *
 * Mounted from server.js.
 */

import express from 'express';
import multer from 'multer';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbacMiddleware.js';
import { attachActorMemberIdentity } from '../middleware/actorMemberIdentity.js';
import {
  getEligibility,
  create,
  cancelMy,
} from '../controllers/marriageSupportController.js';
import {
  listRequests,
  getRequest,
  searchCandidates,
  startCommitteeReview,
  linkInitiative,
  signCommittee,
  signWitness,
  reject,
  chairmanApprove,
  recordDisbursement,
} from '../controllers/adminMarriageSupportController.js';
import {
  downloadParticipantContract,
  downloadParticipantPdf,
  enterCommitteeDataSecure,
  generatePdfSecure,
  getMyParticipantRequest,
  listMyParticipantRequests,
  remindNextSigner,
  signAsParticipant,
} from '../controllers/marriageSupportParticipantController.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|pdf|webp/;
    const okMime = allowed.test(file.mimetype);
    const okExt = allowed.test(file.originalname.toLowerCase().split('.').pop());
    cb(okMime && okExt ? null : new Error('Unsupported file type'), okMime && okExt);
  },
});

// =============================================================================
// MEMBER ROUTER  (mounted at /api/marriage-support)
// =============================================================================
export const memberRouter = express.Router();

const MEMBER_ROLES = ['member', 'super_admin', 'admin', 'financial_manager', 'marriage_committee_chair', 'committee_witness'];

memberRouter.get('/eligibility-check', authenticateToken, requireRole(MEMBER_ROLES), getEligibility);
// Participant access is authorized against the request assignment itself so
// selected witnesses are not blocked by their primary JWT role.
// Staff accounts (users table) are mapped to their explicitly linked member
// row so assignments stored as members.id still match.
const actorIdentity = attachActorMemberIdentity();
memberRouter.get('/me',                authenticateToken, actorIdentity, listMyParticipantRequests);
memberRouter.get('/me/:id',            authenticateToken, actorIdentity, getMyParticipantRequest);

memberRouter.post('/',
  authenticateToken,
  requireRole(MEMBER_ROLES),
  upload.single('marriage_contract'),
  create
);

memberRouter.post('/me/:id/sign',   authenticateToken, actorIdentity, signAsParticipant);
memberRouter.get('/:id/contract',   authenticateToken, actorIdentity, downloadParticipantContract);
memberRouter.get('/:id/pdf',        authenticateToken, actorIdentity, downloadParticipantPdf);
memberRouter.delete('/me/:id',      authenticateToken, requireRole(MEMBER_ROLES), cancelMy);

// =============================================================================
// ADMIN ROUTER  (mounted at /api/admin/marriage-support)
// =============================================================================
export const adminRouter = express.Router();

export const COMMITTEE_ROLES = ['marriage_committee_chair', 'super_admin'];
// Fund-owner decision: the marriage committee chair also performs the final
// chairman approval and the disbursement. super_admin keeps both as before.
export const CHAIRMAN_ROLES = ['super_admin', 'marriage_committee_chair'];
export const VIEWERS = ['marriage_committee_chair', 'super_admin', 'admin', 'financial_manager'];
export const SIGN_WITNESS_ROLES = ['committee_witness', 'super_admin'];
const adminActorIdentity = attachActorMemberIdentity();

adminRouter.get('/',     authenticateToken, requireRole(VIEWERS), listRequests);
// Narrow witness / committee-signer picker (registered before '/:id').
adminRouter.get('/candidates', authenticateToken, requireRole(COMMITTEE_ROLES), searchCandidates);
adminRouter.get('/:id',  authenticateToken, requireRole(VIEWERS), getRequest);

// committee-chair workflow
adminRouter.post('/:id/start-review',  authenticateToken, requireRole(COMMITTEE_ROLES), adminActorIdentity, startCommitteeReview);
adminRouter.post('/:id/link-initiative', authenticateToken, requireRole(COMMITTEE_ROLES), linkInitiative);
adminRouter.post('/:id/enter-data',    authenticateToken, requireRole(COMMITTEE_ROLES), enterCommitteeDataSecure);
adminRouter.post('/:id/generate-pdf',  authenticateToken, requireRole(COMMITTEE_ROLES), generatePdfSecure);
adminRouter.post('/:id/sign-committee', authenticateToken, requireRole(COMMITTEE_ROLES), adminActorIdentity, signCommittee);
adminRouter.post('/:id/sign-witness',   authenticateToken, requireRole(SIGN_WITNESS_ROLES), adminActorIdentity, signWitness);
adminRouter.post('/:id/remind-next-signer', authenticateToken, requireRole(COMMITTEE_ROLES), remindNextSigner);
adminRouter.post('/:id/reject',        authenticateToken, requireRole([...new Set([...COMMITTEE_ROLES, ...CHAIRMAN_ROLES])]), reject);

// chairman workflow
adminRouter.post('/:id/chairman-approve', authenticateToken, requireRole(CHAIRMAN_ROLES), chairmanApprove);
adminRouter.post('/:id/disburse',         authenticateToken, requireRole(CHAIRMAN_ROLES), recordDisbursement);

export default { memberRouter, adminRouter };
