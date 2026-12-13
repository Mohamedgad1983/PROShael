import path from 'node:path';
import { pathToFileURL } from 'node:url';

const backendRoot = process.env.MARRIAGE_BACKEND_ROOT || process.cwd();
const configModule = await import(
  pathToFileURL(path.join(backendRoot, 'src/config/env.js')).href
);
const ultramsg = configModule.config.ultramsg;

if (!ultramsg?.enabled) {
  process.stdout.write(JSON.stringify({ configured: false }));
  process.exit(0);
}

const response = await fetch(
  `https://api.ultramsg.com/${ultramsg.instanceId}/instance/status?token=${ultramsg.token}`
);
const payload = await response.json().catch(() => ({}));
const accountStatus = payload?.status?.accountStatus;

process.stdout.write(JSON.stringify({
  configured: true,
  http_status: response.status,
  response_keys: Object.keys(payload || {}).sort(),
  status_keys: payload?.status && typeof payload.status === 'object'
    ? Object.keys(payload.status).sort()
    : [],
  account_status: typeof accountStatus === 'string'
    ? accountStatus
    : accountStatus?.status || accountStatus?.state || null,
  root_status: typeof payload?.status === 'string' ? payload.status : null,
  error: payload?.error || payload?.message || null,
}));
