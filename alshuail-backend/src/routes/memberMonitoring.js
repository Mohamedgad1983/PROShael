import express from 'express';
import {
  getMemberMonitoring,
  suspendMember,
  notifyMembers,
  getAuditLog,
  exportMembers
} from '../controllers/memberMonitoringController.js';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbacMiddleware.js';

// Member monitoring is an admin screen: member data, export, suspension and
// bulk notifications must never be reachable with a member token.
const MONITORING_ROLES = ['super_admin', 'admin', 'financial_manager'];
const requireMonitoring = requireRole(MONITORING_ROLES);
const requireSuspend = requireRole(['super_admin', 'admin']);

// Responses carry member personal data behind auth: browsers and shared
// caches (CDN, proxies) must never store them.
const noStore = (req, res, next) => {
  res.set('Cache-Control', 'private, no-store, max-age=0');
  res.set('Pragma', 'no-cache');
  next();
};

const router = express.Router();

// Get member monitoring dashboard data - simplified authentication
router.get('/', noStore, authenticateToken, requireMonitoring, getMemberMonitoring);

// Export member data with filters - simplified authentication
router.get('/export', noStore, authenticateToken, requireMonitoring, exportMembers);

// Get audit log for compliance tracking - simplified authentication
router.get('/audit-log', noStore, authenticateToken, requireMonitoring, getAuditLog);

// Suspend a member - simplified authentication
router.post('/:id/suspend', authenticateToken, requireSuspend, suspendMember);

// Send notification to a member - simplified authentication
router.post('/:id/notify', authenticateToken, requireMonitoring, notifyMembers);

export default router;
