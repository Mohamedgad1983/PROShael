// WaslaTech text API: https://docs.waslatech.io/api/
// Credentials belong in the server environment only.
const BASE_URL = 'https://api.waslatech.io';

export function normalizeWhatsAppPhone(value) {
  if (typeof value !== 'string') { throw new Error('Invalid phone number'); }
  let phone = value.trim().replace(/[\s()-]/g, '').replace(/^\+/, '').replace(/^00/, '');
  if (/^05\d{8}$/.test(phone)) { phone = `966${phone.slice(1)}`; }
  if (/^[569]\d{7}$/.test(phone)) { phone = `965${phone}`; }
  if (!/^[1-9]\d{7,14}$/.test(phone)) { throw new Error('Invalid phone number'); }
  return phone;
}

export function isSelected() {
  return process.env.WHATSAPP_NOTIFICATION_PROVIDER === 'waslatech';
}

let deliveryStateCache;
export async function getDeliveryState({ force = false } = {}) {
  if (!force && deliveryStateCache && Date.now() - deliveryStateCache.at < 5000) { return deliveryStateCache.value; }
  const deviceId = process.env.WASLATECH_DEVICE_ID;
  const secret = process.env.WASLATECH_API_SECRET;
  if (!deviceId || !secret) { return { ready:false, code:'NOT_CONFIGURED' }; }
  try {
    const response = await fetch(`${BASE_URL}/devices/${encodeURIComponent(deviceId)}/info`, {
      headers: { Authorization:`Basic ${Buffer.from(`${deviceId}:${secret}`).toString('base64')}` },
      redirect:'error', signal:AbortSignal.timeout(8000),
    });
    const data = await response.json();
    const value = {
      ready:response.ok && data.deviceStatus === 'started' && data.clientStatus === 'authorized' && data.meta?.queuePaused !== true,
      device_status:data.deviceStatus, client_status:data.clientStatus,
      queued:Number(data.meta?.queueCount || 0),
      max_delay_ms:Number(data.meta?.queueMaxDelay || 10000),
    };
    deliveryStateCache = { at:Date.now(),value };
    return value;
  } catch { return { ready:false,code:'PROVIDER_UNREACHABLE' }; }
}

export async function sendWhatsAppMessage(phone, text, options = {}) {
  const deviceId = process.env.WASLATECH_DEVICE_ID;
  const secret = process.env.WASLATECH_API_SECRET;
  if (!deviceId || !secret) {
    return { success: false, error: 'WaslaTech is not configured', provider: 'waslatech' };
  }
  let to;
  try { to = `${normalizeWhatsAppPhone(phone)}@c.us`; }
  catch { return { success: false, error: 'Invalid phone number', provider: 'waslatech' }; }
  if (typeof text !== 'string' || !text.trim()) {
    return { success: false, error: 'Message text is required', provider: 'waslatech' };
  }
  try {
    const response = await fetch(`${BASE_URL}/devices/${encodeURIComponent(deviceId)}/messages/text`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Basic ${Buffer.from(`${deviceId}:${secret}`).toString('base64')}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ to, text, preview: options.preview === true, compose: false }),
      signal: AbortSignal.timeout(Math.min(30000, Math.max(1000, Number(options.timeoutMs) || 30000)))
    });
    const data = await response.json().catch(() => null);
    // The live API uses qId; the published OpenAPI schema uses QId.
    const queueId = data?.qId ?? data?.QId;
    if (response.ok && typeof queueId === 'string' && queueId.length > 0) {
      return { success: true, messageId: queueId, status: 'queued', provider: 'waslatech' };
    }
    // Do not echo provider payloads: they may contain credentials or message text.
    return { success: false, error: `WaslaTech request failed (HTTP ${response.status})`,
      status: response.ok || response.status >= 500 ? 'unknown' : 'failed', provider: 'waslatech' };
  } catch {
    // Never automatically retry an ambiguous POST; it may already be queued.
    return { success: false, error: 'WaslaTech delivery outcome unknown; check provider queue before retrying',
      status: 'unknown', provider: 'waslatech' };
  }
}

// Read-only reconciliation of a specific accepted message, never its text.
export async function getMessageDeliveryStatus({ phone, messageId }, deps = {}) {
  if (!messageId) { return { status: 'unknown' }; }
  const deviceId = process.env.WASLATECH_DEVICE_ID, secret = process.env.WASLATECH_API_SECRET;
  if (!deviceId || !secret) { return { status: 'unknown' }; }
  try {
    const chat = `${normalizeWhatsAppPhone(phone)}@c.us`;
    const response = await (deps.fetchImpl || fetch)(`${BASE_URL}/devices/${encodeURIComponent(deviceId)}/chats/${encodeURIComponent(chat)}/messages?flow=out`, {
      headers: { Authorization: `Basic ${Buffer.from(`${deviceId}:${secret}`).toString('base64')}` },
      redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) { return { status: 'unknown' }; }
    const data = await response.json();
    const messages = data.messages || data.Messages;
    const match = Array.isArray(messages) && messages.find(item => (item.qId || item.QId) === messageId);
    if (!match) { return { status: 'unknown' }; }
    const ack = String(match.ack || match.Ack || '').toLowerCase();
    return { status: ack === 'error' ? 'failed' : String(match.status || match.Status || 'unknown').toLowerCase() };
  } catch { return { status: 'unknown' }; }
}
