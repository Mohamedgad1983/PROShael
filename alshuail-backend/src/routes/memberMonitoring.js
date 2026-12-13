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

// Cache middleware for GET requests
const cacheMiddleware = (duration = 300) => (req, res, next) => {
  if (req.method === 'GET') {
    res.set('Cache-Control', `public, max-age=${duration}`);
  }
  next();
};

const router = express.Router();

// Get member monitoring dashboard data - simplified authentication
router.get('/', cacheMiddleware(300), authenticateToken, requireMonitoring, getMemberMonitoring);

// Export member data with filters - simplified authentication
router.get('/export', cacheMiddleware(300), authenticateToken, requireMonitoring, exportMembers);

// Get audit log for compliance tracking - simplified authentication
router.get('/audit-log', cacheMiddleware(300), authenticateToken, requireMonitoring, getAuditLog);

// Suspend a member - simplified authentication
router.post('/:id/suspend', authenticateToken, requireSuspend, suspendMember);

// Send notification to a member - simplified authentication
router.post('/:id/notify', authenticateToken, requireMonitoring, notifyMembers);

export default router;
