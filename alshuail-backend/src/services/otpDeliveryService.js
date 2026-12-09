import { config } from '../config/env.js';
import { getOtpOverSmsReadiness } from './rolloutReadiness.js';
import { buildOtpSmsMessage, isSmsProviderAdapterReady, sendOtpSms } from './smsProviderService.js';
import * as waslatech from './waslatechService.js';
import * as ultramsg from './ultramsgService.js';

export const otpDeliveryChannel = () => process.env.OTP_DELIVERY_CHANNEL === 'whatsapp' ? 'whatsapp' : 'sms';
export function isOtpProviderReady() {
  if (otpDeliveryChannel() === 'sms') { return isSmsProviderAdapterReady(); }
  return waslatech.isSelected()
    ? Boolean(process.env.WASLATECH_DEVICE_ID && process.env.WASLATECH_API_SECRET)
    : ultramsg.isConfigured();
}
export function getOtpDeliveryReadiness(evidence = {}) {
  if (otpDeliveryChannel() === 'sms') { return getOtpOverSmsReadiness(evidence); }
  const ready = evidence.challengeStoreReady === true && isOtpProviderReady();
  return { ready, domain: 'otp_over_whatsapp', code: ready ? null : 'OTP_WHATSAPP_NOT_READY',
    message: ready ? null : 'خدمة رمز التحقق عبر واتساب غير جاهزة حالياً' };
}
export const otpSupportedCountries = () => otpDeliveryChannel() === 'whatsapp' ? ['SA','KW'] : config.sms?.supportedCountries || [];
export async function deliverOtp(input, deps = {}) {
  if (otpDeliveryChannel() === 'sms') { return sendOtpSms(input, deps); }
  if (!/^\+(9665\d{8}|965[569]\d{7})$/.test(input.phoneE164 || '') || !isOtpProviderReady()) {
    return { success:false, errorCode:'OTP_WHATSAPP_NOT_READY' };
  }
  // Never put an expiring secret in the bulk queue. Retain the canonical
  // challenge hashing, expiry, attempt limits and delivery accounting.
  const body = buildOtpSmsMessage(input);
  if (waslatech.isSelected() && !deps.sendWhatsApp) {
    const state = await waslatech.getDeliveryState({ force:true });
    // The provider has its own queue. Do not enqueue a code behind a backlog
    // whose expected delay would consume its lifetime.
    if (!state.ready || (state.queued + 1) * state.max_delay_ms > (Number(input.expiresInSeconds || 300) - 60) * 1000) {
      return { success:false,errorCode:'OTP_WHATSAPP_NOT_READY',error:'خدمة واتساب غير متصلة أو مزدحمة حالياً. حاول لاحقاً.' };
    }
  }
  const send = deps.sendWhatsApp || (waslatech.isSelected() ? waslatech.sendWhatsAppMessage : ultramsg.sendWhatsAppMessage);
  return send(input.phoneE164, body);
}
