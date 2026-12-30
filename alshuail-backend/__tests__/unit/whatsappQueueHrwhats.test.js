import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';

// Worker -> real notificationService.deliverWhatsAppNotification -> mocked providers.
const mockHrSelected = jest.fn();
const mockHrState = jest.fn();
const mockHrSend = jest.fn();
const mockWaslaSelected = jest.fn();
const mockWaslaState = jest.fn();
const mockWaslaSend = jest.fn();
const mockUltra = jest.fn();
const mockTwilio = jest.fn();
jest.unstable_mockModule('../../src/services/hrwhatsService.js', () => ({
  isSelected: mockHrSelected, getDeliveryState: mockHrState, sendWhatsAppMessage: mockHrSend,
}));
jest.unstable_mockModule('../../src/services/waslatechService.js', () => ({
  isSelected: mockWaslaSelected, getDeliveryState: mockWaslaState, sendWhatsAppMessage: mockWaslaSend,
  normalizeWhatsAppPhone: (value) => String(value).replace(/^\+/, ''),
}));
jest.unstable_mockModule('../../src/services/ultramsgService.js', () => ({ sendWhatsAppMessage: mockUltra }));
jest.unstable_mockModule('../../src/services/twilioService.js', () => ({ sendWhatsAppMessage: mockTwilio }));
jest.unstable_mockModule('../../src/services/firebaseService.js', () => ({}));
jest.unstable_mockModule('../../src/services/database.js', () => ({ query: jest.fn(), getClient: jest.fn() }));
jest.unstable_mockModule('../../src/utils/logger.js', () => ({ log: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const { processWhatsAppBatch, enqueueWhatsApp, sendPacingMs, failureOf } = await import('../../src/services/whatsappQueueService.js');
const { deliverWhatsAppNotification } = await import('../../src/services/notificationService.js');

const MEMBER = '11111111-1111-1111-1111-111111111111';
const STAFF_MEMBER = '22222222-2222-2222-2222-222222222222';

function fakeClient({ jobs, recipients = {}, batchSize = 10 }) {
  const pending = [...jobs];
  const updates = [];
  const reasons = [];
  const calls = [];
  const client = {
    release: jest.fn(),
    query: jest.fn((sql, params = []) => Promise.resolve(respond(sql, params))),
  };
  function respond(sql, params) {
    calls.push(sql);
    if (sql.includes('pg_try_advisory_lock')) { return { rows: [{ locked: true }] }; }
    if (sql.includes('next_batch_at <= NOW() AS due')) {
      return { rows: [{ enabled: true, due: true, batch_size: batchSize, interval_seconds: 60 }] };
    }
    if (sql.startsWith('SELECT enabled FROM whatsapp_delivery_settings')) { return { rows: [{ enabled: true }] }; }
    if (sql.includes("SET status='sending'")) { const job = pending.shift(); return { rows: job ? [job] : [] }; }
    if (sql.includes('FROM members m')) { return { rows: recipients[params[0]] ? [recipients[params[0]]] : [] }; }
    if (sql.includes('SET status=$2')) { updates.push({ id: params[0], status: params[1], messageId: params[2] }); reasons.push({ id: params[0], reason: params[3], detail: params[4] }); return { rows: [] }; }
    return { rows: [], rowCount: 0 };
  }
  return { client, updates, reasons, calls };
}

const job = (overrides) => ({
  id: overrides.id, member_id: null, phone: null, body: 'عنوان\nتفاصيل',
  event_type: 'payment_receipt', idempotency_key: `key-${overrides.id}`, ...overrides,
});

const savedDelay = process.env.WHATSAPP_QUEUE_SEND_DELAY_MS;
beforeEach(() => {
  jest.clearAllMocks();
  mockHrSelected.mockReturnValue(true);
  mockWaslaSelected.mockReturnValue(false);
  mockHrState.mockResolvedValue({ ready: true, code: 'CONFIGURED', provider: 'hrwhats' });
  mockHrSend.mockResolvedValue({ success: true, messageId: 'wamid.x', status: 'accepted', provider: 'hrwhats' });
});
afterEach(() => {
  if (savedDelay === undefined) { delete process.env.WHATSAPP_QUEUE_SEND_DELAY_MS; } else { process.env.WHATSAPP_QUEUE_SEND_DELAY_MS = savedDelay; }
});

describe('deliverWhatsAppNotification routing', () => {
  test('hrwhats branch wins and receives eventType', async () => {
    const result = await deliverWhatsAppNotification('966500000001', 'عنوان\nتفاصيل', { idempotencyKey: 'k', eventType: 'staff_loan_review' });
    expect(result).toMatchObject({ success: true, provider: 'hrwhats', channel: 'whatsapp' });
    expect(mockHrSend).toHaveBeenCalledWith('966500000001', 'عنوان\nتفاصيل', { idempotencyKey: 'k', eventType: 'staff_loan_review' });
    expect(mockWaslaSend).not.toHaveBeenCalled();
    expect(mockUltra).not.toHaveBeenCalled();
    expect(mockTwilio).not.toHaveBeenCalled();
  });
  test('ambiguous hrwhats outcome never falls back', async () => {
    mockHrSend.mockResolvedValue({ success: false, status: 'unknown', provider: 'hrwhats' });
    expect(await deliverWhatsAppNotification('966500000001', 'x')).toMatchObject({ success: false, status: 'unknown' });
    expect(mockUltra).not.toHaveBeenCalled();
    expect(mockTwilio).not.toHaveBeenCalled();
  });
  test('waslatech still selected when hrwhats is not', async () => {
    mockHrSelected.mockReturnValue(false);
    mockWaslaSelected.mockReturnValue(true);
    mockWaslaSend.mockResolvedValue({ success: true, messageId: 'q', status: 'queued', provider: 'waslatech' });
    expect(await deliverWhatsAppNotification('966500000001', 'x')).toMatchObject({ provider: 'waslatech' });
    expect(mockHrSend).not.toHaveBeenCalled();
  });
});

describe('processWhatsAppBatch with hrwhats', () => {
  test('passes idempotency key and event type, maps outcomes and paces between sends', async () => {
    const { client, updates } = fakeClient({
      jobs: [job({ id: 'j1', phone: '966500000001' }), job({ id: 'j2', phone: '966500000002', event_type: 'news_announcement' }),
        job({ id: 'j3', phone: '966500000003' })],
    });
    mockHrSend
      .mockResolvedValueOnce({ success: true, messageId: 'w1', status: 'accepted' })
      .mockResolvedValueOnce({ success: false, status: 'unknown' })
      .mockResolvedValueOnce({ success: false, status: 'failed' });
    const sleep = jest.fn().mockResolvedValue();
    const result = await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep, pacingMs: 250 });
    expect(result).toEqual({ attempted: 3 });
    expect(mockHrSend).toHaveBeenNthCalledWith(1, '966500000001', 'عنوان\nتفاصيل', { idempotencyKey: 'key-j1', eventType: 'payment_receipt', campaignId: null });
    expect(mockHrSend).toHaveBeenNthCalledWith(2, '966500000002', 'عنوان\nتفاصيل', { idempotencyKey: 'key-j2', eventType: 'news_announcement', campaignId: null });
    expect(updates).toEqual([
      { id: 'j1', status: 'accepted', messageId: 'w1' },
      { id: 'j2', status: 'unknown', messageId: null },
      { id: 'j3', status: 'failed', messageId: null },
    ]);
    // Paced before each claim that follows a send (j2, j3 and the empty 4th claim).
    expect(sleep).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledWith(250);
    expect(client.release).toHaveBeenCalled();
  });

  test('rejected credentials requeue the job, pause sending and stop the batch', async () => {
    const { client, updates, calls } = fakeClient({
      jobs: [job({ id: 'j1', phone: '966500000001' }), job({ id: 'j2', phone: '966500000002' })],
    });
    mockHrSend.mockResolvedValueOnce({ success: false, status: 'failed', providerHalt: 'auth' });
    const result = await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() });
    expect(result).toEqual({ attempted: 1 });
    expect(mockHrSend).toHaveBeenCalledTimes(1);
    expect(updates).toEqual([]);
    expect(calls.some((sql) => sql.includes("SET status='pending',started_at=NULL"))).toBe(true);
    expect(calls.some((sql) => sql.includes('SET enabled=false'))).toBe(true);
  });

  test('rate limit requeues the job and backs off without pausing', async () => {
    const { client, updates, calls } = fakeClient({
      jobs: [job({ id: 'j1', phone: '966500000001' }), job({ id: 'j2', phone: '966500000002' })],
    });
    mockHrSend.mockResolvedValueOnce({ success: false, status: 'unknown', providerHalt: 'rate_limited' });
    expect(await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() })).toEqual({ attempted: 1 });
    expect(mockHrSend).toHaveBeenCalledTimes(1);
    expect(updates).toEqual([]);
    expect(calls.some((sql) => sql.includes("next_batch_at=NOW()+interval '10 minutes'"))).toBe(true);
    expect(calls.some((sql) => sql.includes('SET enabled=false'))).toBe(false);
  });

  test('not configured hrwhats claims nothing', async () => {
    mockHrState.mockResolvedValue({ ready: false, code: 'NOT_CONFIGURED', provider: 'hrwhats' });
    const { client, calls } = fakeClient({ jobs: [job({ id: 'j1', phone: '966500000001' })] });
    expect(await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() })).toEqual({ attempted: 0 });
    expect(calls.some((sql) => sql.includes("SET status='sending'"))).toBe(false);
    expect(mockHrSend).not.toHaveBeenCalled();
    expect(mockWaslaState).not.toHaveBeenCalled();
  });

  test('waslatech gate is unchanged (device queue >= 5 pauses)', async () => {
    mockHrSelected.mockReturnValue(false);
    mockWaslaSelected.mockReturnValue(true);
    mockWaslaState.mockResolvedValue({ ready: true, queued: 5 });
    const { client } = fakeClient({ jobs: [job({ id: 'j1', phone: '966500000001' })] });
    expect(await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() })).toEqual({ attempted: 0 });
    expect(mockWaslaState).toHaveBeenCalledWith();
  });

  test('staff jobs ignore member category prefs but respect enable_whatsapp=false', async () => {
    const { client, updates } = fakeClient({
      jobs: [
        job({ id: 's1', member_id: STAFF_MEMBER, phone: '966511111111', event_type: 'staff_loan_review' }),
        job({ id: 's2', member_id: MEMBER, phone: '966522222222', event_type: 'staff_payment_review' }),
      ],
      recipients: {
        [STAFF_MEMBER]: { phone: '966599999999', whatsapp_number: null, is_active: false,
          preferences: { enable_whatsapp: true, general_announcements: false, payment_receipts: false } },
        [MEMBER]: { phone: '966588888888', whatsapp_number: null, is_active: true, preferences: { enable_whatsapp: false } },
      },
    });
    await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() });
    expect(mockHrSend).toHaveBeenCalledTimes(1);
    expect(mockHrSend).toHaveBeenCalledWith('966511111111', expect.any(String), { idempotencyKey: 'key-s1', eventType: 'staff_loan_review', campaignId: null });
    expect(updates).toEqual([
      { id: 's1', status: 'accepted', messageId: 'wamid.x' },
      { id: 's2', status: 'skipped', messageId: null },
    ]);
  });

  test('announcement jobs follow the general_announcements preference', async () => {
    const { client, updates } = fakeClient({
      jobs: [
        job({ id: 'n1', member_id: MEMBER, event_type: 'news_announcement' }),
        job({ id: 'i1', member_id: MEMBER, event_type: 'initiative_announcement' }),
        job({ id: 'p1', member_id: MEMBER, event_type: 'payment_receipt' }),
      ],
      recipients: {
        [MEMBER]: { phone: '966500000009', whatsapp_number: '966500000010', is_active: true,
          preferences: { enable_whatsapp: true, general_announcements: false } },
      },
    });
    await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() });
    expect(updates.map((u) => [u.id, u.status])).toEqual([['n1', 'skipped'], ['i1', 'skipped'], ['p1', 'accepted']]);
    expect(mockHrSend).toHaveBeenCalledWith('966500000010', expect.any(String), { idempotencyKey: 'key-p1', eventType: 'payment_receipt', campaignId: null });
  });

  test('transactional notices are not gated by the marketing opt-out', async () => {
    const { client, updates } = fakeClient({
      jobs: [
        job({ id: 't1', member_id: MEMBER, event_type: 'tayseer_needs_supplement' }),
        job({ id: 't2', member_id: MEMBER, event_type: 'family_tree_addition_reviewed' }),
        job({ id: 't3', member_id: MEMBER, event_type: 'legal_document_completed' }),
        job({ id: 't4', member_id: MEMBER, event_type: 'balance_adjustment' }),
        job({ id: 't5', member_id: MEMBER, event_type: 'tayseer_approved' }),
      ],
      recipients: {
        [MEMBER]: { phone: '966500000009', whatsapp_number: null, is_active: true,
          preferences: { enable_whatsapp: true, general_announcements: false, payment_receipts: false, financing_updates: true,
            document_signature_requests: true } },
      },
    });
    await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() });
    expect(updates.map((u) => [u.id, u.status])).toEqual([
      ['t1', 'accepted'], ['t2', 'accepted'], ['t3', 'accepted'], ['t4', 'skipped'], ['t5', 'accepted'],
    ]);
  });

  test('tayseer notices follow financing_updates', async () => {
    const { client, updates } = fakeClient({
      jobs: [job({ id: 't1', member_id: MEMBER, event_type: 'tayseer_in_review' })],
      recipients: { [MEMBER]: { phone: '966500000009', is_active: true, preferences: { financing_updates: false } } },
    });
    await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() });
    expect(updates).toEqual([{ id: 't1', status: 'skipped', messageId: null }]);
  });

  test('campaign jobs pass their campaign id so the announcement template is used', async () => {
    const { client } = fakeClient({ jobs: [job({ id: 'c1', phone: '966500000001', event_type: 'payment_reminder', campaign_id: 'camp-1' })] });
    await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() });
    expect(mockHrSend).toHaveBeenCalledWith('966500000001', expect.any(String),
      { idempotencyKey: 'key-c1', eventType: 'payment_reminder', campaignId: 'camp-1' });
  });

  test('thrown send is recorded as unknown, never retried', async () => {
    mockHrSend.mockRejectedValueOnce(new Error('boom'));
    const { client, updates } = fakeClient({ jobs: [job({ id: 'j1', phone: '966500000001' })] });
    await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn() });
    expect(updates).toEqual([{ id: 'j1', status: 'unknown', messageId: null }]);
    expect(mockHrSend).toHaveBeenCalledTimes(1);
  });
});

describe('enqueueWhatsApp and pacing config', () => {
  test.each(['staff_loan_review', 'news_announcement', 'initiative_announcement'])('accepts %s', async (eventType) => {
    const executor = jest.fn().mockResolvedValue({ rows: [{ id: 'q1', status: 'pending' }] });
    await expect(enqueueWhatsApp({ phone: '+966500000001', body: 'عنوان\nنص', eventType, idempotencyKey: 'k' }, executor))
      .resolves.toMatchObject({ success: true, queued: true });
    expect(executor.mock.calls[0][1][3]).toBe(eventType);
    expect(executor.mock.calls[0][1][1]).toBe('966500000001');
  });
  test('sendPacingMs defaults and clamps', () => {
    delete process.env.WHATSAPP_QUEUE_SEND_DELAY_MS;
    expect(sendPacingMs()).toBe(500);
    expect(sendPacingMs('0')).toBe(0);
    expect(sendPacingMs('99999')).toBe(5000);
    expect(sendPacingMs('-5')).toBe(0);
    expect(sendPacingMs('abc')).toBe(500);
    process.env.WHATSAPP_QUEUE_SEND_DELAY_MS = '1200';
    expect(sendPacingMs()).toBe(1200);
  });
});

describe('failure reasons', () => {
  test('a member with no number fails as no_phone without calling the provider', async () => {
    const { client, updates, reasons } = fakeClient({
      jobs: [job({ id: 'n1', member_id: MEMBER })],
      recipients: { [MEMBER]: { phone: null, whatsapp_number: '  ', is_active: true, preferences: null } },
    });
    const result = await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn(), pacingMs: 0 });
    expect(result).toEqual({ attempted: 0 });
    expect(mockHrSend).not.toHaveBeenCalled();
    expect(updates).toEqual([{ id: 'n1', status: 'failed', messageId: null }]);
    expect(reasons).toEqual([{ id: 'n1', reason: 'no_phone', detail: null }]);
  });

  test('a provider rejection keeps the HTTP status and the provider message', async () => {
    const { client, reasons } = fakeClient({ jobs: [job({ id: 'r1', phone: '966500000001' }), job({ id: 'r2', phone: '966500000002' }), job({ id: 'r3', phone: '966500000003' })] });
    mockHrSend
      .mockResolvedValueOnce({ success: false, status: 'failed', httpStatus: 400, providerDetail: 'Recipient is not a WhatsApp user' })
      .mockResolvedValueOnce({ success: false, status: 'unknown' })
      .mockResolvedValueOnce({ success: true, messageId: 'w9', status: 'accepted' });
    await processWhatsAppBatch({ getClient: () => Promise.resolve(client), sleep: jest.fn(), pacingMs: 0 });
    expect(reasons).toEqual([
      { id: 'r1', reason: 'provider_rejected', detail: 'HTTP 400 · Recipient is not a WhatsApp user' },
      { id: 'r2', reason: 'outcome_unknown', detail: null },
      { id: 'r3', reason: null, detail: null },
    ]);
  });

  test('failureOf caps the stored detail', () => {
    expect(failureOf('failed', { httpStatus: 422, providerDetail: 'x'.repeat(400) }).detail).toHaveLength(200);
    expect(failureOf('skipped', { failureReason: 'no_phone' })).toEqual({ reason: null, detail: null });
  });
});
