import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';

// Template selection + HRwhats header component + queue wiring for the
// initiative card template (HRWHATS_TEMPLATE_INITIATIVE).
const mockLog = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
jest.unstable_mockModule('../../src/utils/logger.js', () => ({ log: mockLog }));
jest.unstable_mockModule('../../src/services/database.js', () => ({ query: jest.fn(), getClient: jest.fn() }));

const { resolveWhatsAppTemplate, initiativeCardApplies, initiativeTemplateName } = await import('../../src/config/whatsappTemplates.js');
const hrwhats = await import('../../src/services/hrwhatsService.js');
const { processWhatsAppBatch } = await import('../../src/services/whatsappQueueService.js');
const { buildInitiativeCardUrl } = await import('../../src/services/initiativeCardImage.js');

const ENV_KEYS = ['WHATSAPP_NOTIFICATION_PROVIDER', 'HRWHATS_API_TOKEN', 'HRWHATS_API_BASE_URL',
  'HRWHATS_TEMPLATE_ANNOUNCEMENT', 'HRWHATS_TEMPLATE_INITIATIVE', 'HRWHATS_TEMPLATE_LANG'];
const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const INITIATIVE = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const REMINDER_CAMPAIGN = '5f0c1d2e-3a4b-5c6d-8e7f-901234567890';
const CARD_URL = `https://api.alshailfund.com/i/card/${INITIATIVE}.0123456789abcdef01234567.png`;

const okFetch = () => jest.fn().mockResolvedValue({
  ok: true, status: 200, json: () => Promise.resolve({ messages: [{ id: 'wamid.1' }] }),
});

beforeEach(() => {
  jest.clearAllMocks();
  for (const key of ENV_KEYS) { delete process.env[key]; }
  process.env.HRWHATS_API_TOKEN = 'test-token-not-real';
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) { delete process.env[key]; } else { process.env[key] = saved[key]; }
  }
});

describe('template selection', () => {
  test('feature off when env unset or blank', () => {
    expect(initiativeTemplateName()).toBeNull();
    process.env.HRWHATS_TEMPLATE_INITIATIVE = '   ';
    expect(initiativeTemplateName()).toBeNull();
    expect(initiativeCardApplies('initiative_announcement')).toBe(false);
    expect(resolveWhatsAppTemplate('initiative_announcement', { campaign: true, headerImage: true }))
      .toEqual({ key: 'announcement', name: 'alshuail_announcement', language: 'ar' });
  });

  test('env set + header image selects the initiative template', () => {
    process.env.HRWHATS_TEMPLATE_INITIATIVE = ' alshuail_initiative ';
    expect(resolveWhatsAppTemplate('initiative_announcement', { campaign: true, headerImage: true }))
      .toEqual({ key: 'initiative', name: 'alshuail_initiative', language: 'ar' });
  });

  test('no header image (initiative not found) or other events fall back', () => {
    process.env.HRWHATS_TEMPLATE_INITIATIVE = 'alshuail_initiative';
    expect(resolveWhatsAppTemplate('initiative_announcement', { campaign: true }).key).toBe('announcement');
    expect(resolveWhatsAppTemplate('news_announcement', { campaign: true, headerImage: true }).key).toBe('announcement');
    expect(resolveWhatsAppTemplate('payment_receipt', { headerImage: true }).key).toBe('update');
    expect(initiativeCardApplies('news_announcement')).toBe(false);
  });
});

describe('hrwhats header component', () => {
  test('sendTemplateMessage puts the image header before the body', async () => {
    const fetchImpl = okFetch();
    const result = await hrwhats.sendTemplateMessage('966500000001', {
      name: 'alshuail_initiative', language: 'ar', parameters: ['عنوان', 'تفاصيل'], headerImageUrl: CARD_URL,
    }, { fetchImpl });
    expect(result).toMatchObject({ success: true, messageId: 'wamid.1' });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).template).toEqual({
      name: 'alshuail_initiative',
      language: { code: 'ar' },
      components: [
        { type: 'header', parameters: [{ type: 'image', image: { link: CARD_URL } }] },
        { type: 'body', parameters: [{ type: 'text', text: 'عنوان' }, { type: 'text', text: 'تفاصيل' }] },
      ],
    });
  });

  test('rejects non-https or credentialed header URLs without sending or logging the URL', async () => {
    for (const headerImageUrl of ['http://api.alshailfund.com/x.png', 'https://user:pw@example.com/x.png', 'not a url', 5]) {
      const fetchImpl = okFetch();
      const result = await hrwhats.sendTemplateMessage('966500000001', {
        name: 'alshuail_initiative', parameters: ['a', 'b'], headerImageUrl,
      }, { fetchImpl });
      expect(result).toMatchObject({ success: false, status: 'failed', error: 'Invalid template header image' });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
    expect(JSON.stringify(mockLog.warn.mock.calls)).not.toContain('alshailfund');
  });

  test('env unset: queue payload is byte-for-byte unchanged even with a header URL', async () => {
    const plain = okFetch();
    const withHeader = okFetch();
    const options = { eventType: 'initiative_announcement', campaignId: INITIATIVE };
    await hrwhats.sendWhatsAppMessage('966500000001', 'عنوان\nتفاصيل', { ...options, fetchImpl: plain });
    await hrwhats.sendWhatsAppMessage('966500000001', 'عنوان\nتفاصيل', { ...options, headerImageUrl: CARD_URL, fetchImpl: withHeader });
    expect(withHeader.mock.calls[0][1].body).toBe(plain.mock.calls[0][1].body);
    expect(JSON.parse(plain.mock.calls[0][1].body)).toEqual({
      phone: '+966500000001',
      template: {
        name: 'alshuail_announcement', language: { code: 'ar' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'عنوان' }, { type: 'text', text: 'تفاصيل' }] }],
      },
    });
  });

  test('env set: initiative job with a card uses the image template', async () => {
    process.env.HRWHATS_TEMPLATE_INITIATIVE = 'alshuail_initiative';
    const fetchImpl = okFetch();
    await hrwhats.sendWhatsAppMessage('966500000001', 'عنوان\nتفاصيل', {
      eventType: 'initiative_announcement', campaignId: INITIATIVE, headerImageUrl: CARD_URL, fetchImpl,
    });
    const { template } = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(template.name).toBe('alshuail_initiative');
    expect(template.components[0]).toEqual({ type: 'header', parameters: [{ type: 'image', image: { link: CARD_URL } }] });
  });

  test('env set: no card (not found) falls back to the announcement template without header', async () => {
    process.env.HRWHATS_TEMPLATE_INITIATIVE = 'alshuail_initiative';
    const fetchImpl = okFetch();
    await hrwhats.sendWhatsAppMessage('966500000001', 'عنوان\nتفاصيل', {
      eventType: 'initiative_announcement', campaignId: REMINDER_CAMPAIGN, fetchImpl,
    });
    const { template } = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(template.name).toBe('alshuail_announcement');
    expect(template.components).toHaveLength(1);
    expect(template.components[0].type).toBe('body');
  });
});

function fakeClient({ jobs, initiatives = [] }) {
  const pending = [...jobs];
  const initiativeLookups = [];
  const client = {
    release: jest.fn(),
    query: jest.fn((sql, params = []) => {
      if (sql.includes('pg_try_advisory_lock')) { return Promise.resolve({ rows: [{ locked: true }] }); }
      if (sql.includes('next_batch_at <= NOW() AS due')) {
        return Promise.resolve({ rows: [{ enabled: true, due: true, batch_size: 10, interval_seconds: 60 }] });
      }
      if (sql.startsWith('SELECT enabled FROM whatsapp_delivery_settings')) { return Promise.resolve({ rows: [{ enabled: true }] }); }
      if (sql.includes("SET status='sending'")) { const next = pending.shift(); return Promise.resolve({ rows: next ? [next] : [] }); }
      if (sql.includes('FROM initiatives')) {
        initiativeLookups.push(params[0]);
        return Promise.resolve({ rows: initiatives.includes(params[0]) ? [{ id: params[0] }] : [] });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    }),
  };
  return { client, initiativeLookups };
}

const queueJob = (id, campaignId, eventType = 'initiative_announcement') => ({
  id, member_id: null, phone: '966500000001', body: 'عنوان\nتفاصيل', event_type: eventType,
  idempotency_key: `key-${id}`, campaign_id: campaignId,
});

describe('queue wiring', () => {
  const run = (client, send) => processWhatsAppBatch({ getClient: () => Promise.resolve(client), send, pacingMs: 0 });

  test('env unset: no lookup and unchanged send options', async () => {
    process.env.WHATSAPP_NOTIFICATION_PROVIDER = 'hrwhats';
    const { client, initiativeLookups } = fakeClient({ jobs: [queueJob('j1', INITIATIVE)], initiatives: [INITIATIVE] });
    const send = jest.fn().mockResolvedValue({ success: true, messageId: 'w' });
    await run(client, send);
    expect(initiativeLookups).toEqual([]);
    expect(send).toHaveBeenCalledWith('966500000001', 'عنوان\nتفاصيل', {
      idempotencyKey: 'key-j1', eventType: 'initiative_announcement', campaignId: INITIATIVE,
    });
  });

  test('env set + hrwhats: one lookup per campaign, card only for existing initiatives', async () => {
    process.env.WHATSAPP_NOTIFICATION_PROVIDER = 'hrwhats';
    process.env.HRWHATS_TEMPLATE_INITIATIVE = 'alshuail_initiative';
    const { client, initiativeLookups } = fakeClient({
      jobs: [queueJob('j1', INITIATIVE), queueJob('j2', INITIATIVE), queueJob('j3', REMINDER_CAMPAIGN),
        queueJob('j4', INITIATIVE, 'news_announcement')],
      initiatives: [INITIATIVE],
    });
    const send = jest.fn().mockResolvedValue({ success: true, messageId: 'w' });
    await run(client, send);
    expect(initiativeLookups).toEqual([INITIATIVE, REMINDER_CAMPAIGN]);
    const expectedUrl = buildInitiativeCardUrl(INITIATIVE);
    expect(expectedUrl).toMatch(new RegExp(`^https://api\\.alshailfund\\.com/i/card/${INITIATIVE}\\.[0-9a-f]{24}\\.png$`));
    expect(send.mock.calls[0][2]).toEqual({
      idempotencyKey: 'key-j1', eventType: 'initiative_announcement', campaignId: INITIATIVE, headerImageUrl: expectedUrl,
    });
    expect(send.mock.calls[1][2].headerImageUrl).toBe(expectedUrl);
    expect(send.mock.calls[2][2]).not.toHaveProperty('headerImageUrl');
    expect(send.mock.calls[3][2]).not.toHaveProperty('headerImageUrl');
  });

  test('WaslaTech path is unchanged even with the env set', async () => {
    process.env.WHATSAPP_NOTIFICATION_PROVIDER = 'waslatech';
    process.env.HRWHATS_TEMPLATE_INITIATIVE = 'alshuail_initiative';
    const { client, initiativeLookups } = fakeClient({ jobs: [queueJob('j1', INITIATIVE)], initiatives: [INITIATIVE] });
    const send = jest.fn().mockResolvedValue({ success: true, messageId: 'w' });
    await run(client, send);
    expect(initiativeLookups).toEqual([]);
    expect(send.mock.calls[0][2]).not.toHaveProperty('headerImageUrl');
  });
});
