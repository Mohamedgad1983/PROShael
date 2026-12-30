import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';

const mockLog = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
jest.unstable_mockModule('../../src/utils/logger.js', () => ({ log: mockLog }));
const hrwhats = await import('../../src/services/hrwhatsService.js');

const ENV_KEYS = ['WHATSAPP_NOTIFICATION_PROVIDER', 'HRWHATS_API_TOKEN', 'HRWHATS_API_BASE_URL',
  'HRWHATS_TEMPLATE_UPDATE', 'HRWHATS_TEMPLATE_ANNOUNCEMENT', 'HRWHATS_TEMPLATE_STAFF', 'HRWHATS_TEMPLATE_LANG'];
const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const TOKEN = 'test-token-not-real';

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(body),
});

beforeEach(() => {
  jest.clearAllMocks();
  for (const key of ENV_KEYS) { delete process.env[key]; }
  process.env.HRWHATS_API_TOKEN = TOKEN;
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) { delete process.env[key]; } else { process.env[key] = saved[key]; }
  }
});

describe('selection and readiness', () => {
  test('isSelected only for hrwhats', () => {
    expect(hrwhats.isSelected()).toBe(false);
    process.env.WHATSAPP_NOTIFICATION_PROVIDER = 'waslatech';
    expect(hrwhats.isSelected()).toBe(false);
    process.env.WHATSAPP_NOTIFICATION_PROVIDER = 'hrwhats';
    expect(hrwhats.isSelected()).toBe(true);
    process.env.WHATSAPP_NOTIFICATION_PROVIDER = ' HRwhats ';
    expect(hrwhats.isSelected()).toBe(true);
  });
  test('ready iff token configured, no network call', async () => {
    const originalFetch = global.fetch;
    const fetchImpl = jest.fn();
    global.fetch = fetchImpl;
    try {
      expect(await hrwhats.getDeliveryState()).toEqual({ ready: true, code: 'CONFIGURED', provider: 'hrwhats' });
      delete process.env.HRWHATS_API_TOKEN;
      expect(await hrwhats.getDeliveryState()).toEqual({ ready: false, code: 'NOT_CONFIGURED', provider: 'hrwhats' });
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally { global.fetch = originalFetch; }
  });
  test('non-https base URL is not ready', async () => {
    process.env.HRWHATS_API_BASE_URL = 'http://app.hrwhats.com/api';
    expect(await hrwhats.getDeliveryState()).toMatchObject({ ready: false, code: 'INVALID_BASE_URL' });
  });
});

describe('sendTemplateMessage', () => {
  test('posts the template payload with bearer auth, timeout and no redirects', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { data: { data: { messages: [{ id: 'wamid.1' }] } } }));
    const result = await hrwhats.sendTemplateMessage('0500000001',
      { name: 'alshuail_update', language: 'ar', parameters: ['عنوان', 'تفاصيل'] }, { fetchImpl });
    expect(result).toEqual({ success: true, messageId: 'wamid.1', status: 'accepted', provider: 'hrwhats' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://app.hrwhats.com/api/send/template');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({ Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json' });
    expect(JSON.parse(init.body)).toEqual({
      phone: '+966500000001',
      template: {
        name: 'alshuail_update', language: { code: 'ar' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'عنوان' }, { type: 'text', text: 'تفاصيل' }] }],
      },
    });
  });
  test('custom base URL is used without a trailing slash', async () => {
    process.env.HRWHATS_API_BASE_URL = 'https://example.test/api/';
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { messages: [{ id: 'm2' }] }));
    await hrwhats.sendTemplateMessage('966500000001', { name: 'x_y', parameters: ['a', 'b'] }, { fetchImpl });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://example.test/api/send/template');
  });
  test.each([
    [{ data: { messages: [{ id: 'a' }] } }, 'a'],
    [{ messages: [{ id: 'b' }] }, 'b'],
    [{ data: { data: { chat: { wam_id: 'c' } } } }, 'c'],
  ])('accepts message id shape %#', async (body, id) => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(201, body));
    expect(await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['a', 'b'] }, { fetchImpl }))
      .toMatchObject({ success: true, messageId: id });
  });
  test('2xx without a message id is unknown', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { success: true }));
    expect(await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['a', 'b'] }, { fetchImpl }))
      .toMatchObject({ success: false, status: 'unknown', provider: 'hrwhats' });
  });
  test('2xx with unparseable body is unknown', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.reject(new Error('bad json')) });
    expect(await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['a', 'b'] }, { fetchImpl }))
      .toMatchObject({ success: false, status: 'unknown' });
  });
  test.each([400, 401, 403, 404, 422])('HTTP %i is failed (no retry)', async (code) => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(code, { message: 'secret text 966500000001' }));
    const result = await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['a', 'b'] }, { fetchImpl });
    expect(result).toMatchObject({ success: false, status: 'failed' });
    expect(result.error).toBe(`HRwhats request failed (HTTP ${code})`);
  });
  test.each([429, 500, 502, 503])('HTTP %i is unknown', async (code) => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(code, null));
    expect(await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['a', 'b'] }, { fetchImpl }))
      .toMatchObject({ success: false, status: 'unknown' });
  });
  test.each([[401, 'auth'], [403, 'auth'], [429, 'rate_limited'], [400, undefined], [500, undefined]])(
    'HTTP %i sets providerHalt=%s', async (code, halt) => {
      const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(code, null));
      const result = await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['a', 'b'] }, { fetchImpl });
      expect(result.providerHalt).toBe(halt);
    });
  test('network error / timeout is unknown and never retried', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    expect(await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['a', 'b'] }, { fetchImpl }))
      .toMatchObject({ success: false, status: 'unknown' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  test('logs never contain the token, phone or provider payload', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(422, { error: 'bad param 966500000001' }));
    await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['سري', 'b'] }, { fetchImpl });
    const logged = JSON.stringify([mockLog.warn.mock.calls, mockLog.info.mock.calls, mockLog.error.mock.calls]);
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain('966500000001');
    expect(logged).not.toContain('سري');
    expect(logged).toContain('422');
  });
  test('not configured fails without network', async () => {
    delete process.env.HRWHATS_API_TOKEN;
    const fetchImpl = jest.fn();
    expect(await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['a', 'b'] }, { fetchImpl }))
      .toMatchObject({ success: false, status: 'failed', error: 'HRwhats is not configured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  test('invalid phone, template name or empty parameter fails without network', async () => {
    const fetchImpl = jest.fn();
    expect(await hrwhats.sendTemplateMessage('abc', { name: 'n', parameters: ['a', 'b'] }, { fetchImpl })).toMatchObject({ status: 'failed' });
    expect(await hrwhats.sendTemplateMessage('966500000001', { name: 'Bad Name', parameters: ['a'] }, { fetchImpl })).toMatchObject({ status: 'failed' });
    expect(await hrwhats.sendTemplateMessage('966500000001', { name: 'n', parameters: ['a', ''] }, { fetchImpl })).toMatchObject({ status: 'failed' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('sendWhatsAppMessage (queue path)', () => {
  const sentTemplate = (fetchImpl) => JSON.parse(fetchImpl.mock.calls[0][1].body).template;
  const ok = () => jest.fn().mockResolvedValue(jsonResponse(200, { data: { data: { messages: [{ id: 'w' }] } } }));

  test('transactional event uses the update template with split body', async () => {
    const fetchImpl = ok();
    const result = await hrwhats.sendWhatsAppMessage('966500000001', 'تم السداد\nتم تأكيد دفعتك', { eventType: 'payment_receipt', fetchImpl });
    expect(result).toMatchObject({ success: true, messageId: 'w' });
    expect(sentTemplate(fetchImpl)).toEqual({
      name: 'alshuail_update', language: { code: 'ar' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: 'تم السداد' }, { type: 'text', text: 'تم تأكيد دفعتك' }] }],
    });
  });
  test('announcement and staff events pick their templates', async () => {
    let fetchImpl = ok();
    await hrwhats.sendWhatsAppMessage('966500000001', 'خبر\nنص', { eventType: 'news_announcement', fetchImpl });
    expect(sentTemplate(fetchImpl).name).toBe('alshuail_announcement');
    fetchImpl = ok();
    await hrwhats.sendWhatsAppMessage('966500000001', 'طلب\nمراجعة', { eventType: 'staff_loan_review', fetchImpl });
    expect(sentTemplate(fetchImpl).name).toBe('alshuail_staff_alert');
  });
  test('admin campaign jobs always use the announcement template', async () => {
    const fetchImpl = ok();
    await hrwhats.sendWhatsAppMessage('966500000001', 'تذكير\nنص', { eventType: 'payment_reminder', campaignId: 'c1', fetchImpl });
    expect(sentTemplate(fetchImpl).name).toBe('alshuail_announcement');
  });
  test('missing eventType defaults to the update template', async () => {
    const fetchImpl = ok();
    await hrwhats.sendWhatsAppMessage('966500000001', 'رسالة', { fetchImpl });
    expect(sentTemplate(fetchImpl).name).toBe('alshuail_update');
    expect(sentTemplate(fetchImpl).components[0].parameters.map((p) => p.text)).toEqual(['إشعار', 'رسالة']);
  });
  test('empty text fails', async () => {
    expect(await hrwhats.sendWhatsAppMessage('966500000001', '  ', {})).toMatchObject({ success: false, status: 'failed' });
  });
});

describe('sendSessionTextMessage', () => {
  test('posts free text to /send', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { data: { messages: [{ id: 's1' }] } }));
    expect(await hrwhats.sendSessionTextMessage('+966500000001', 'مرحبا', { fetchImpl })).toMatchObject({ success: true, messageId: 's1' });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://app.hrwhats.com/api/send');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ phone: '+966500000001', message: 'مرحبا' });
  });
});

describe('providerDetail', () => {
  test('keeps the provider message and masks long digit runs', () => {
    expect(hrwhats.providerDetail({ error: { message: 'Number 966500000001 is\n not on WhatsApp' } })).toBe('Number *** is not on WhatsApp');
    expect(hrwhats.providerDetail({ message: 'Template paused' })).toBe('Template paused');
    expect(hrwhats.providerDetail(null)).toBeNull();
    expect(hrwhats.providerDetail({ message: 'y'.repeat(500) })).toHaveLength(140);
  });
});
