import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: {
    legalDocuments: { enabled: false },
    otpSms: { enabled: false },
    sms: { enabled: false },
  },
}));
jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const { createLegalDocumentHandlers } = await import(
  '../../../src/controllers/legalDocumentController.js'
);

const MEMBER = '11111111-1111-4111-8111-111111111111';
const INSTANCE = '22222222-2222-4222-8222-222222222222';
const PARTICIPANT = '33333333-3333-4333-8333-333333333333';
const CHALLENGE = '44444444-4444-4444-8444-444444444444';
const HASH = 'a'.repeat(64);

function makeApp(overrides = {}) {
  const issued = {
    challenge: {
      challengeId: CHALLENGE,
      otp: '654321',
    },
    phoneE164: '+966555000111',
    instance: {
      id: INSTANCE,
      document_hash: HASH,
      template_version: 1,
    },
    participant: { id: PARTICIPANT, role: 'beneficiary' },
  };
  const deps = {
    listDocuments: jest.fn().mockResolvedValue([]),
    getDocument: jest.fn().mockResolvedValue({
      id: INSTANCE,
      document_number: 'LD-2026-TEST',
      status: 'pending_acceptance',
      participants: [],
      acceptances: [],
    }),
    readLegalReadiness: jest.fn().mockResolvedValue({ ready: true }),
    readChallengeReadiness: jest.fn().mockResolvedValue({ ready: true }),
    readOtpReadiness: jest.fn().mockReturnValue({ ready: true }),
    providerReady: jest.fn().mockReturnValue(true),
    issueChallenge: jest.fn().mockResolvedValue(issued),
    recordDelivery: jest.fn().mockResolvedValue({ success: true }),
    deliverOtp: jest.fn().mockResolvedValue({
      success: true,
      messageId: 'provider-message-1',
      status: 'accepted',
    }),
    acceptDocument: jest.fn().mockResolvedValue({
      ok: true,
      fully_accepted: false,
      completed: false,
      receipt: { receipt_number: 'LAR-TEST' },
      next_participant_role: 'witness_1',
    }),
    finalizeDocument: jest.fn().mockResolvedValue({
      finalized: true,
      instance: {
        id: INSTANCE,
        status: 'completed',
        subject_type: 'loan_request',
      },
    }),
    synchronizeWorkflow: jest.fn().mockResolvedValue({ synchronized: true, applicable: false }),
    getPdf: jest.fn().mockResolvedValue({
      document: { document_number: 'LD-2026-TEST' },
      buffer: Buffer.from('pdf'),
      immutable: true,
    }),
    ...overrides,
  };
  const handlers = createLegalDocumentHandlers(deps);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: MEMBER, role: 'member' };
    next();
  });
  app.get('/documents', handlers.listMy);
  app.get('/documents/:id', handlers.getMy);
  app.post('/documents/:id/challenge', handlers.requestAcceptanceChallenge);
  app.post('/documents/:id/verify-and-accept', handlers.verifyAndAccept);
  app.post('/documents/:id/finalize', handlers.retryFinalization);
  app.get('/documents/:id/history', handlers.history);
  app.get('/documents/:id/pdf', handlers.downloadPdf);
  return { app, deps, issued };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('legal-document member controller', () => {
  test('fails closed before issuing an OTP when the legal template is not approved', async () => {
    const { app, deps } = makeApp({
      readLegalReadiness: jest.fn().mockResolvedValue({
        ready: false,
        code: 'LEGAL_DOCUMENTS_TEMPLATE_NOT_APPROVED',
        message: 'لا يوجد قالب قانوني معتمد وفعّال',
      }),
    });
    const response = await request(app).post(`/documents/${INSTANCE}/challenge`).send({});
    expect(response.status).toBe(503);
    expect(response.body.code).toBe('LEGAL_DOCUMENTS_TEMPLATE_NOT_APPROVED');
    expect(deps.issueChallenge).not.toHaveBeenCalled();
    expect(deps.deliverOtp).not.toHaveBeenCalled();
  });

  test('delivers a bound document OTP without returning the plaintext code', async () => {
    const { app, deps } = makeApp();
    const response = await request(app)
      .post(`/documents/${INSTANCE}/challenge`)
      .set('x-installation-id', 'ios-installation-1234')
      .send({ participant_role: 'attacker_override' });

    expect(response.status).toBe(202);
    expect(response.body).toEqual(expect.objectContaining({
      challenge_id: CHALLENGE,
      document_hash: HASH,
      template_version: 1,
      participant_role: 'beneficiary',
    }));
    expect(JSON.stringify(response.body)).not.toContain('654321');
    expect(deps.issueChallenge).toHaveBeenCalledWith(expect.objectContaining({
      instanceId: INSTANCE,
      memberId: MEMBER,
      installationId: 'ios-installation-1234',
    }));
    expect(deps.issueChallenge.mock.calls[0][0]).not.toHaveProperty('participantRole');
    expect(deps.deliverOtp).toHaveBeenCalledWith(expect.objectContaining({
      phoneE164: '+966555000111',
      code: '654321',
      purpose: 'document_acceptance',
    }));
    expect(deps.recordDelivery).toHaveBeenCalledWith(expect.objectContaining({
      challengeId: CHALLENGE,
      success: true,
    }));
  });

  test('invalidates a challenge when SMS delivery fails and exposes no provider detail', async () => {
    const { app, deps } = makeApp({
      deliverOtp: jest.fn().mockRejectedValue(Object.assign(new Error('provider secret'), {
        code: 'SMS_PROVIDER_TIMEOUT',
      })),
    });
    const response = await request(app).post(`/documents/${INSTANCE}/challenge`).send({});
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain('provider secret');
    expect(JSON.stringify(response.body)).not.toContain('654321');
    expect(deps.recordDelivery).toHaveBeenCalledWith(expect.objectContaining({
      challengeId: CHALLENGE,
      success: false,
      providerStatus: 'failed',
    }));
  });

  test('accepts only the authenticated member and ignores signer overrides from the body', async () => {
    const { app, deps } = makeApp();
    const response = await request(app)
      .post(`/documents/${INSTANCE}/verify-and-accept`)
      .send({
        challenge_id: CHALLENGE,
        code: '654321',
        member_id: '99999999-9999-4999-8999-999999999999',
        participant_role: 'committee_chair',
        document_hash: 'b'.repeat(64),
      });
    expect(response.status).toBe(200);
    expect(response.body.data.receipt.receipt_number).toBe('LAR-TEST');
    expect(deps.acceptDocument).toHaveBeenCalledWith(expect.objectContaining({
      instanceId: INSTANCE,
      memberId: MEMBER,
      challengeId: CHALLENGE,
      code: '654321',
    }));
    const call = deps.acceptDocument.mock.calls[0][0];
    expect(call).not.toHaveProperty('participantRole');
    expect(call).not.toHaveProperty('documentHash');
  });

  test('maps every verification failure to one generic public OTP error', async () => {
    const { app } = makeApp({
      acceptDocument: jest.fn().mockResolvedValue({ ok: false, code: 'ROLE_MISMATCH' }),
    });
    const response = await request(app)
      .post(`/documents/${INSTANCE}/verify-and-accept`)
      .send({ challenge_id: CHALLENGE, code: '111111' });
    expect(response.status).toBe(400);
    expect(response.body).toEqual(expect.objectContaining({
      code: 'DOCUMENT_OTP_INVALID',
      message: 'رمز التحقق غير صالح أو منتهي الصلاحية',
    }));
    expect(JSON.stringify(response.body)).not.toContain('ROLE_MISMATCH');
  });

  test('finalizes the PDF and synchronizes the owning workflow after the last acceptance', async () => {
    const synchronizeWorkflow = jest.fn().mockResolvedValue({ synchronized: true, applicable: true });
    const { app, deps } = makeApp({
      acceptDocument: jest.fn().mockResolvedValue({
        ok: true,
        fully_accepted: true,
        receipt: { receipt_number: 'LAR-FINAL' },
      }),
      finalizeDocument: jest.fn().mockResolvedValue({
        finalized: true,
        instance: {
          id: INSTANCE,
          status: 'completed',
          subject_type: 'marriage_support_debt_acknowledgment',
          subject_id: '55555555-5555-4555-8555-555555555555',
        },
      }),
      synchronizeWorkflow,
    });
    const response = await request(app)
      .post(`/documents/${INSTANCE}/verify-and-accept`)
      .send({ challenge_id: CHALLENGE, code: '654321' });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(expect.objectContaining({
      completed: true,
      final_pdf_pending: false,
      workflow_sync_pending: false,
    }));
    expect(deps.finalizeDocument).toHaveBeenCalledWith(expect.objectContaining({
      instanceId: INSTANCE,
      completedBy: MEMBER,
    }));
    expect(synchronizeWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'completed' }),
      MEMBER,
    );
  });

  test('returns masked server-owned history and streams a member-authorized PDF', async () => {
    const { app, deps } = makeApp();
    const history = await request(app).get(`/documents/${INSTANCE}/history`);
    expect(history.status).toBe(200);
    expect(history.body.data.document_number).toBe('LD-2026-TEST');

    const pdf = await request(app).get(`/documents/${INSTANCE}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(deps.getPdf).toHaveBeenCalledWith(INSTANCE, MEMBER);
  });

  test('retries final PDF creation only after proving participant access', async () => {
    const completedDocument = {
      id: INSTANCE,
      document_number: 'LD-2026-TEST',
      status: 'completed',
      document_hash: HASH,
      template_version: 1,
      participants: [],
      acceptances: [],
    };
    const getDocument = jest
      .fn()
      .mockResolvedValueOnce({ ...completedDocument, status: 'pending_acceptance' })
      .mockResolvedValueOnce(completedDocument);
    const synchronizeWorkflow = jest.fn().mockResolvedValue({
      synchronized: true,
      applicable: false,
    });
    const { app, deps } = makeApp({ getDocument, synchronizeWorkflow });

    const response = await request(app).post(`/documents/${INSTANCE}/finalize`).send({});

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(expect.objectContaining({
      document: expect.objectContaining({ status: 'completed' }),
      finalized: true,
      workflow_sync_pending: false,
    }));
    expect(getDocument).toHaveBeenNthCalledWith(1, INSTANCE, MEMBER);
    expect(deps.finalizeDocument).toHaveBeenCalledWith(expect.objectContaining({
      instanceId: INSTANCE,
      completedBy: MEMBER,
    }));
    expect(synchronizeWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'completed' }),
      MEMBER,
    );
    expect(getDocument).toHaveBeenNthCalledWith(2, INSTANCE, MEMBER);
  });

  test('does not finalize a document hidden from the authenticated member', async () => {
    const { app, deps } = makeApp({
      getDocument: jest.fn().mockResolvedValue(null),
    });

    const response = await request(app).post(`/documents/${INSTANCE}/finalize`).send({});

    expect(response.status).toBe(404);
    expect(response.body.code).toBe('DOCUMENT_NOT_FOUND');
    expect(deps.finalizeDocument).not.toHaveBeenCalled();
    expect(deps.synchronizeWorkflow).not.toHaveBeenCalled();
  });
});

// Exercise the real document delivery orchestrator through the HTTP controller.
const { deliverDocumentOtp } = await import('../../../src/services/documentOtpDeliveryService.js');
test.each(['sent', 'failed', 'unknown'])('HTTP response reflects WhatsApp %s and fallback', async status => {
  const sendSms = jest.fn().mockResolvedValue({ success: true, status: 'pending', messageId: 'sms-fallback' });
  const { app, deps } = makeApp({ deliverOtp: input => deliverDocumentOtp(input, {
    channel: 'whatsapp', isWaslatech: () => true, getState: async () => ({ ready: true, queued: 0 }),
    sendWhatsApp: async () => ({ success: true, status: 'queued', messageId: 'wa-queued' }),
    readReceipt: async () => ({ status }), sleep: async () => {}, smsReady: () => ({ ready: true }), sendSms,
  }) });
  const response = await request(app).post(`/documents/${INSTANCE}/challenge`).send({});
  expect(response.status).toBe(202);
  expect(response.body.delivery_channel).toBe(status === 'sent' ? 'whatsapp' : 'sms');
  expect(response.body.delivery_status).toBe(status === 'sent' ? 'sent' : 'pending');
  expect(sendSms).toHaveBeenCalledTimes(status === 'sent' ? 0 : 1);
  expect(JSON.stringify(response.body)).not.toContain('654321');
  expect(deps.recordDelivery).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
});
test('HTTP both-channel failure invalidates challenge and offers no success payload', async () => {
  const { app, deps } = makeApp({ deliverOtp: input => deliverDocumentOtp(input, {
    channel: 'whatsapp', isWaslatech: () => true, getState: async () => ({ ready: false }),
    smsReady: () => ({ ready: true }), sendSms: async () => ({ success: false, status: 'failed' }),
  }) });
  const response = await request(app).post(`/documents/${INSTANCE}/challenge`).send({});
  expect(response.status).toBe(503);
  expect(response.body.success).toBe(false);
  expect(response.body.challenge_id).toBeUndefined();
  expect(deps.recordDelivery).toHaveBeenCalledWith(expect.objectContaining({ success: false, providerStatus: 'failed' }));
});
