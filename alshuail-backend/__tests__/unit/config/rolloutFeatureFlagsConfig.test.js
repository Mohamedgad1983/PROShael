import { describe, expect, test } from '@jest/globals';
import { config } from '../../../src/config/env.js';
// Importing the readiness module triggers its (and moyasarService's) module load
// against the real config, so these assertions also prove nothing at load time
// mutates the existing subscription/financing configuration.
import '../../../src/services/rolloutReadiness.js';

describe('rollout feature-flag configuration defaults', () => {
  test('all four new rollout flags default to disabled (fail-closed)', () => {
    expect(config.initiativeGateway.enabled).toBe(false);
    expect(config.sms.enabled).toBe(false);
    expect(config.otpSms.enabled).toBe(false);
    expect(config.legalDocuments.enabled).toBe(false);
  });

  test('SMS transport prerequisites default to empty so a flag alone cannot enable it', () => {
    expect(config.sms.provider).toBe('');
    expect(config.sms.sender).toBe('');
    expect(config.sms.apiKey).toBe('');
  });

  test('existing subscription/payment gateway config is unchanged by this batch', () => {
    expect(config.paymentGateway.enabled).toBe(false);
    expect(config.paymentGateway.iosEnabled).toBe(false);
    expect(config.paymentGateway.reconciliationEnabled).toBe(false);
    expect(config.paymentGateway.provider).toBe('moyasar');
    expect(config.paymentGateway.currency).toBe('SAR');
    expect(config.paymentGateway.moyasar).toEqual({
      publishableKey: '',
      secretKey: '',
      webhookSecret: '',
    });
  });

  test('existing financing rollout config is unchanged by this batch', () => {
    expect(config.financingRepayment).toEqual({
      enabled: false,
      gatewayEnabled: false,
      remindersEnabled: false,
      businessTimeZone: 'Asia/Riyadh',
      intentTtlMinutes: 30,
    });
  });

  test('password authentication remains independently enabled by default', () => {
    // OTP-over-SMS must never be a prerequisite for password login.
    expect(config.featureFlags.passwordAuthEnabled).toBe(true);
  });
});
