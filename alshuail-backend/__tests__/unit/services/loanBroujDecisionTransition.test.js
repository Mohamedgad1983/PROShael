/**
 * loanService.transitionStatus — the institution decision path.
 *
 * - `allowedFrom` narrows the production state machine for a caller
 *   (the institution may only decide on requests in its hands).
 * - The institution's approval (brouj_processing) notifies the member.
 */
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const LOAN_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '44444444-4444-4444-8444-444444444444';

const mockClient = { query: jest.fn(), release: jest.fn() };
const mockRecordStatusChange = jest.fn();
const mockCreateMemberNotification = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: jest.fn(),
  getClient: jest.fn(() => Promise.resolve(mockClient)),
}));
jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: { isDevelopment: true, isProduction: false, jwt: { secret: 'test-secret' } },
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.unstable_mockModule('../../../src/services/sequenceGenerator.js', () => ({
  allocateSequence: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/statusHistoryService.js', () => ({
  recordStatusChange: mockRecordStatusChange,
}));
jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  createMemberNotification: mockCreateMemberNotification,
  persistIdempotentMemberNotification: jest.fn(),
  sendPushNotification: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/staffAlertService.js', () => ({
  alertStaff: jest.fn(),
  FINANCE_REVIEWER_ROLES: ['financial_manager'],
}));
jest.unstable_mockModule('../../../src/services/legalDocumentService.js', () => ({
  LEGAL_SUBJECT_TYPE: { FAMILY_FINANCING: 'family_financing' },
  createInstanceFromApprovedTemplate: jest.fn(),
  getMemberDocument: jest.fn(),
}));

const { LOAN_STATUS, transitionStatus } = await import('../../../src/services/loanService.js');

function configureLoan(currentStatus) {
  mockClient.query.mockImplementation((sql, params) => {
    const text = String(sql);
    if (text.includes('FOR UPDATE')) {
      return Promise.resolve({ rows: [{ id: LOAN_ID, status: currentStatus }] });
    }
    if (text.startsWith('UPDATE loan_requests')) {
      return Promise.resolve({
        rows: [{ id: LOAN_ID, member_id: MEMBER_ID, sequence_number: 'LN-TEST-001', status: params[0] }],
      });
    }
    return Promise.resolve({ rows: [] });
  });
}

describe('loan institution decision transitions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateMemberNotification.mockResolvedValue({ success: true });
  });

  test('institution approval from forwarded_to_brouj commits and notifies the member', async () => {
    configureLoan(LOAN_STATUS.FORWARDED_TO_BROUJ);

    const updated = await transitionStatus({
      loanId: LOAN_ID,
      toStatus: LOAN_STATUS.BROUJ_PROCESSING,
      changedById: ACTOR_ID,
      note: 'موافقة المؤسسة',
      allowedFrom: [LOAN_STATUS.FORWARDED_TO_BROUJ],
      extraUpdates: { processed_by_brouj_id: ACTOR_ID },
    });

    expect(updated.status).toBe('brouj_processing');
    expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
    expect(mockRecordStatusChange).toHaveBeenCalledWith(expect.objectContaining({
      fromStatus: 'forwarded_to_brouj',
      toStatus: 'brouj_processing',
      changedById: ACTOR_ID,
    }));
    expect(mockCreateMemberNotification).toHaveBeenCalledWith(MEMBER_ID, expect.objectContaining({
      title: 'وافقت المؤسسة على طلبك',
      relatedId: LOAN_ID,
      data: expect.objectContaining({ status: 'brouj_processing' }),
    }));
  });

  test('institution rejection from brouj_processing is allowed', async () => {
    configureLoan(LOAN_STATUS.BROUJ_PROCESSING);

    const updated = await transitionStatus({
      loanId: LOAN_ID,
      toStatus: LOAN_STATUS.REJECTED,
      changedById: ACTOR_ID,
      note: 'رفض المؤسسة: سبب الاختبار',
      allowedFrom: [LOAN_STATUS.FORWARDED_TO_BROUJ, LOAN_STATUS.BROUJ_PROCESSING],
      extraUpdates: { rejection_reason: 'سبب الاختبار' },
    });

    expect(updated.status).toBe('rejected');
    expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
  });

  test('allowedFrom blocks a transition the base state machine would permit', async () => {
    // ready_for_disbursement → rejected is legal for the fund, not for the institution.
    configureLoan(LOAN_STATUS.READY_FOR_DISBURSEMENT);

    await expect(transitionStatus({
      loanId: LOAN_ID,
      toStatus: LOAN_STATUS.REJECTED,
      changedById: ACTOR_ID,
      note: 'رفض المؤسسة: متأخر',
      allowedFrom: [LOAN_STATUS.FORWARDED_TO_BROUJ, LOAN_STATUS.BROUJ_PROCESSING],
    })).rejects.toMatchObject({ code: 'ILLEGAL_TRANSITION' });

    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
    expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
    expect(mockCreateMemberNotification).not.toHaveBeenCalled();
  });

  test('without allowedFrom the production state machine is unchanged', async () => {
    configureLoan(LOAN_STATUS.READY_FOR_DISBURSEMENT);

    const updated = await transitionStatus({
      loanId: LOAN_ID,
      toStatus: LOAN_STATUS.REJECTED,
      changedById: ACTOR_ID,
      note: 'رفض الصندوق',
    });

    expect(updated.status).toBe('rejected');
  });

  test('approval is illegal once the request has moved past the institution decision', async () => {
    configureLoan(LOAN_STATUS.NAJIZ_UPLOADED);

    await expect(transitionStatus({
      loanId: LOAN_ID,
      toStatus: LOAN_STATUS.BROUJ_PROCESSING,
      changedById: ACTOR_ID,
      allowedFrom: [LOAN_STATUS.FORWARDED_TO_BROUJ],
    })).rejects.toMatchObject({ code: 'ILLEGAL_TRANSITION' });
  });
});
