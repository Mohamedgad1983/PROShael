/**
 * Centralized Environment Configuration
 *
 * This module provides a single source of truth for all environment variables
 * with validation, type conversion, and sensible defaults.
 *
 * Benefits:
 * - Type safety and validation
 * - Easy testing and mocking
 * - Clear documentation of required variables
 * - Fail-fast on missing critical configuration
 */

import dotenv from 'dotenv';
import winston from 'winston';

// Minimal logger for config module (cannot import from logger.js due to circular dependency)
const configLogger = winston.createLogger({
  level: 'debug',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.colorize({ all: true }),
    winston.format.printf((info) => `${info.timestamp} [${info.level}]: ${info.message}`)
  ),
  transports: [new winston.transports.Console()],
});

// Load environment variables from .env file
dotenv.config();

/**
 * Required environment variables for production
 * NOTE: SUPABASE_* variables are DEPRECATED - system uses VPS PostgreSQL (213.199.62.185)
 *       Database connection uses DB_* variables via pgQueryBuilder
 */
const REQUIRED_SECURITY_VARS = [
  'JWT_SECRET',
  'CSRF_SECRET'
  // DB_HOST, DB_NAME, DB_USER, DB_PASSWORD are used by pgQueryBuilder.js
  // but have sensible defaults for development
];

/**
 * Required environment variables for all environments
 * NOTE: No variables strictly required - pgQueryBuilder has defaults for development
 */
const MIN_SECRET_LENGTH = 32;
const INSECURE_JWT_SECRET_PATTERNS = [
  /^your[_-]/i,
  /change[_-]?me/i,
  /replace[_-]?me/i,
  /example/i,
  /placeholder/i,
  /production[_-]?ready/i,
  /^(jwt[_-]?)?secret$/i,
];

/**
 * Validate environment variables
 * @param {string} nodeEnv - Current NODE_ENV
 */
function validateEnvironment(nodeEnv) {
  const missing = REQUIRED_SECURITY_VARS.filter(key => !process.env[key]?.trim());

  if (missing.length > 0) {
    const errorMessage = `Missing required environment variables: ${missing.join(', ')}`;
    configLogger.error(`FATAL ERROR: ${errorMessage}`);
    configLogger.error('Application cannot start without explicit authentication secrets.');
    throw new Error(errorMessage);
  }

  if (nodeEnv !== 'test') {
    const jwtSecret = process.env.JWT_SECRET.trim();
    const looksRepeated = new Set(jwtSecret).size < 8;
    const looksInsecure = (
      jwtSecret.length < MIN_SECRET_LENGTH ||
      looksRepeated ||
      INSECURE_JWT_SECRET_PATTERNS.some((pattern) => pattern.test(jwtSecret))
    );

    if (looksInsecure) {
      const errorMessage = `JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters and must not be a placeholder`;
      configLogger.error(`FATAL ERROR: ${errorMessage}`);
      throw new Error(errorMessage);
    }
  }
}

/**
 * Get integer from environment variable with default
 * @param {string} key - Environment variable key
 * @param {number} defaultValue - Default value if not set
 * @returns {number}
 */
function getInt(key, defaultValue) {
  const value = process.env[key];
  if (!value) {return defaultValue;}
  const parsed = parseInt(value, 10);
  return isNaN(parsed) ? defaultValue : parsed;
}

/**
 * Get boolean from environment variable with default
 * @param {string} key - Environment variable key
 * @param {boolean} defaultValue - Default value if not set
 * @returns {boolean}
 */
function getBoolean(key, defaultValue) {
  const value = process.env[key];
  if (!value) {return defaultValue;}
  return value.toLowerCase() === 'true' || value === '1';
}

/**
 * Get string from environment variable with default
 * @param {string} key - Environment variable key
 * @param {string} defaultValue - Default value if not set
 * @returns {string}
 */
function getString(key, defaultValue = '') {
  return process.env[key] || defaultValue;
}

// Determine environment
const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const isDevelopment = nodeEnv === 'development';
const isTest = nodeEnv === 'test';

// Validate before exporting
validateEnvironment(nodeEnv);

/**
 * Centralized configuration object
 */
export const config = {
  // Environment
  env: nodeEnv,
  isProduction,
  isDevelopment,
  isTest,

  // Server
  port: getInt('PORT', 5001),

  // Database Configuration (VPS PostgreSQL via services/database.js)
  // Prefer DATABASE_URL; DB_* vars are deprecated fallbacks
  database: {
    url: getString('DATABASE_URL', ''),
  },

  // DEPRECATED: Individual DB_* vars (use DATABASE_URL instead)
  // Kept temporarily for backward compatibility during migration
  postgres: {
    host: getString('DB_HOST', 'localhost'),
    port: getInt('DB_PORT', 5432),
    database: getString('DB_NAME', 'alshuail_db'),
    user: getString('DB_USER', 'alshuail'),
  },

  // JWT Configuration
  jwt: {
    secret: getString('JWT_SECRET'),
    adminTtl: getString('ADMIN_JWT_TTL', '7d'),
    memberTtl: getString('MEMBER_JWT_TTL', '30d'),
    secretKey: getString('SECRET_KEY') || getString('JWT_SECRET'), // Legacy support
  },

  // Frontend Configuration
  frontend: {
    url: getString('FRONTEND_URL', 'http://localhost:3002'),
    corsOrigin: getString('CORS_ORIGIN', isDevelopment ? '*' : ''),
  },

  // Redis (optional)
  redis: {
    url: getString('REDIS_URL', ''),
    enabled: !!getString('REDIS_URL'),
  },

  // Platform Detection
  platform: {
    isRender: getBoolean('RENDER', false),
  },

  // API Configuration
  api: {
    key: getString('API_KEY', ''),
  },

  // CSRF Configuration
  csrf: {
    secret: getString('CSRF_SECRET'),
  },

  // Debug endpoints are always disabled in production. Outside production,
  // ENABLE_DEBUG_ENDPOINT controls whether the troubleshooting route is exposed.
  debug: {
    enabled: getBoolean('ENABLE_DEBUG_ENDPOINT', isDevelopment || isTest),
  },

  // Testing Configuration
  testing: {
    allowTestMemberLogins: isTest && getBoolean('ALLOW_TEST_MEMBER_LOGINS', false),
    testMemberPassword: isTest ? getString('TEST_MEMBER_PASSWORD', '') : '',
    password: getString('PASSWORD', ''), // Generic test password
  },

  // Feature Flags
  featureFlags: {
    // Password authentication feature flag - allows instant rollback without deployment
    passwordAuthEnabled: getBoolean('PASSWORD_AUTH_ENABLED', true),
    // OTP-only mode (legacy) - always available as fallback
    otpAuthEnabled: getBoolean('OTP_AUTH_ENABLED', true),
  },

  // Payment Gateway (Moyasar). These names match the production secret file.
  paymentGateway: {
    enabled: getBoolean('PAYMENT_GATEWAY_ENABLED', false),
    iosEnabled: getBoolean('IOS_PAYMENT_GATEWAY_ENABLED', false),
    reconciliationEnabled: getBoolean('PAYMENT_GATEWAY_RECONCILIATION_ENABLED', false),
    provider: getString('PAYMENT_GATEWAY_PROVIDER', 'moyasar').toLowerCase(),
    currency: getString('PAYMENT_GATEWAY_CURRENCY', 'SAR').toUpperCase(),
    moyasar: {
      publishableKey: getString('MOYASAR_PUBLISHABLE_KEY', ''),
      secretKey: getString('MOYASAR_SECRET_KEY', ''),
      webhookSecret: getString('MOYASAR_WEBHOOK_SECRET', ''),
    },
  },

  // Repayment rollout switches are independent from the existing subscription
  // Apple Pay switch. A configured key must never enable financing by itself.
  financingRepayment: {
    enabled: getBoolean('FINANCING_REPAYMENT_ENABLED', false),
    gatewayEnabled: getBoolean('FINANCING_GATEWAY_ENABLED', false),
    remindersEnabled: getBoolean('FINANCING_REMINDERS_ENABLED', false),
    businessTimeZone: getString('FINANCING_BUSINESS_TIMEZONE', 'Asia/Riyadh'),
    intentTtlMinutes: getInt('FINANCING_INTENT_TTL_MINUTES', 30),
  },

  // iOS initiative gateway checkout rollout. Independent of the subscription and
  // financing Apple Pay switches: this flag ONLY gates creating/arming new
  // initiative gateway sessions. It never disables subscription or financing
  // checkout, and a configured Moyasar key must never enable it by itself.
  initiativeGateway: {
    enabled: getBoolean('INITIATIVE_GATEWAY_ENABLED', false),
  },

  // SMS transport. A real, standalone channel that is deliberately NOT the
  // WhatsApp (Twilio/Ultramsg) sender. SMS_ENABLED is the explicit master
  // switch; presence of a provider credential must never enable SMS by itself.
  sms: {
    enabled: getBoolean('SMS_ENABLED', false),
    provider: getString('SMS_PROVIDER', '').trim().toLowerCase(),
    sender: getString('SMS_SENDER', ''),
    supportedCountries: getString('SMS_SUPPORTED_COUNTRIES', '')
      .split(',')
      .map((country) => country.trim().toUpperCase())
      .filter(Boolean),
    // Secret — read so readiness can require it, but never surfaced in
    // readiness output or logs.
    apiKey: getString('SMS_API_KEY', ''),
    apiBaseUrl: getString('SMS_API_BASE_URL', 'https://app.mobile.net.sa/api/v1'),
    requestTimeoutMs: getInt('SMS_REQUEST_TIMEOUT_MS', 10000),
  },

  // OTP delivered over SMS. Depends on SMS readiness but is a separate switch:
  // turning it off returns iOS to password login and NEVER disables password
  // authentication (see featureFlags.passwordAuthEnabled above).
  otpSms: {
    enabled: getBoolean('OTP_SMS_ENABLED', false),
  },

  // Electronic legal-document acknowledgements. Independent of payments and
  // notifications. Off by default; enabling only permits creating new document
  // instances and never rewrites previously signed documents.
  legalDocuments: {
    enabled: getBoolean('LEGAL_DOCUMENTS_ENABLED', false),
  },

  // Firebase Cloud Messaging (Push Notifications)
  firebase: {
    projectId: getString('FIREBASE_PROJECT_ID'),
    clientEmail: getString('FIREBASE_CLIENT_EMAIL'),
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n') || '',
    enabled: !!(getString('FIREBASE_PROJECT_ID') && getString('FIREBASE_CLIENT_EMAIL') && getString('FIREBASE_PRIVATE_KEY')),
  },

  // Transactional notification outbox worker. It is independently gated so
  // adding Firebase credentials cannot unexpectedly start external delivery.
  notificationOutbox: {
    workerEnabled: getBoolean('NOTIFICATION_OUTBOX_WORKER_ENABLED', false),
    batchSize: getInt('NOTIFICATION_OUTBOX_BATCH_SIZE', 25),
    intervalMs: getInt('NOTIFICATION_OUTBOX_INTERVAL_MS', 30000),
  },

  // Twilio (WhatsApp Notifications)
  twilio: {
    accountSid: getString('TWILIO_ACCOUNT_SID'),
    authToken: getString('TWILIO_AUTH_TOKEN'),
    phoneNumber: getString('TWILIO_PHONE_NUMBER'),
    enabled: !!(getString('TWILIO_ACCOUNT_SID') && getString('TWILIO_AUTH_TOKEN') && getString('TWILIO_PHONE_NUMBER')),
  },

  // Ultramsg (Easy WhatsApp API - Recommended)
  // Sign up: https://ultramsg.com
  // $39/month - Unlimited messages - No Docker needed
  ultramsg: {
    instanceId: getString('ULTRAMSG_INSTANCE_ID'),
    token: getString('ULTRAMSG_TOKEN'),
    enabled: !!(getString('ULTRAMSG_INSTANCE_ID') && getString('ULTRAMSG_TOKEN')),
  },

  // WhatsApp member/staff notifications. WHATSAPP_NOTIFICATION_PROVIDER picks
  // hrwhats | waslatech; empty keeps UltraMsg/Twilio. Missing HRwhats settings
  // are never fatal: the queue worker simply waits until the token is set.
  // The token is read by src/services/hrwhatsService.js directly from the
  // environment and is never surfaced here or in logs.
  whatsappNotifications: {
    provider: getString('WHATSAPP_NOTIFICATION_PROVIDER', '').trim().toLowerCase(),
    queueEnabled: getBoolean('WHATSAPP_QUEUE_ENABLED', false),
    sendDelayMs: getInt('WHATSAPP_QUEUE_SEND_DELAY_MS', 500),
    hrwhats: {
      configured: !!getString('HRWHATS_API_TOKEN', '').trim(),
      apiBaseUrl: getString('HRWHATS_API_BASE_URL').trim() || 'https://app.hrwhats.com/api',
      templateLanguage: getString('HRWHATS_TEMPLATE_LANG').trim() || 'ar',
      templates: {
        update: getString('HRWHATS_TEMPLATE_UPDATE').trim() || 'alshuail_update',
        announcement: getString('HRWHATS_TEMPLATE_ANNOUNCEMENT').trim() || 'alshuail_announcement',
        staff: getString('HRWHATS_TEMPLATE_STAFF').trim() || 'alshuail_staff_alert',
      },
    },
  },
};

// Non-fatal validation of the HRwhats settings (warnings only, never secrets).
const whatsappSettingWarnings = () => {
  const warnings = [];
  const { provider, hrwhats } = config.whatsappNotifications;
  if (provider && !['hrwhats', 'waslatech'].includes(provider)) {
    warnings.push(`WHATSAPP_NOTIFICATION_PROVIDER="${provider}" is not recognised; UltraMsg/Twilio will be used.`);
  }
  // The WaslaTech selector (also used by OTP) compares the raw value exactly.
  const rawProvider = getString('WHATSAPP_NOTIFICATION_PROVIDER', '');
  if (provider === 'waslatech' && rawProvider !== provider) {
    warnings.push('WHATSAPP_NOTIFICATION_PROVIDER must be exactly "waslatech" (lowercase, no spaces) to select WaslaTech; UltraMsg/Twilio will be used.');
  }
  if (provider === 'hrwhats') {
    if (!hrwhats.configured) {
      warnings.push('WHATSAPP_NOTIFICATION_PROVIDER=hrwhats but HRWHATS_API_TOKEN is not set. WhatsApp queue delivery will wait.');
    }
    let validBase = false;
    try { validBase = new URL(hrwhats.apiBaseUrl).protocol === 'https:'; } catch { validBase = false; }
    if (!validBase) { warnings.push('HRWHATS_API_BASE_URL must be an https URL. WhatsApp queue delivery will wait.'); }
    for (const [key, name] of Object.entries(hrwhats.templates)) {
      if (!/^[a-z0-9_]{1,512}$/.test(name)) {
        warnings.push(`HRwhats ${key} template name must be lowercase letters, digits and underscores.`);
      }
    }
  }
  return warnings;
};
if (!isTest) {
  for (const warning of whatsappSettingWarnings()) { configLogger.warn(warning); }
}

// Log configuration on startup (non-sensitive info only)
if (isDevelopment) {
  configLogger.info(`Environment Configuration Loaded: env=${config.env} port=${config.port} db=${config.database.url ? 'DATABASE_URL' : 'DB_* variables'} postgresHost=${config.postgres.host} jwtConfigured=${!!config.jwt.secret} redisEnabled=${config.redis.enabled} frontendUrl=${config.frontend.url} firebaseEnabled=${config.firebase.enabled} notificationOutboxWorkerEnabled=${config.notificationOutbox.workerEnabled} twilioEnabled=${config.twilio.enabled} ultramsgEnabled=${config.ultramsg.enabled} passwordAuthEnabled=${config.featureFlags.passwordAuthEnabled} paymentGatewayEnabled=${config.paymentGateway.enabled} paymentGatewayProvider=${config.paymentGateway.provider} financingRepaymentEnabled=${config.financingRepayment.enabled} initiativeGatewayEnabled=${config.initiativeGateway.enabled} smsEnabled=${config.sms.enabled} otpSmsEnabled=${config.otpSms.enabled} legalDocumentsEnabled=${config.legalDocuments.enabled}`);
}

// Warn about missing optional but recommended variables
if (isProduction) {
  if (!config.redis.url) {
    configLogger.warn('REDIS_URL not configured. Caching will be disabled.');
  }
  if (!config.frontend.corsOrigin) {
    configLogger.warn('CORS_ORIGIN not configured. Built-in production origins will be used.');
  }
  if (!config.firebase.enabled) {
    configLogger.warn('Firebase credentials not configured. Push notifications will be disabled.');
  }
  if (!config.twilio.enabled && !config.ultramsg.enabled) {
    configLogger.warn('No WhatsApp service configured. WhatsApp delivery is disabled; standalone SMS is evaluated separately.');
    configLogger.warn('Options: Set ULTRAMSG_INSTANCE_ID + ULTRAMSG_TOKEN (recommended) or: Set TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_PHONE_NUMBER');
  }
}

export default config;
