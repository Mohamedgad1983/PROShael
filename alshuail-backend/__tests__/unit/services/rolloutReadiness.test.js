import { beforeEach, describe, expect, jest, test } from '@jest/globals';

// A single mutable mock config object. The readiness module and the real
// moyasarService both import `config` from here, so mutating these properties
// between tests exercises every flag combination without touching a database.
const mockConfig = {};

jest.unstable_mockModule('../../../src/config/env.js', () => ({ config: mockConfig }));

const {
  ROLLOUT_READINESS_CODES,
  getInitiativeGatewayReadiness,
  getSmsTransportReadiness,
  getOtpOverSmsReadiness,
  getLegalDocumentsReadiness,
  getRolloutReadinessSnapshot,
  isInitiativeGatewayEnabled,
  isSmsTransportEnabled,
  isOtpOverSmsEnabled,
  isLegalDocumentsEnabled,
} = await import('../../../src/services/rolloutReadiness.js');

// isMoyasarEnabledForIos is the shared base that subscription AND financing
// checkout build on. Importing the real helper (which reads the same mock
// config) lets us prove the initiative flag never changes it.
const { isMoyasarEnabledForIos } = await import('../../../src/services/moyasarService.js');

// Distinctive sentinels so a leaked secret is unmistakable in serialized output.
const SECRET_MOYASAR_PUBLISHABLE = 'pk_live_LEAK_PUBLISHABLE';
const SECRET_MOYASAR_SECRET = 'sk_live_LEAK_SECRET';
const SECRET_SMS_API_KEY = 'sms_live_LEAK_APIKEY';
const SMS_PROVIDER_VALUE = 'unifonic';
const SMS_SENDER_VALUE = 'AlShuailSender';

// Fully-proven evidence for each domain (all runtime prerequisites satisfied).
const FULL_INITIATIVE_EVIDENCE = Object.freeze({
  initiativeSchemaReady: true,
  gatewayOperationalReady: true,
});
const FULL_SMS_EVIDENCE = Object.freeze({ providerAdapterReady: true });
const FULL_OTP_EVIDENCE = Object.freeze({ challengeStoreReady: true, sms: FULL_SMS_EVIDENCE });
const FULL_LEGAL_EVIDENCE = Object.freeze({
  documentSchemaReady: true,
  approvedTemplateReady: true,
});
const FULL_SNAPSHOT_EVIDENCE = Object.freeze({
  initiativeGatewayCheckout: FULL_INITIATIVE_EVIDENCE,
  smsTransport: FULL_SMS_EVIDENCE,
  otpOverSms: { challengeStoreReady: true },
  legalDocuments: FULL_LEGAL_EVIDENCE,
});

const resetConfig = () => {
  mockConfig.initiativeGateway = { enabled: false };
  mockConfig.sms = {
    enabled: false,
    provider: '',
    sender: '',
    supportedCountries: [],
    apiKey: '',
  };
  mockConfig.otpSms = { enabled: false };
  mockConfig.legalDocuments = { enabled: false };
  mockConfig.paymentGateway = {
    enabled: false,
    iosEnabled: false,
    reconciliationEnabled: false,
    provider: 'moyasar',
    currency: 'SAR',
    moyasar: { publishableKey: '', secretKey: '', webhookSecret: '' },
  };
  mockConfig.financingRepayment = {
    enabled: false,
    gatewayEnabled: false,
    remindersEnabled: false,
    businessTimeZone: 'Asia/Riyadh',
    intentTtlMinutes: 30,
  };
  mockConfig.featureFlags = { passwordAuthEnabled: true, otpAuthEnabled: true };
};

const enableBaseGateway = () => {
  mockConfig.paymentGateway.enabled = true;
  mockConfig.paymentGateway.iosEnabled = true;
  mockConfig.paymentGateway.moyasar.publishableKey = SECRET_MOYASAR_PUBLISHABLE;
  mockConfig.paymentGateway.moyasar.secretKey = SECRET_MOYASAR_SECRET;
};

const enableSms = () => {
  mockConfig.sms.enabled = true;
  mockConfig.sms.provider = SMS_PROVIDER_VALUE;
  mockConfig.sms.sender = SMS_SENDER_VALUE;
  mockConfig.sms.supportedCountries = ['SA', 'KW'];
  mockConfig.sms.apiKey = SECRET_SMS_API_KEY;
};

// Turn every flag and every configuration prerequisite on, leaving ONLY the
// runtime evidence unproven.
const enableAllFlagsAndConfig = () => {
  enableBaseGateway();
  enableSms();
  mockConfig.initiativeGateway.enabled = true;
  mockConfig.otpSms.enabled = true;
  mockConfig.legalDocuments.enabled = true;
};

beforeEach(() => {
  resetConfig();
});

describe('rollout readiness — defaults are fail-closed', () => {
  test('every domain is not-ready with a sanitized code when all flags are off', () => {
    expect(isInitiativeGatewayEnabled()).toBe(false);
    expect(isSmsTransportEnabled()).toBe(false);
    expect(isOtpOverSmsEnabled()).toBe(false);
    expect(isLegalDocumentsEnabled()).toBe(false);

    expect(getInitiativeGatewayReadiness()).toMatchObject({
      domain: 'initiative_gateway_checkout',
      ready: false,
      code: ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_DISABLED,
    });
    expect(getSmsTransportReadiness()).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.SMS_TRANSPORT_DISABLED,
    });
    expect(getOtpOverSmsReadiness()).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.OTP_SMS_DISABLED,
    });
    expect(getLegalDocumentsReadiness()).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.LEGAL_DOCUMENTS_DISABLED,
    });
  });

  test('every not-ready result carries a non-empty sanitized message', () => {
    const snapshot = getRolloutReadinessSnapshot();
    for (const [key, result] of Object.entries(snapshot)) {
      if (key === 'checkedAt') { continue; }
      expect(result.ready).toBe(false);
      expect(typeof result.message).toBe('string');
      expect(result.message.length).toBeGreaterThan(0);
    }
  });
});

describe('rollout readiness — flags/config alone are never ready without evidence', () => {
  test('enabling every flag and config prerequisite still fails closed with no evidence', () => {
    enableAllFlagsAndConfig();

    // No evidence supplied: each domain reports the FIRST unproven runtime
    // prerequisite rather than reporting ready.
    expect(getInitiativeGatewayReadiness()).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_SCHEMA_NOT_READY,
    });
    expect(getSmsTransportReadiness()).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.SMS_PROVIDER_ADAPTER_NOT_READY,
    });
    expect(getOtpOverSmsReadiness()).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.OTP_SMS_TRANSPORT_NOT_READY,
    });
    expect(getLegalDocumentsReadiness()).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.LEGAL_DOCUMENTS_SCHEMA_NOT_READY,
    });
  });

  test('the aggregate snapshot is entirely fail-closed when flags/config are on but evidence is omitted', () => {
    enableAllFlagsAndConfig();
    const snapshot = getRolloutReadinessSnapshot();
    expect(snapshot.initiativeGatewayCheckout.ready).toBe(false);
    expect(snapshot.smsTransport.ready).toBe(false);
    expect(snapshot.otpOverSms.ready).toBe(false);
    expect(snapshot.legalDocuments.ready).toBe(false);
  });

  test('non-boolean (e.g. truthy string) evidence is coerced to false', () => {
    enableAllFlagsAndConfig();
    expect(getInitiativeGatewayReadiness({
      initiativeSchemaReady: 'yes',
      gatewayOperationalReady: 1,
    })).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_SCHEMA_NOT_READY,
    });
  });
});

describe('rollout readiness — each missing prerequisite has its own stable code', () => {
  test('initiative gateway walks flag → base gateway → schema → operational', () => {
    expect(getInitiativeGatewayReadiness(FULL_INITIATIVE_EVIDENCE).code)
      .toBe(ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_DISABLED);

    mockConfig.initiativeGateway.enabled = true;
    expect(getInitiativeGatewayReadiness(FULL_INITIATIVE_EVIDENCE).code)
      .toBe(ROLLOUT_READINESS_CODES.PAYMENT_GATEWAY_DISABLED);

    enableBaseGateway();
    expect(getInitiativeGatewayReadiness({ gatewayOperationalReady: true }).code)
      .toBe(ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_SCHEMA_NOT_READY);

    expect(getInitiativeGatewayReadiness({ initiativeSchemaReady: true }).code)
      .toBe(ROLLOUT_READINESS_CODES.INITIATIVE_GATEWAY_OPERATIONAL_READINESS_UNVERIFIED);

    expect(getInitiativeGatewayReadiness(FULL_INITIATIVE_EVIDENCE))
      .toMatchObject({ ready: true, code: null });
  });

  test('SMS walks flag → provider → sender → countries → credential → adapter', () => {
    mockConfig.sms.enabled = true;
    expect(getSmsTransportReadiness(FULL_SMS_EVIDENCE).code)
      .toBe(ROLLOUT_READINESS_CODES.SMS_PROVIDER_NOT_CONFIGURED);

    mockConfig.sms.provider = SMS_PROVIDER_VALUE;
    expect(getSmsTransportReadiness(FULL_SMS_EVIDENCE).code)
      .toBe(ROLLOUT_READINESS_CODES.SMS_SENDER_NOT_CONFIGURED);

    mockConfig.sms.sender = SMS_SENDER_VALUE;
    expect(getSmsTransportReadiness(FULL_SMS_EVIDENCE).code)
      .toBe(ROLLOUT_READINESS_CODES.SMS_COUNTRIES_NOT_CONFIGURED);

    mockConfig.sms.supportedCountries = ['SA', 'KW'];
    expect(getSmsTransportReadiness(FULL_SMS_EVIDENCE).code)
      .toBe(ROLLOUT_READINESS_CODES.SMS_CREDENTIALS_NOT_CONFIGURED);

    mockConfig.sms.apiKey = SECRET_SMS_API_KEY;
    expect(getSmsTransportReadiness().code)
      .toBe(ROLLOUT_READINESS_CODES.SMS_PROVIDER_ADAPTER_NOT_READY);

    expect(getSmsTransportReadiness(FULL_SMS_EVIDENCE))
      .toMatchObject({ ready: true, code: null });
  });

  test('a whitespace-only credential does not satisfy SMS readiness', () => {
    enableSms();
    mockConfig.sms.apiKey = '   ';
    expect(getSmsTransportReadiness(FULL_SMS_EVIDENCE)).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.SMS_CREDENTIALS_NOT_CONFIGURED,
    });
  });

  test('OTP-over-SMS walks flag → SMS transport → challenge store', () => {
    mockConfig.otpSms.enabled = true; // OTP on, SMS off
    const transportBlocked = getOtpOverSmsReadiness({ challengeStoreReady: true });
    expect(transportBlocked).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.OTP_SMS_TRANSPORT_NOT_READY,
    });
    expect(transportBlocked.dependencies.smsTransport.ready).toBe(false);

    enableSms();
    const storeBlocked = getOtpOverSmsReadiness({ sms: FULL_SMS_EVIDENCE });
    expect(storeBlocked).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.OTP_SMS_CHALLENGE_STORE_NOT_READY,
    });
    // SMS transport IS proven ready here; only the challenge store is missing.
    expect(storeBlocked.dependencies.smsTransport.ready).toBe(true);

    const ready = getOtpOverSmsReadiness(FULL_OTP_EVIDENCE);
    expect(ready).toMatchObject({ ready: true, code: null });
    expect(ready.dependencies.smsTransport.ready).toBe(true);
  });

  test('legal documents walk flag → schema → approved template', () => {
    expect(getLegalDocumentsReadiness(FULL_LEGAL_EVIDENCE).code)
      .toBe(ROLLOUT_READINESS_CODES.LEGAL_DOCUMENTS_DISABLED);

    mockConfig.legalDocuments.enabled = true;
    expect(getLegalDocumentsReadiness({ approvedTemplateReady: true }).code)
      .toBe(ROLLOUT_READINESS_CODES.LEGAL_DOCUMENTS_SCHEMA_NOT_READY);

    expect(getLegalDocumentsReadiness({ documentSchemaReady: true }).code)
      .toBe(ROLLOUT_READINESS_CODES.LEGAL_DOCUMENTS_TEMPLATE_NOT_APPROVED);

    expect(getLegalDocumentsReadiness(FULL_LEGAL_EVIDENCE))
      .toMatchObject({ ready: true, code: null });
  });
});

describe('rollout readiness — happy paths require flag + config + all evidence', () => {
  test('each domain becomes ready only with every flag, config, and evidence satisfied', () => {
    enableAllFlagsAndConfig();

    expect(getInitiativeGatewayReadiness(FULL_INITIATIVE_EVIDENCE))
      .toMatchObject({ ready: true, code: null });
    expect(getSmsTransportReadiness(FULL_SMS_EVIDENCE))
      .toMatchObject({ ready: true, code: null });
    expect(getOtpOverSmsReadiness(FULL_OTP_EVIDENCE))
      .toMatchObject({ ready: true, code: null });
    expect(getLegalDocumentsReadiness(FULL_LEGAL_EVIDENCE))
      .toMatchObject({ ready: true, code: null });
  });

  test('the aggregate snapshot reports every domain ready with full evidence', () => {
    enableAllFlagsAndConfig();
    const snapshot = getRolloutReadinessSnapshot(FULL_SNAPSHOT_EVIDENCE);
    expect(snapshot.initiativeGatewayCheckout.ready).toBe(true);
    expect(snapshot.smsTransport.ready).toBe(true);
    expect(snapshot.otpOverSms.ready).toBe(true);
    expect(snapshot.legalDocuments.ready).toBe(true);
  });
});

describe('rollout readiness — domain independence', () => {
  test('toggling the initiative flag never changes the shared subscription/financing base', () => {
    enableBaseGateway();

    mockConfig.initiativeGateway.enabled = false;
    const baseWhenOff = isMoyasarEnabledForIos();
    expect(getInitiativeGatewayReadiness(FULL_INITIATIVE_EVIDENCE).ready).toBe(false);

    mockConfig.initiativeGateway.enabled = true;
    const baseWhenOn = isMoyasarEnabledForIos();
    expect(getInitiativeGatewayReadiness(FULL_INITIATIVE_EVIDENCE).ready).toBe(true);

    expect(baseWhenOff).toBe(true);
    expect(baseWhenOn).toBe(true);
  });

  test('toggling OTP-over-SMS never affects password login configuration', () => {
    const before = structuredClone(mockConfig.featureFlags);
    mockConfig.otpSms.enabled = true;
    getOtpOverSmsReadiness(FULL_OTP_EVIDENCE);
    mockConfig.otpSms.enabled = false;
    getOtpOverSmsReadiness(FULL_OTP_EVIDENCE);
    expect(mockConfig.featureFlags).toEqual(before);
    expect(mockConfig.featureFlags.passwordAuthEnabled).toBe(true);
  });

  test('legal-document readiness is independent of payments and notifications', () => {
    mockConfig.legalDocuments.enabled = true;
    expect(getLegalDocumentsReadiness(FULL_LEGAL_EVIDENCE)).toMatchObject({ ready: true });

    // Enabling or disabling the gateway / SMS must not change legal readiness.
    enableBaseGateway();
    enableSms();
    expect(getLegalDocumentsReadiness(FULL_LEGAL_EVIDENCE)).toMatchObject({ ready: true });

    mockConfig.legalDocuments.enabled = false;
    expect(getLegalDocumentsReadiness(FULL_LEGAL_EVIDENCE)).toMatchObject({
      ready: false,
      code: ROLLOUT_READINESS_CODES.LEGAL_DOCUMENTS_DISABLED,
    });
  });

  test('reading readiness never mutates existing subscription/financing config', () => {
    enableAllFlagsAndConfig();

    const paymentGatewayBefore = structuredClone(mockConfig.paymentGateway);
    const financingBefore = structuredClone(mockConfig.financingRepayment);

    getRolloutReadinessSnapshot(FULL_SNAPSHOT_EVIDENCE);
    getInitiativeGatewayReadiness(FULL_INITIATIVE_EVIDENCE);
    getSmsTransportReadiness(FULL_SMS_EVIDENCE);
    getOtpOverSmsReadiness(FULL_OTP_EVIDENCE);
    getLegalDocumentsReadiness(FULL_LEGAL_EVIDENCE);

    expect(mockConfig.paymentGateway).toEqual(paymentGatewayBefore);
    expect(mockConfig.financingRepayment).toEqual(financingBefore);
  });
});

describe('rollout readiness — no secret leakage', () => {
  test('the aggregate snapshot never echoes provider, sender, credential, or evidence values', () => {
    enableAllFlagsAndConfig();

    // Pass a secret-bearing sentinel as an evidence value to prove evidence is
    // never echoed (and is coerced to false, not trusted).
    const leakSentinel = 'EVIDENCE_SECRET_LEAK';
    const serialized = JSON.stringify(getRolloutReadinessSnapshot({
      ...FULL_SNAPSHOT_EVIDENCE,
      legalDocuments: { documentSchemaReady: leakSentinel, approvedTemplateReady: leakSentinel },
    }));

    for (const secret of [
      SECRET_MOYASAR_PUBLISHABLE,
      SECRET_MOYASAR_SECRET,
      SECRET_SMS_API_KEY,
      SMS_PROVIDER_VALUE,
      SMS_SENDER_VALUE,
      leakSentinel,
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });
});
