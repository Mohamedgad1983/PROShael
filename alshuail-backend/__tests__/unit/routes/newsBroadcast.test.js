import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockEnqueueWhatsApp = jest.fn();
const mockQueueEnabled = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({ query: mockQuery, getClient: jest.fn() }));
jest.unstable_mockModule('../../../src/services/whatsappQueueService.js', () => ({
  enqueueWhatsApp: mockEnqueueWhatsApp,
  whatsappQueueEnabled: mockQueueEnabled,
}));
jest.unstable_mockModule('../../../src/middleware/auth.js', () => ({
  authenticateToken: (req, _res, next) => { req.user = { id: ADMIN_ID, role: 'admin' }; next(); },
}));
jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NEWS_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const M1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01';
const M2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccc02';

const { default: newsRouter } = await import('../../../src/routes/news.js');
const app = express();
app.use(express.json());
app.use('/api/news', newsRouter);

let state;
function installDb() {
  mockQuery.mockImplementation((sql, params) => Promise.resolve().then(() => route(sql, params)));
}
function route(sql, params = []) {
  {
    if (/SELECT role FROM users/.test(sql)) { return { rows: [{ role: state.role }] }; }
    if (/FROM news_announcements WHERE id/.test(sql)) { return { rows: state.news ? [state.news] : [] }; }
    if (/pg_trigger/.test(sql)) {
      if (state.probeFails) { throw new Error('probe failed'); }
      return { rows: [{ has_trigger: true, honors_skip: state.honorsSkip }] };
    }
    if (/INSERT INTO notifications[\s\S]*SELECT m\.id/.test(sql)) {
      state.fanout = { sql, params };
      return { rows: state.newInbox.map((id) => ({ member_id: id })) };
    }
    if (/INSERT INTO notifications/.test(sql)) { state.adminRow = params; return { rows: [] }; }
    if (/SELECT m\.id FROM members/.test(sql)) { return { rows: state.members.map((id) => ({ id })) }; }
    if (/FROM members/.test(sql)) { return { rows: state.members.map((id) => ({ id })) }; }
    if (/push_notification_tokens/.test(sql)) { return { rows: [] }; }
    throw new Error(`unexpected query: ${sql}`);
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  state = {
    news: { id: NEWS_ID, is_published: true, title_ar: 'اجتماع العائلة', content_ar: '<p>يسرنا دعوتكم</p>', priority: 'normal' },
    honorsSkip: true,
    role: 'super_admin',
    probeFails: false,
    members: [M1, M2],
    newInbox: [M1, M2],
  };
  installDb();
  mockQueueEnabled.mockReturnValue(true);
  mockEnqueueWhatsApp.mockResolvedValue({ success: true, queued: true });
});

describe('POST /api/news/:id/push-notification', () => {
  test('fans out one skip-WhatsApp inbox row per active member, idempotent per post', async () => {
    const res = await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ recipient_count: 2, inbox_created: 2, whatsapp_requested: false, whatsapp_queued: 0 });
    expect(state.fanout.sql).toMatch(/ON CONFLICT \(idempotency_key\)/);
    expect(state.fanout.sql).toMatch(/is_active = true AND m\.membership_status = 'active'/);
    const params = state.fanout.params;
    expect(JSON.parse(params[9])).toMatchObject({ whatsapp: 'skip', news_id: NEWS_ID });
    expect(params[10]).toBe(`news:${NEWS_ID}:`);
    expect(params[2]).toBe('news');
    expect(params[3]).toBe('news_announcement');
    expect(mockEnqueueWhatsApp).not.toHaveBeenCalled();
    // Admin tracking row carries no member_id and is excluded from member stats.
    expect(state.adminRow[0]).toBe(ADMIN_ID);
    expect(state.adminRow[8]).toBe('news_broadcast');
  });

  test('send_whatsapp=true queues one announcement per member in a stable campaign', async () => {
    const res = await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({ send_whatsapp: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ whatsapp_requested: true, whatsapp_queued: 2, whatsapp_failed: 0 });
    expect(mockEnqueueWhatsApp).toHaveBeenCalledTimes(2);
    const [job] = mockEnqueueWhatsApp.mock.calls[0];
    expect(job).toMatchObject({
      memberId: M1,
      eventType: 'news_announcement',
      campaignId: NEWS_ID,
      idempotencyKey: `news:${NEWS_ID}:${M1}`,
      createdBy: ADMIN_ID,
      body: 'اجتماع العائلة\nيسرنا دعوتكم',
    });
  });

  test('send_whatsapp must be literally true', async () => {
    await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({ send_whatsapp: 'true' });
    expect(mockEnqueueWhatsApp).not.toHaveBeenCalled();
  });

  test('a repeat broadcast creates no duplicate inbox rows and reuses queue keys', async () => {
    state.newInbox = [];
    const res = await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({ send_whatsapp: true });
    expect(res.body.inbox_created).toBe(0);
    const keys = mockEnqueueWhatsApp.mock.calls.map(([job]) => job.idempotencyKey);
    expect(keys).toEqual([`news:${NEWS_ID}:${M1}`, `news:${NEWS_ID}:${M2}`]);
  });

  test('WhatsApp is not queued while the delivery queue is disabled', async () => {
    mockQueueEnabled.mockReturnValue(false);
    const res = await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({ send_whatsapp: true });
    expect(res.body).toMatchObject({ whatsapp_queued: 0, whatsapp_skipped_reason: 'whatsapp_queue_disabled' });
    expect(mockEnqueueWhatsApp).not.toHaveBeenCalled();
  });

  test('no member fan-out when the trigger does not honour whatsapp skip yet', async () => {
    state.honorsSkip = false;
    const res = await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ inbox_created: 0, inbox_skipped_reason: 'whatsapp_skip_migration_missing' });
    expect(state.fanout).toBeUndefined();
  });

  test('a single enqueue failure is counted, not fatal', async () => {
    mockEnqueueWhatsApp.mockRejectedValueOnce(new Error('boom'));
    const res = await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({ send_whatsapp: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ whatsapp_queued: 1, whatsapp_failed: 1 });
  });

  test('an admin without campaign rights keeps the inbox broadcast but queues no WhatsApp', async () => {
    state.role = 'admin';
    const res = await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({ send_whatsapp: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      inbox_created: 2, whatsapp_requested: true, whatsapp_queued: 0, whatsapp_skipped_reason: 'forbidden_role',
    });
    expect(mockEnqueueWhatsApp).not.toHaveBeenCalled();
  });

  test('a failed member fan-out does not block the existing push broadcast', async () => {
    state.probeFails = true;
    const res = await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({ send_whatsapp: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      recipient_count: 2, inbox_created: 0, inbox_skipped_reason: 'broadcast_failed',
      whatsapp_queued: 0, whatsapp_skipped_reason: 'broadcast_failed',
    });
    expect(state.adminRow[0]).toBe(ADMIN_ID);
  });

  test('unpublished news is refused', async () => {
    state.news.is_published = false;
    const res = await request(app).post(`/api/news/${NEWS_ID}/push-notification`).send({ send_whatsapp: true });
    expect(res.status).toBe(400);
    expect(mockEnqueueWhatsApp).not.toHaveBeenCalled();
  });
});
