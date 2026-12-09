import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';

const enqueueWhatsApp = jest.fn();
let queueEnabled = true;
const warn = jest.fn();

jest.unstable_mockModule('../../src/services/database.js', () => ({ query: jest.fn() }));
jest.unstable_mockModule('../../src/services/whatsappQueueService.js', () => ({
  enqueueWhatsApp,
  whatsappQueueEnabled: () => queueEnabled,
}));
jest.unstable_mockModule('../../src/utils/logger.js', () => ({
  log: { warn, info: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const { notifyStaff, alertStaff } = await import('../../src/services/staffAlertService.js');

// Executor fake: first call returns recipients, second call returns the
// phones of excluded members.
function executorFor(recipients, excluded = []) {
  return jest.fn((sql) => {
    if (/FROM users u/.test(sql)) { return Promise.resolve({ rows: recipients }); }
    if (/m\.id::text = ANY/.test(sql)) { return Promise.resolve({ rows: excluded }); }
    return Promise.reject(new Error(`unexpected sql ${sql}`));
  });
}

const baseAlert = {
  roles: ['super_admin', 'financial_manager'],
  title: 'دفعة بانتظار المراجعة',
  body: 'رفع عضو وصل تحويل',
  eventType: 'payment_pending_review',
  relatedId: 'p1',
  relatedType: 'payment',
  idempotencyKey: 'payment:p1:receipt',
};

describe('notifyStaff', () => {
  beforeEach(() => {
    queueEnabled = true;
    enqueueWhatsApp.mockReset().mockResolvedValue({ success: true });
    warn.mockReset();
  });

  test('queues one staff_ template job per unique phone', async () => {
    const executor = executorFor([
      { user_id: 'u1', user_phone: '0551234567', member_id: null, member_phone: null },
      { user_id: 'u2', user_phone: '+966 55 123 4567', member_id: null, member_phone: null },
      { user_id: null, user_phone: null, member_id: 'm3', member_phone: '96551447806' },
    ]);
    const result = await notifyStaff(baseAlert, executor);

    expect(result).toEqual({ queued: 2, skipped: 0, failed: 0, recipients: 2 });
    expect(enqueueWhatsApp).toHaveBeenCalledTimes(2);
    expect(enqueueWhatsApp).toHaveBeenNthCalledWith(1, {
      phone: '966551234567',
      memberId: null,
      body: 'دفعة بانتظار المراجعة\nرفع عضو وصل تحويل',
      eventType: 'staff_payment_pending_review',
      idempotencyKey: 'staff:payment:p1:receipt:966551234567',
    }, executor);
    expect(enqueueWhatsApp.mock.calls[1][0]).toMatchObject({ phone: '96551447806', memberId: 'm3' });
    expect(executor.mock.calls[0][1]).toEqual([['super_admin', 'financial_manager']]);
  });

  test('prefers users.phone and always links the member so its WhatsApp preferences apply', async () => {
    const executor = executorFor([
      { user_id: 'u1', user_phone: '0551111111', member_id: 'm1', member_phone: '0552222222' },
      { user_id: 'u2', user_phone: null, member_id: 'm2', member_phone: '0553333333' },
    ]);
    await notifyStaff(baseAlert, executor);
    expect(enqueueWhatsApp.mock.calls[0][0]).toMatchObject({ phone: '966551111111', memberId: 'm1' });
    expect(enqueueWhatsApp.mock.calls[1][0]).toMatchObject({ phone: '966553333333', memberId: 'm2' });
  });

  test('never alerts the applicant: excluded member id or same phone', async () => {
    const executor = executorFor([
      { user_id: 'u1', user_phone: null, member_id: 'applicant', member_phone: '0554444444' },
      { user_id: 'u2', user_phone: '0554444444', member_id: null, member_phone: null },
      { user_id: 'u3', user_phone: '0555555555', member_id: null, member_phone: null },
    ], [{ phone: '966554444444', whatsapp_number: null }]);
    const result = await notifyStaff({ ...baseAlert, excludeMemberIds: ['applicant'] }, executor);
    expect(result.queued).toBe(1);
    expect(enqueueWhatsApp.mock.calls[0][0].phone).toBe('966555555555');
  });

  test('isExcluded predicate filters recipients and fails closed', async () => {
    const executor = executorFor([
      { user_id: 'u1', user_phone: '0551000001', member_id: null, member_phone: null },
      { user_id: 'u2', user_phone: '0551000002', member_id: null, member_phone: null },
      { user_id: 'u3', user_phone: '0551000003', member_id: null, member_phone: null },
    ]);
    const isExcluded = jest.fn(({ userId }) => (userId === 'u2'
      ? Promise.reject(new Error('db down'))
      : Promise.resolve(userId === 'u1')));
    const result = await notifyStaff({ ...baseAlert, isExcluded }, executor);
    expect(result.queued).toBe(1);
    expect(enqueueWhatsApp.mock.calls[0][0].phone).toBe('966551000003');
  });

  test('passes tayseer staff roles as a second parameter', async () => {
    const executor = executorFor([]);
    await notifyStaff({ ...baseAlert, roles: ['super_admin'], tayseerStaffRoles: ['intake'] }, executor);
    expect(executor.mock.calls[0][0]).toContain('tayseer_staff');
    expect(executor.mock.calls[0][1]).toEqual([['super_admin'], ['intake']]);
  });

  test('skips invalid phones and keeps going after an enqueue failure', async () => {
    enqueueWhatsApp.mockRejectedValueOnce(new Error('boom'));
    const executor = executorFor([
      { user_id: 'u0', user_phone: 'abc', member_id: null, member_phone: null },
      { user_id: 'u1', user_phone: '0551000001', member_id: null, member_phone: null },
      { user_id: 'u2', user_phone: '0551000002', member_id: null, member_phone: null },
    ]);
    const result = await notifyStaff(baseAlert, executor);
    expect(result).toEqual({ queued: 1, skipped: 1, failed: 1, recipients: 2 });
  });

  test('never throws when the recipient query fails', async () => {
    const executor = jest.fn().mockRejectedValue(new Error('relation does not exist'));
    await expect(notifyStaff(baseAlert, executor)).resolves.toMatchObject({ queued: 0 });
    expect(warn).toHaveBeenCalled();
  });

  test('does nothing when the WhatsApp queue is disabled or input is incomplete', async () => {
    const executor = executorFor([{ user_id: 'u1', user_phone: '0551000001' }]);
    queueEnabled = false;
    await expect(notifyStaff(baseAlert, executor)).resolves.toMatchObject({ disabled: true });
    queueEnabled = true;
    await notifyStaff({ ...baseAlert, idempotencyKey: '' }, executor);
    expect(executor).not.toHaveBeenCalled();
  });

  test('alertStaff is fire-and-forget', async () => {
    const executor = executorFor([{ user_id: 'u1', user_phone: '0551000001' }]);
    expect(alertStaff(baseAlert, executor)).toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(enqueueWhatsApp).toHaveBeenCalledTimes(1);
  });
});

// Optional real-PostgreSQL check of the recipient SQL:
//   createdb hrwhats_test_<pid>; STAFF_ALERT_PG_DB=hrwhats_test_<pid> node scripts/run-jest.mjs __tests__/unit/staffAlertService.test.js
const pgDatabase = process.env.STAFF_ALERT_PG_DB || '';
if (pgDatabase && !/^hrwhats_test_[a-z0-9_]+$/.test(pgDatabase)) {
  throw new Error('Refusing staff alert SQL check outside a disposable hrwhats_test_ database');
}
const describePg = pgDatabase ? describe : describe.skip;

describePg('notifyStaff recipient SQL on PostgreSQL', () => {
  let pool;
  const executor = (sql, params) => pool.query(sql, params);

  beforeAll(async () => {
    const pg = (await import('pg')).default;
    pool = new pg.Pool({ host: process.env.STAFF_ALERT_PG_HOST || '/tmp', database: pgDatabase });
    await pool.query(`
      DROP TABLE IF EXISTS users, members, tayseer_staff;
      CREATE TABLE members (id uuid PRIMARY KEY, phone text, whatsapp_number text, role text,
        is_active boolean, deleted_at timestamptz, user_id uuid);
      CREATE TABLE users (id uuid PRIMARY KEY, phone text, role text, roles text[], is_active boolean, member_id uuid);
      CREATE TABLE tayseer_staff (user_id text PRIMARY KEY, role text NOT NULL);
      INSERT INTO members VALUES
        ('00000000-0000-0000-0000-00000000000a', '0551000001', NULL, 'member', true, NULL, NULL),
        ('00000000-0000-0000-0000-00000000000b', '0551000002', '0551000009', 'financial_manager', true, NULL, NULL),
        ('00000000-0000-0000-0000-00000000000c', '0551000003', NULL, 'financial_manager', false, NULL, NULL),
        ('00000000-0000-0000-0000-00000000000d', '0551000004', NULL, 'member', true, NULL, NULL);
      INSERT INTO users VALUES
        ('10000000-0000-0000-0000-000000000001', NULL, 'super_admin', NULL, true, '00000000-0000-0000-0000-00000000000a'),
        ('10000000-0000-0000-0000-000000000002', '0551000005', 'member', ARRAY['financial_manager'], true, NULL),
        ('10000000-0000-0000-0000-000000000003', '0551000006', 'super_admin', NULL, false, NULL);
      INSERT INTO tayseer_staff VALUES ('00000000-0000-0000-0000-00000000000d', 'intake');
    `);
  });

  afterAll(async () => {
    await pool?.query('DROP TABLE IF EXISTS users, members, tayseer_staff');
    await pool?.end();
  });

  beforeEach(() => { queueEnabled = true; warn.mockReset(); enqueueWhatsApp.mockReset().mockResolvedValue({ success: true }); });

  test('finds active users (role/roles), linked member phones, member roles and tayseer staff', async () => {
    await notifyStaff({ ...baseAlert, tayseerStaffRoles: ['intake'] }, executor);
    const sent = enqueueWhatsApp.mock.calls.map(([job]) => `${job.phone}|${job.memberId}`).sort();
    expect(sent).toEqual([
      '966551000001|00000000-0000-0000-0000-00000000000a',
      '966551000004|00000000-0000-0000-0000-00000000000d',
      '966551000005|null',
      '966551000009|00000000-0000-0000-0000-00000000000b',
    ]);
  });

  test('works on a schema without the optional columns', async () => {
    await pool.query('ALTER TABLE users DROP COLUMN roles, DROP COLUMN member_id');
    await pool.query('ALTER TABLE members DROP COLUMN whatsapp_number, DROP COLUMN user_id, DROP COLUMN deleted_at');
    const result = await notifyStaff({ ...baseAlert, excludeMemberIds: ['00000000-0000-0000-0000-00000000000b'] }, executor);
    expect(warn).not.toHaveBeenCalledWith('[staffAlert] staff alert failed', expect.anything());
    expect(enqueueWhatsApp.mock.calls.map(([job]) => job.phone)).toEqual([]);
    expect(result.skipped).toBe(2); // admin without any phone + the excluded applicant
  });
});
