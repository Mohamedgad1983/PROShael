import express from 'express';
import { getDashboardStats } from '../controllers/dashboardController.js';
import { authenticateToken } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbacMiddleware.js';

const router = express.Router();

// Fund-wide statistics are for real admin roles only. The marriage committee
// chair, witnesses, partners and members must not read them.
// (requireRole always admits super_admin as well.)
export const DASHBOARD_STATS_ROLES = Object.freeze([
  'super_admin',
  'admin',
  'financial_manager',
  'operational_manager',
  'moderator',
]);

// Browser-only cache, and only AFTER authentication + authorization: shared
// caches/proxies must never store or replay these figures across users.
export const privateCache = (duration = 300) => (req, res, next) => {
  if (req.method === 'GET') {
    res.set('Cache-Control', `private, max-age=${duration}`);
    res.set('Vary', 'Authorization');
  }
  next();
};

router.get(
  '/stats',
  authenticateToken,
  requireRole([...DASHBOARD_STATS_ROLES]),
  privateCache(300),
  getDashboardStats
);

export default router;
