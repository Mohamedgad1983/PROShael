import { createHmac } from 'node:crypto';
import { config } from '../config/env.js';
import { getClient, query } from './database.js';

const REQUEST_LIMITS = Object.freeze({
  phone: Object.freeze({ max: 3, windowSeconds: 15 * 60, cooldownSeconds: 60 }),
  ip: Object.freeze({ max: 20, windowSeconds: 15 * 60, cooldownSeconds: 0 }),
  member: Object.freeze({ max: 5, windowSeconds: 15 * 60, cooldownSeconds: 0 }),
  installation: Object.freeze({ max: 8, windowSeconds: 15 * 60, cooldownSeconds: 0 }),
});

function rateError(retryAfterSeconds) {
  const error = new Error('OTP request rate limited');
  error.code = 'OTP_RATE_LIMITED';
  error.statusCode = 429;
  error.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  return error;
}

function hashScope(kind, value, secret = config.jwt.secret) {
  if (!String(secret || '').trim()) {
    throw new Error('OTP rate-limit hashing secret is not configured');
  }
  return createHmac('sha256', secret)
    .update(`${kind}:${String(value || '').trim()}`)
    .digest('hex');
}

/**
 * Atomically enforce request cooldown/caps across privacy-preserving HMAC
 * scopes. Raw phone, IP, member and installation values never reach the table.
 */
export async function consumeOtpRequestRateLimits({
  phoneE164,
  ipAddress,
  memberId = null,
  installationId = null,
  purpose = 'login',
  now = new Date(),
} = {}, deps = {}) {
  const {
    getClient: acquireClient = getClient,
    secret = config.jwt.secret,
  } = deps;
  const candidates = [
    ['phone', phoneE164],
    ['ip', ipAddress || 'unknown'],
    ...(memberId ? [['member', memberId]] : []),
    ...(installationId ? [['installation', installationId]] : []),
  ];
  const scopes = candidates.map(([kind, value]) => ({
    kind,
    hash: hashScope(kind, value, secret),
    ...REQUEST_LIMITS[kind],
  })).sort((a, b) => a.hash.localeCompare(b.hash));
  const at = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(at.getTime())) {
    throw new TypeError('Invalid OTP rate-limit timestamp');
  }

  const client = await acquireClient();
  try {
    await client.query('BEGIN');
    for (const scope of scopes) {
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [scope.hash],
      );
    }
    for (const scope of scopes) {
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS request_count, MAX(created_at) AS latest_request
           FROM public.otp_rate_limit_events
          WHERE scope_hash = $1
            AND purpose = $2
            AND event_type = 'request'
            AND created_at >= $3::timestamptz - ($4::text || ' seconds')::interval`,
        [scope.hash, purpose, at, scope.windowSeconds],
      );
      const count = Number(rows[0]?.request_count || 0);
      const latest = rows[0]?.latest_request ? new Date(rows[0].latest_request) : null;
      if (count >= scope.max) {
        const oldestWindowRetry = scope.windowSeconds;
        throw rateError(oldestWindowRetry);
      }
      if (scope.cooldownSeconds > 0 && latest) {
        const elapsedSeconds = (at.getTime() - latest.getTime()) / 1000;
        if (elapsedSeconds < scope.cooldownSeconds) {
          throw rateError(scope.cooldownSeconds - elapsedSeconds);
        }
      }
    }
    for (const scope of scopes) {
      await client.query(
        `INSERT INTO public.otp_rate_limit_events (
           scope_hash, scope_kind, purpose, event_type, created_at
         ) VALUES ($1, $2, $3, 'request', $4)`,
        [scope.hash, scope.kind, purpose, at],
      );
    }
    await client.query('COMMIT');
    return { allowed: true };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve rate error */ }
    throw error;
  } finally {
    client.release();
  }
}

export async function recordOtpFailureScope({
  scopeKind,
  scopeValue,
  purpose = 'login',
  eventType = 'verify_failed',
} = {}, { executeQuery = query, secret = config.jwt.secret } = {}) {
  if (!REQUEST_LIMITS[scopeKind] || !['verify_failed', 'delivery_failed'].includes(eventType)) {
    throw new TypeError('Invalid OTP failure scope');
  }
  const scopeHash = hashScope(scopeKind, scopeValue, secret);
  await executeQuery(
    `INSERT INTO public.otp_rate_limit_events (
       scope_hash, scope_kind, purpose, event_type
     ) VALUES ($1, $2, $3, $4)`,
    [scopeHash, scopeKind, purpose, eventType],
  );
}

export default { consumeOtpRequestRateLimits, recordOtpFailureScope };
