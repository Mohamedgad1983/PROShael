// VERY FIRST LINES of server.js
// Updated: 2025-10-09 - Winston logging migration completed
// Updated: 2025-10-10 - Centralized environment configuration
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { testConnection } from './src/config/database.js';
import membersRoutes from './src/routes/members.js';
import socialSecurityRoutes from './src/routes/socialSecurity.js';
import tayseerRouter from './src/routes/tayseer.js';
import tayseerStaffRouter from './src/routes/tayseerStaff.js';
import { startTayseerReminderScheduler } from './src/services/tayseerReminders.js';
import { memberRouter as loansMemberRouter, adminRouter as loansAdminRouter, broujRouter as loansBroujRouter } from './src/routes/loans.js';
import { memberRouter as marriageMemberRouter, adminRouter as marriageAdminRouter } from './src/routes/marriageSupport.js';
import paymentsRoutes from './src/routes/payments.js';
import subscriptionsRoutes from './src/routes/subscriptionRoutes.js';
import dashboardRoutes from './src/routes/dashboard.js';
import authRoutes from './src/routes/auth.js';
import occasionsRoutes from './src/routes/occasions.js';
import initiativesRoutes from './src/routes/initiatives.js';
import initiativesEnhancedRoutes from './src/routes/initiativesEnhanced.js';
import initiativeRequestsRoutes from './src/routes/initiativeRequests.js';
import newsRoutes from './src/routes/news.js';
import diyasRoutes from './src/routes/diyas.js';
import notificationsRoutes from './src/routes/notifications.js';
import testRoutes from './src/routes/testEndpoints.js';
import expensesRoutes from './src/routes/expenses.js';
import financialReportsRoutes from './src/routes/financialReports.js';
import settingsRoutes from './src/routes/settings.js';
import crisisRoutes from './src/routes/crisis.js';
import statementRoutes from './src/routes/statementRoutes.js';
import memberStatementRoutes from './src/routes/memberStatementRoutes.js';
import memberMonitoringRoutes from './src/routes/memberMonitoring.js';
import documentsRoutes from './src/routes/documents.js';
import familyTreeRoutes from './src/routes/familyTree.js';
import diyaDashboardRoutes from './src/routes/diyaDashboard.js';
import memberRoutes from "./src/routes/member.js";
import receiptsRoutes from "./src/routes/receipts.js";
import adminRoutes from './src/routes/admin.routes.js';
import approvalRoutes from './src/routes/approval.routes.js';
import familyTreeNewRoutes from './src/routes/family-tree.routes.js';
import paymentAnalyticsRoutes from './src/routes/paymentAnalyticsRoutes.js';
import memberSuspensionRoutes from './src/routes/memberSuspensionRoutes.js';
import deviceTokenRoutes from './src/routes/deviceTokenRoutes.js';
import multiRoleManagementRoutes from './src/routes/multiRoleManagement.js';
import passwordManagementRoutes from './src/routes/passwordManagement.js';
import profileRoutes from './src/routes/profile.js';
import pushNotificationsRoutes from './src/routes/push-notifications.routes.js';
import auditRoutes from './src/routes/audit.routes.js';
import otpRoutes from './src/routes/otp.routes.js';
import expenseCategoriesRoutes from './src/routes/expenseCategories.js';
import balanceAdjustmentsRoutes from './src/routes/balanceAdjustments.js';
import bankTransfersRoutes from './src/routes/bankTransfers.js';
import passwordAuthRoutes from './src/routes/passwordAuth.routes.js';
import smsOtpRoutes from './src/routes/smsOtp.routes.js';
import legalDocumentsRoutes from './src/routes/legalDocuments.routes.js';
import legalDocumentAdminRoutes from './src/routes/legalDocumentAdmin.routes.js';
import appleAppSiteAssociationRoutes from './src/routes/appleAppSiteAssociation.js';
import publicInitiativeShareRoutes from './src/routes/publicInitiativeShare.js';
import initiativeCardRoutes from './src/routes/initiativeCard.js';
import fundBalanceRoutes from './src/routes/fundBalance.routes.js';
import financingRepaymentRoutes from './src/routes/financingRepayment.js';
import { startFinancingReminderScheduler } from './src/services/financingReminderService.js';
import { startGatewayReconciliationScheduler } from './src/services/gatewayReconciliationService.js';
import { startWhatsAppQueueScheduler } from './src/services/whatsappQueueService.js';
import whatsappAdminRoutes from './src/routes/whatsappAdmin.routes.js';
import { startNotificationOutboxScheduler } from './src/services/notificationOutboxService.js';
import { log } from './src/utils/logger.js';
import { config } from './src/config/env.js';
import { errorHandler } from './src/utils/errorCodes.js';
import cookieParser from 'cookie-parser';
import csrfRoutes from './src/routes/csrf.js';
import { validateCSRFToken } from './src/middleware/csrf.js';
import { adaptiveApiLimiter } from './src/middleware/apiRateLimiters.js';
import { protectMemberDocumentStatic } from './src/middleware/protectedUploads.js';

// Global safety net used by the current production process. Keep it when
// changing API middleware so a rejected async task cannot start a PM2 loop.
process.on('unhandledRejection', (reason, promise) => {
  log.error('Unhandled promise rejection (process kept alive)', {
    reason: reason instanceof Error ? { message: reason.message, stack: reason.stack } : reason,
    promise: String(promise)
  });
});

process.on('uncaughtException', (err) => {
  log.error('Uncaught exception (process kept alive)', {
    message: err?.message,
    stack: err?.stack
  });
});

// Environment check with Winston logging
log.info('Environment Check on Start:', {
  DATABASE_URL: config.database.url ? '✓ Loaded' : '✗ Missing',
  JWT_SECRET: config.jwt.secret ? '✓ Loaded' : '✗ Missing',
  NODE_ENV: config.env,
  RENDER: config.platform.isRender,
  UPLOAD_DIR: process.env.UPLOAD_DIR || 'default'
});

// JWT_SECRET validation is now handled in config/env.js

const app = express();
const PORT = config.port;
const DB_CHECK_TIMEOUT_MS = Number.parseInt(process.env.DB_CHECK_TIMEOUT_MS || '5000', 10);

const runDatabaseCheck = async () => {
  let timeoutId;
  try {
    return await Promise.race([
      testConnection(),
      new Promise((resolve) => {
        timeoutId = setTimeout(() => {
          log.error('[Startup] Database connection check timed out', {
            timeoutMs: DB_CHECK_TIMEOUT_MS
          });
          resolve(false);
        }, DB_CHECK_TIMEOUT_MS);
      })
    ]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
};

// Trust proxy - required for express-rate-limit behind Nginx/reverse proxy
// This allows correct IP identification from X-Forwarded-For header
app.set('trust proxy', 1);

// Deploy trigger: Family tree API enhanced with marriage tracking

// Get __dirname equivalent for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Create uploads directories if they don't exist
const uploadsDir = path.join(__dirname, 'uploads');
const newsUploadsDir = path.join(uploadsDir, 'news');

if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
    log.info('📁 Created uploads directory');
}
if (!fs.existsSync(newsUploadsDir)) {
    fs.mkdirSync(newsUploadsDir, { recursive: true });
    log.info('📁 Created news uploads directory');
}

// Serve uploaded files as static.
// Priority:
//   1. UPLOAD_DIR env var (what documentStorage.js actually writes to)
//   2. fallback to a local ./uploads dir relative to the backend
// This must match the directory used by src/config/documentStorage.js,
// otherwise receipt URLs built by the controllers will point at files
// that don't exist here.
const uploadStaticDir = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
// Member documents contain identity, marriage and financial evidence. They are
// served only through the expiring signed-document endpoint; keep public static
// compatibility for non-sensitive assets such as news images.
app.use('/uploads', protectMemberDocumentStatic, express.static(uploadStaticDir));
app.use('/api/uploads', protectMemberDocumentStatic, express.static(uploadStaticDir));
log.info(`Static uploads served from: ${uploadStaticDir}`);

app.use(helmet({
  crossOriginResourcePolicy: false,
}));

// Universal Links trust document. Keep this outside /api and unauthenticated;
// iOS fetches it directly from the associated HTTPS domain.
app.use(appleAppSiteAssociationRoutes);

// Public, read-only initiative landing pages used by short SMS links. Payment
// and member data remain behind the authenticated native application.
// Signed initiative card images (WhatsApp template header); same public
// treatment as the landing pages, mounted first so /i/:slug never sees them.
app.use('/i/card', initiativeCardRoutes);
app.use('/i', publicInitiativeShareRoutes);

const configuredCorsOrigins = (config.frontend.corsOrigin || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

const allowedOrigins = [
  'https://alshuail-admin.pages.dev',
  'https://alshuail-admin-main.pages.dev',
  'https://alshailfund.com',
  'https://www.alshailfund.com',
  'https://app.alshailfund.com',
  'http://localhost:3002',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:5500',
  config.frontend.url,
  ...configuredCorsOrigins
].filter(Boolean);

const isAllowedOrigin = (origin) => {
  if (!origin) {
    return true;
  }

  let hostname = '';
  try {
    hostname = new URL(origin).hostname;
  } catch {
    return false;
  }

  return allowedOrigins.includes(origin) ||
    hostname === 'alshailfund.com' ||
    hostname.endsWith('.alshailfund.com') ||
    hostname === 'alshuail-admin.pages.dev' ||
    hostname.endsWith('.alshuail-admin.pages.dev') ||
    hostname === 'alshuail-admin-main.pages.dev' ||
    hostname.endsWith('.alshuail-admin-main.pages.dev');
};

// Enhanced CORS configuration for production
const corsOptions = {
  origin: function(origin, callback) {
    // Log origin for debugging
    if (config.isProduction) {
      log.debug(`[CORS] Request from origin: ${origin || 'no-origin'}`);
    }

    // Allow requests with no origin (Postman, mobile apps, server-to-server)
    if (!origin) {
      return callback(null, true);
    }

    // In production, check allowed origins
    if (config.isProduction) {
      if (isAllowedOrigin(origin)) {
        log.info(`[CORS] ✓ Allowed origin: ${origin}`);
        return callback(null, true);
      } else {
        log.warn(`[CORS] ✗ Blocked origin: ${origin}`);
        return callback(new Error('Not allowed by CORS'));
      }
    }

    // Allow all in development
    return callback(null, true);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept',
    'Origin',
    'Access-Control-Request-Method',
    'Access-Control-Request-Headers'
  ],
  exposedHeaders: ['Content-Length', 'X-Request-Id'],
  maxAge: 86400, // 24 hours
  preflightContinue: false,
  optionsSuccessStatus: 204
};

app.use(cors(corsOptions));

// Additional CORS headers for extra safety
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (!config.isProduction || isAllowedOrigin(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  next();
});

app.use('/api', adaptiveApiLimiter);

// Authentication remains intentionally strict and independent from the normal
// read/write API buckets.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many authentication attempts, please try again later',
    messageAr: 'محاولات دخول كثيرة جداً، الرجاء المحاولة لاحقاً'
  }
});

// SMS OTP sends paid messages, so it keeps its own tighter per-IP bucket.
// 25 per 15 minutes is the cap it effectively had when the shared auth limiter
// counted each OTP request twice.
const smsOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many verification code requests, please try again later',
    messageAr: 'طلبات رمز تحقق كثيرة جداً، الرجاء المحاولة لاحقاً'
  }
});

// /api/auth/sms-otp is also matched by the /api/auth mount, so the shared
// limiter must only count a request once per request, otherwise every SMS OTP
// call consumes two slots of the general auth bucket.
const authLimiterOnce = (req, res, next) => {
  if (req.authLimiterApplied) {
    return next();
  }
  req.authLimiterApplied = true;
  return authLimiter(req, res, next);
};

// Configure JSON parsing with UTF-8 support for Arabic text
// Cookie parser for CSRF tokens
app.use(cookieParser());
// JSON parser with better error handling
app.use(express.json({
  limit: '10mb',
  type: 'application/json',
  strict: false // Allow non-standard JSON
}));

// Enhanced error handling for JSON parsing
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    log.error('[ERROR] Bad JSON received:', {
      error: err.message,
      body: err.body,
      path: req.path,
      origin: req.headers.origin
    });
    return res.status(400).json({
      success: false,
      error: 'Invalid JSON format',
      details: config.isDevelopment ? err.message : undefined
    });
  }
  next();
});

app.use(express.urlencoded({
  extended: true,
  limit: '10mb'
}));

// Set proper headers for Arabic text support
app.use((req, res, next) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  next();
});

app.use('/api/auth', authLimiterOnce, authRoutes);
app.use('/api/auth/sms-otp', authLimiterOnce, smsOtpLimiter, smsOtpRoutes);

// CSRF token endpoint (must be before CSRF validation)
app.use('/api', csrfRoutes);

// Apply CSRF validation to protected routes
app.use('/api', (req, res, next) => {
  // Express strips the `/api` mount from req.path inside this middleware.
  // Use originalUrl so every exemption below is matched against the public
  // route clients actually call, and discard only the query component.
  const csrfPath = String(req.originalUrl || `${req.baseUrl || ''}${req.path || ''}`)
    .split('?')[0];

  // Skip CSRF for specific endpoints
  const skipCSRF = [
    '/api/auth/login',
    '/api/auth/verify-otp',
    '/api/auth/password/login',
    '/api/auth/password/request-otp',
    '/api/auth/password/verify-otp',
    '/api/auth/password/reset-password',
    '/api/auth/password/face-id-login',
    '/api/health',
    '/api/csrf-token',
    '/api/csrf-token/validate'
  ];

  const hasBearerAuthorization = /^Bearer\s+\S+$/i.test(String(req.headers.authorization || ''));
  const isMoyasarWebhook = req.method === 'POST'
    && csrfPath === '/api/payments/gateway/moyasar/webhook';

  if (
    skipCSRF.some(path => csrfPath.startsWith(path))
    // Browser CSRF cannot attach the app's explicit Authorization header.
    // Bearer-authenticated admin/native requests are therefore protected by
    // JWT verification and CORS, while cookie-authenticated mutations still
    // require the double-submit token below.
    || hasBearerAuthorization
    || isMoyasarWebhook
    || req.method === 'GET'
  ) {
    return next();
  }

  validateCSRFToken(req, res, next);
});

// Member Suspension APIs - MUST come before general membersRoutes
// to match more specific suspend/activate routes first
app.use('/api/members', memberSuspensionRoutes);

// Social security onboarding (one-time prompt + national ID upload)
// Mounted before general membersRoutes so /api/members/social-security/* matches first
app.use('/api/members/social-security', socialSecurityRoutes);

app.use('/api/members', membersRoutes);

// Refundable loan requests (طلب سلفة مستردة) — three URL trees:
//   /api/loans         member-side
//   /api/admin/loans   fund staff (super_admin / admin / financial_manager)
//   /api/brouj/loans   brouj_partner (filtered to forwarded requests only)
app.use('/api/loans', loansMemberRouter);
app.use('/api/tayseer', tayseerRouter);
app.use('/api/admin/tayseer', tayseerStaffRouter);
app.use('/api/admin/loans', loansAdminRouter);
app.use('/api/brouj/loans', loansBroujRouter);

// Marriage support requests (دعم المقبلين على الزواج) — two URL trees:
//   /api/marriage-support         member-side (submit, list, sign, cancel)
//   /api/admin/marriage-support   committee chair + chairman workflow
app.use('/api/marriage-support', marriageMemberRouter);
app.use('/api/admin/marriage-support', marriageAdminRouter);
// Versioned, member-bound legal documents and OTP acceptance receipts.
app.use('/api/legal-documents', legalDocumentsRoutes);
app.use('/api/admin/legal-documents', legalDocumentAdminRoutes);
// Shared repayment plans for family financing and marriage support.
app.use('/api/financing', financingRepaymentRoutes);
// Add member monitoring routes under /api/member-monitoring to avoid conflict
app.use('/api/member-monitoring', memberMonitoringRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/subscriptions', subscriptionsRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/occasions', occasionsRoutes);
app.use('/api/initiatives', initiativesRoutes);
app.use('/api/initiatives-enhanced', initiativesEnhancedRoutes);
app.use('/api/initiative-requests', initiativeRequestsRoutes);
app.use('/api/news', newsRoutes);
app.use('/api/diyas', diyasRoutes);
app.use('/api/admin/whatsapp', whatsappAdminRoutes);
app.use('/api/notifications', notificationsRoutes);
if (!config.isProduction) {
  app.use('/api/test', testRoutes);
}
app.use('/api/expenses', expensesRoutes);
app.use('/api/reports', financialReportsRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/crisis', crisisRoutes);
app.use('/api/statements', statementRoutes);
app.use('/api/member-statement', memberStatementRoutes);
app.use('/api/documents', documentsRoutes);
app.use('/api/family-tree', familyTreeRoutes);
app.use('/api/diya', diyaDashboardRoutes);
app.use("/api/member", memberRoutes);
app.use("/api/receipts", receiptsRoutes);

// New Admin & Approval Routes (File 04 - Admin APIs)
app.use('/api/admin', adminRoutes);
app.use('/api/approvals', approvalRoutes);

// New Family Tree APIs (File 05) - Enhanced tree generation
app.use('/api/tree', familyTreeNewRoutes);

// Payment Analytics APIs - Real-time financial reporting
app.use('/api/analytics', paymentAnalyticsRoutes);

// Device Token Management APIs - Push notification token management
app.use('/api/device-tokens', deviceTokenRoutes);

// Multi-Role Time-Based Management APIs - Assign multiple roles with Hijri date periods
app.use('/api/multi-role', multiRoleManagementRoutes);

// Password Management APIs - Superadmin password creation and reset
app.use('/api/password-management', authLimiter, passwordManagementRoutes);

// User Profile APIs - Profile info and avatar management
app.use('/api/user/profile', profileRoutes);

// Push Notifications APIs - FCM push notifications
app.use('/api/notifications/push', pushNotificationsRoutes);

// Audit Log APIs - Track admin actions
app.use('/api/audit', auditRoutes);

// OTP Authentication APIs - WhatsApp OTP for mobile login
app.use('/api/otp', authLimiter, otpRoutes);

// Expense Categories APIs - Dynamic expense category management
app.use('/api/expense-categories', expenseCategoriesRoutes);

// Balance Adjustments APIs - Member balance management with audit trail
app.use('/api/balance-adjustments', balanceAdjustmentsRoutes);

// Bank transfer requests (pay-on-behalf feature)
app.use('/api/bank-transfers', bankTransfersRoutes);

// Password Authentication APIs - Password login, OTP, Face ID
app.use('/api/auth/password', passwordAuthRoutes);

// Fund Balance APIs - Fund balance management and bank reconciliation
app.use('/api/fund', fundBalanceRoutes);

// Enhanced health check endpoint
app.get('/api/health', async (req, res) => {
  const health = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'Al-Shuail Backend API',
    environment: config.env,
    platform: config.platform.isRender ? 'Render' : 'Local',
    uptime: process.uptime(),
    memory: {
      used: `${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)  } MB`,
      total: `${Math.round(process.memoryUsage().heapTotal / 1024 / 1024)  } MB`
    },
    checks: {
      database: false,
      jwt: !!config.jwt.secret,
      storage: process.env.UPLOAD_DIR ? 'configured' : 'default'
    }
  };

  // Test database connection
  try {
    health.checks.database = await runDatabaseCheck();
  } catch (error) {
    log.error('Health check DB error:', { message: error.message });
    health.checks.database = false;
  }

  // Set overall status
  if (!health.checks.database || !health.checks.jwt) {
    health.status = 'degraded';
  }

  res.json(health);
});

if (!config.isProduction) {
  // Simple test endpoint that always works in non-production environments.
  app.get('/api/test', (req, res) => {
    res.json({
      success: true,
      message: 'API is working!',
      timestamp: new Date().toISOString(),
      headers: {
        origin: req.headers.origin || 'no-origin',
        authorization: req.headers.authorization ? 'present' : 'missing'
      }
    });
  });
}

// Debug endpoint for troubleshooting
app.get('/api/debug/env', (req, res) => {
  const debugEnabled = !config.isProduction && config.debug.enabled;

  if (!debugEnabled) {
    return res.status(404).json({ error: 'Not found' });
  }

  res.json({
    environment: config.env,
    port: PORT,
    render: config.platform.isRender,
    configs: {
      jwt_configured: !!config.jwt.secret,
      database_configured: !!config.database.url,
      storage_configured: !!process.env.UPLOAD_DIR,
      frontend_url: config.frontend.url,
      cors_origin: config.frontend.corsOrigin
    },
    request: {
      origin: req.headers.origin || 'no-origin',
      ip: req.ip,
      method: req.method,
      path: req.path
    }
  });
});

// Comprehensive centralized error handler
// Uses error codes system from errorCodes.js with Arabic/English support
app.use(errorHandler);

const startServer = async () => {
  log.info('🔄 Starting Al-Shuail Backend Server v2.0 with Family Tree...');
  log.info('═══════════════════════════════════════');

  // Test database connection
  log.info('🔍 Testing database connection...');
  const dbConnected = await runDatabaseCheck();

  if (!dbConnected) {
    log.error('⚠️  WARNING: Database connection could not be verified');
    log.error('   The server will start but database operations may fail');
  } else {
    log.info('✅ Database connection successful');
  }

  // Verify environment
  log.info('\n📋 Environment Configuration:');
  log.info(`   NODE_ENV: ${config.env}`);
  log.info(`   Platform: VPS (api.alshailfund.com)`);
  log.info(`   JWT Secret: ${config.jwt.secret ? '✓ Configured' : '⚠️  Not configured'}`);
  log.info(`   Database: ${config.database.url ? '✓ PostgreSQL (VPS)' : '⚠️  Not configured'}`);
  log.info(`   Storage: ${process.env.UPLOAD_DIR || 'default (/var/www/uploads/alshuail)'}`);
  log.info(`   Frontend URL: ${config.frontend.url}`);

  app.listen(PORT, '0.0.0.0', () => {
    startFinancingReminderScheduler();
    startTayseerReminderScheduler();
    startGatewayReconciliationScheduler();
    startNotificationOutboxScheduler();
    startWhatsAppQueueScheduler();
    log.info('\n🚀 Server Started Successfully!');
    log.info('═══════════════════════════════════════');
    log.info(`📡 API Server: http://localhost:${PORT}`);
    log.info(`💚 Health Check: http://localhost:${PORT}/api/health`);
    if (!config.isProduction) {
      log.info(`🧪 Test Endpoint: http://localhost:${PORT}/api/test`);
    }
    log.info(`📊 Dashboard: http://localhost:3002`);
    log.info('\n📌 Production URLs:');
    log.info(`   API: https://api.alshailfund.com`);
    log.info(`   Admin: https://alshailfund.com`);
    log.info('═══════════════════════════════════════\n');
  });

  // Graceful shutdown handling
  process.on('SIGTERM', () => {
    log.info('\n⏹️  SIGTERM received, shutting down gracefully...');
    process.exit(0);
  });

  process.on('SIGINT', () => {
    log.info('\n⏹️  SIGINT received, shutting down gracefully...');
    process.exit(0);
  });
};

// Start when this file is the process entry point or when PM2 loads it through
// ProcessContainerFork. Jest imports `app` without either marker, while CI can
// still execute `node server.js` under an explicit test environment and
// exercise the real HTTP startup path.
const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === __filename;
const isPm2Execution = Boolean(process.env.pm_id || process.env.NODE_APP_INSTANCE);
if (isDirectExecution || isPm2Execution) {
  startServer().catch((error) => {
    log.error('[Startup] Server failed to start', { error: error.message });
    process.exitCode = 1;
  });
}




// Export app and startup function for testing and process adapters.
export { app, startServer };
