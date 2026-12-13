/**
 * State-machine / transaction tests for loanService.transitionStatus.
 *
 * The loan lifecycle moves money (disbursement creates an expenses row), so the
 * important safety property is that ONLY allowed transitions run, inside a
 * transaction, with the row locked (FOR UPDATE). In particular a terminal loan
 * (completed/rejected/cancelled) must not transition again — that blocks e.g.
 * re-completing (double-disbursing) a loan.
 *
 * Ported from origin/main; mocks adapted to this branch's loanService, which
 * also imports staffAlertService, legalDocumentService and config/env.
 */

import { jest, describe, test, expect, beforeEach } from '@jest/globals';

const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockRecordStatusChange = jest.fn();
const mockCreateMemberNotification = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient
}));
jest.unstable_mockModule('../../../src/config/env.js', () => ({
  config: { isDevelopment: true, isProduction: false, jwt: { secret: 'test-secret' } },
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));
jest.unstable_mockModule('../../../src/services/statusHistoryService.js', () => ({
  recordStatusChange: mockRecordStatusChange,
}));
jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  createMemberNotification: mockCreateMemberNotification,
  persistIdempotentMemberNotification: jest.fn(),
  sendPushNotification: jest.fn(),
}));
jest.unstable_mockModule('../../../src/services/sequenceGenerator.js', () => ({ allocateSequence: jest.fn() }));
jest.unstable_mockModule('../../../src/services/staffAlertService.js', () => ({
  alertStaff: jest.fn(),
  FINANCE_REVIEWER_ROLES: ['financial_manager'],
}));
jest.unstable_mockModule('../../../src/services/legalDocumentService.js', () => ({
  LEGAL_SUBJECT_TYPE: { FAMILY_FINANCING: 'family_financing' },
  createInstanceFromApprovedTemplate: jest.fn(),
  getMemberDocument: jest.fn(),
}));

const { transitionStatus, LOAN_STATUS } = await import('../../../src/services/loanService.js');

function makeClient(loanRow) {
  const calls = [];
  const client = {
    query: jest.fn((sql, params) => {
      const t = String(sql);
      calls.push(t.trim().split('\n')[0].slice(0, 40));
      if (t.includes('FOR UPDATE')) {return { rows: loanRow ? [loanRow] : [] };}
      if (t.includes('UPDATE loan_requests')) {
        return { rows: [{ id: loanRow?.id, member_id: 'M1', sequence_number: 'LN-TEST-001', status: params[0] }] };
      }
      return { rows: [] };
    }),
    release: jest.fn(),
    calls
  };
  return client;
}
const verbs = (c) => c.calls.map((x) => x.split(' ')[0]);

describe('loanService.transitionStatus — state machine + transaction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRecordStatusChange.mockResolvedValue(undefined);
    mockCreateMemberNotification.mockResolvedValue({ success: true, inAppStored: true, deliveredVia: 'in_app' });
  });

  test('missing loan rolls back and never commits (NOT_FOUND)', async () => {
    const client = makeClient(null);
    mockGetClient.mockResolvedValue(client);

    await expect(
      transitionStatus({ loanId: 'x', toStatus: LOAN_STATUS.UNDER_FUND_REVIEW, changedById: 'u1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const v = verbs(client);
    expect(v).toContain('ROLLBACK');
    expect(v).not.toContain('COMMIT');
    expect(mockRecordStatusChange).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test.each([LOAN_STATUS.COMPLETED, LOAN_STATUS.REJECTED, LOAN_STATUS.CANCELLED])(
    'terminal loan (%s) cannot transition — no UPDATE, rollback (double-disburse guard)',
    async (terminal) => {
      const client = makeClient({ id: 'L1', status: terminal });
      mockGetClient.mockResolvedValue(client);

      await expect(
        transitionStatus({ loanId: 'L1', toStatus: LOAN_STATUS.COMPLETED, changedById: 'u1' })
      ).rejects.toMatchObject({ code: 'ILLEGAL_TRANSITION' });

      expect(client.calls.some((c) => c.includes('UPDATE loan_requests'))).toBe(false);
      const v = verbs(client);
      expect(v).toContain('ROLLBACK');
      expect(v).not.toContain('COMMIT');
      expect(mockRecordStatusChange).not.toHaveBeenCalled();
      expect(mockCreateMemberNotification).not.toHaveBeenCalled();
      expect(client.release).toHaveBeenCalledTimes(1);
    }
  );

  test('skipping a stage (submitted -> completed) is rejected', async () => {
    const client = makeClient({ id: 'L3', status: LOAN_STATUS.SUBMITTED });
    mockGetClient.mockResolvedValue(client);

    await expect(
      transitionStatus({ loanId: 'L3', toStatus: LOAN_STATUS.COMPLETED, changedById: 'u1' })
    ).rejects.toMatchObject({ code: 'ILLEGAL_TRANSITION' });
    expect(client.calls.some((c) => c.includes('UPDATE loan_requests'))).toBe(false);
  });

  test('a valid transition locks, updates, writes history and commits exactly once', async () => {
    const client = makeClient({ id: 'L2', status: LOAN_STATUS.SUBMITTED });
    mockGetClient.mockResolvedValue(client);

    const res = await transitionStatus({ loanId: 'L2', toStatus: LOAN_STATUS.UNDER_FUND_REVIEW, changedById: 'u1' });

    const v = verbs(client);
    expect(v[0]).toBe('BEGIN');
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes('FOR UPDATE'))).toBe(true);
    expect(client.calls.some((c) => c.includes('UPDATE loan_requests'))).toBe(true);
    expect(v.filter((x) => x === 'COMMIT')).toHaveLength(1);
    expect(v).not.toContain('ROLLBACK');
    expect(mockRecordStatusChange).toHaveBeenCalledWith(expect.objectContaining({
      tableName: 'loan_request_status_history',
      recordId: 'L2',
      fromStatus: LOAN_STATUS.SUBMITTED,
      toStatus: LOAN_STATUS.UNDER_FUND_REVIEW,
      client,
    }));
    expect(res).toMatchObject({ status: LOAN_STATUS.UNDER_FUND_REVIEW });
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('history write failure rolls the status change back', async () => {
    const client = makeClient({ id: 'L4', status: LOAN_STATUS.SUBMITTED });
    mockGetClient.mockResolvedValue(client);
    mockRecordStatusChange.mockRejectedValueOnce(new Error('history down'));

    await expect(
      transitionStatus({ loanId: 'L4', toStatus: LOAN_STATUS.UNDER_FUND_REVIEW, changedById: 'u1' })
    ).rejects.toThrow('history down');

    const v = verbs(client);
    expect(v).toContain('ROLLBACK');
    expect(v).not.toContain('COMMIT');
    expect(mockCreateMemberNotification).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
