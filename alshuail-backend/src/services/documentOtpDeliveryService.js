import { getOtpDeliveryReadiness, otpDeliveryChannel, deliverOtp } from './otpDeliveryService.js';
import { getOtpOverSmsReadiness } from './rolloutReadiness.js';
import { isSmsProviderAdapterReady, sendOtpSms, buildOtpSmsMessage } from './smsProviderService.js';
import * as whatsapp from './waslatechService.js';

const smsReadiness = () => getOtpOverSmsReadiness({ challengeStoreReady: true,
  sms: { providerAdapterReady: isSmsProviderAdapterReady() } });
export function getDocumentOtpReadiness(evidence) {
  const primary = getOtpDeliveryReadiness(evidence);
  if (primary.ready || evidence?.challengeStoreReady !== true) { return primary; }
  return smsReadiness();
}
const confirmed = status => ['sent', 'delivered', 'read', 'device', 'server'].includes(status);
const failed = status => ['failed', 'error', 'canceled', 'cancelled', 'rejected', 'undelivered'].includes(status);

/** The code stays in request memory only. Never persist it or log provider bodies.
 * One fallback, using the same challenge/code; no retry of ambiguous sends.
 * Unconfirmed WhatsApp also falls back: a queue receipt is not delivery evidence.
 */
export async function deliverDocumentOtp(input, deps = {}) {
  const now = deps.now || Date.now;
  const started = now();
  const channel = deps.channel || otpDeliveryChannel();
  const sleep = deps.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const sendSms = deps.sendSms || sendOtpSms;
  const remaining = () => Number(input.expiresInSeconds || 300) - Math.ceil((now() - started) / 1000);
  let fallbackReason = null;
  if (channel === 'whatsapp') {
    let result;
    try {
      if ((deps.isWaslatech || whatsapp.isSelected)()) {
        const state = await (deps.getState || whatsapp.getDeliveryState)({ force: true });
        if (!state.ready || state.queued > 0) {
          result = { success: false, status: 'failed' };
        } else {
          result = await (deps.sendWhatsApp || whatsapp.sendWhatsAppMessage)(input.phoneE164,
            buildOtpSmsMessage(input), { timeoutMs: 6000 });
          if (result.success && !confirmed(result.status)) {
            await sleep(2000);
            const receipt = await (deps.readReceipt || whatsapp.getMessageDeliveryStatus)({
              phone: input.phoneE164, messageId: result.messageId,
            });
            result = { ...result, status: receipt.status };
          }
        }
      } else {
        // Retain compatibility with the existing adapter without asserting delivery.
        result = await (deps.sendPrimary || deliverOtp)(input);
      }
    } catch { result = { success: false, status: 'unknown' }; }
    if (result.success && confirmed(result.status)) {
      return { ...result, channel: 'whatsapp', deliveryStatus: 'sent', expiresInSeconds: remaining() };
    }
    fallbackReason = failed(result.status) ? 'whatsapp_failed' : 'whatsapp_unconfirmed';
  }
  if (!(deps.smsReady || smsReadiness)().ready || remaining() < 30) {
    return { success: false, status: 'failed', channel: 'sms', fallbackReason };
  }
  try {
    const result = await sendSms({ ...input, expiresInSeconds: remaining() }, { timeoutMs: 5000 });
    if (!result.success || failed(result.status)) {
      return { success: false, status: 'failed', channel: 'sms', fallbackReason };
    }
    return { ...result, channel: 'sms', fallbackReason,
      deliveryStatus: confirmed(result.status) ? 'sent' : 'pending', expiresInSeconds: remaining() };
  } catch {
    return { success: false, status: 'failed', channel: 'sms', fallbackReason };
  }
}
