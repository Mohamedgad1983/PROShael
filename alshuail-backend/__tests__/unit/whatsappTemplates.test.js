import { describe, test, expect, afterEach } from '@jest/globals';
import {
  resolveWhatsAppTemplate, buildTemplateParameters, sanitizeTemplateParameter,
  TITLE_MAX_LENGTH, DETAILS_MAX_LENGTH,
} from '../../src/config/whatsappTemplates.js';

const ENV_KEYS = ['HRWHATS_TEMPLATE_UPDATE', 'HRWHATS_TEMPLATE_ANNOUNCEMENT', 'HRWHATS_TEMPLATE_STAFF', 'HRWHATS_TEMPLATE_LANG'];
const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) { delete process.env[key]; } else { process.env[key] = saved[key]; }
  }
});

describe('resolveWhatsAppTemplate', () => {
  test('staff_ events use the staff template', () => {
    expect(resolveWhatsAppTemplate('staff_loan_review')).toEqual({ key: 'staff', name: 'alshuail_staff_alert', language: 'ar' });
  });
  test.each(['general_announcement', 'news_announcement', 'initiative_announcement', 'initiative_contributor_thanked', 'event_invitation'])(
    '%s uses the announcement template', (eventType) => {
      expect(resolveWhatsAppTemplate(eventType)).toMatchObject({ key: 'announcement', name: 'alshuail_announcement' });
    });
  test.each(['payment_receipt', 'payment_reminder', 'loan_status_update', 'tayseer_update', undefined, null, ''])(
    '%s falls back to the update template', (eventType) => {
      expect(resolveWhatsAppTemplate(eventType)).toMatchObject({ key: 'update', name: 'alshuail_update', language: 'ar' });
    });
  test('campaign jobs use the announcement template except staff alerts', () => {
    expect(resolveWhatsAppTemplate('payment_reminder', { campaign: true }).key).toBe('announcement');
    expect(resolveWhatsAppTemplate('staff_loan_review', { campaign: true }).key).toBe('staff');
    expect(resolveWhatsAppTemplate('payment_reminder', { campaign: false }).key).toBe('update');
  });
  test('the longest rendered body stays within Meta\'s 1024-character limit', () => {
    const updateFixedText = 'السلام عليكم،\nلديك تحديث جديد من صندوق عائلة شعيل:\n**\n\nللتفاصيل افتح تطبيق الصندوق.';
    expect(Array.from(updateFixedText).length + TITLE_MAX_LENGTH + DETAILS_MAX_LENGTH).toBeLessThanOrEqual(1024);
  });
  test('env overrides template names and language', () => {
    process.env.HRWHATS_TEMPLATE_UPDATE = ' fund_update_v2 ';
    process.env.HRWHATS_TEMPLATE_STAFF = 'staff_v2';
    process.env.HRWHATS_TEMPLATE_ANNOUNCEMENT = 'news_v2';
    process.env.HRWHATS_TEMPLATE_LANG = 'ar_SA';
    expect(resolveWhatsAppTemplate('payment_receipt')).toEqual({ key: 'update', name: 'fund_update_v2', language: 'ar_SA' });
    expect(resolveWhatsAppTemplate('staff_x').name).toBe('staff_v2');
    expect(resolveWhatsAppTemplate('news_announcement').name).toBe('news_v2');
  });
  test('blank env override keeps the default', () => {
    process.env.HRWHATS_TEMPLATE_UPDATE = '   ';
    expect(resolveWhatsAppTemplate('payment_receipt').name).toBe('alshuail_update');
  });
});

describe('buildTemplateParameters', () => {
  test('splits at the first newline into title and details', () => {
    expect(buildTemplateParameters('تم السداد\nتم تأكيد دفعتك\nشكرا')).toEqual(['تم السداد', 'تم تأكيد دفعتك - شكرا']);
  });
  test('body without newline gets the default title', () => {
    expect(buildTemplateParameters('تم تأكيد سداد الاشتراك بمبلغ 100 SAR.')).toEqual(['إشعار', 'تم تأكيد سداد الاشتراك بمبلغ 100 SAR.']);
  });
  test('handles CRLF and empty parts with the dash fallback', () => {
    expect(buildTemplateParameters('عنوان\r\n')).toEqual(['عنوان', '—']);
    expect(buildTemplateParameters('\nتفاصيل')).toEqual(['—', 'تفاصيل']);
    expect(buildTemplateParameters('')).toEqual(['إشعار', '—']);
    expect(buildTemplateParameters(null)).toEqual(['إشعار', '—']);
  });
  test('parameters never contain newlines, tabs or long space runs', () => {
    const [title, details] = buildTemplateParameters('a\tb     c\nline1\n\n\nline2\t\tend      x');
    for (const value of [title, details]) {
      expect(value).not.toMatch(/[\n\r\t]/);
      expect(value).not.toMatch(/ {2,}/);
      expect(value).toBe(value.trim());
      expect(value.length).toBeGreaterThan(0);
    }
    expect(title).toBe('a b c');
    expect(details).toBe('line1 - line2 end x');
  });
  test('caps title and details on a word boundary with an ellipsis', () => {
    const longTitle = 'كلمة '.repeat(30).trim();
    const longDetails = 'تفصيل '.repeat(300).trim();
    const [title, details] = buildTemplateParameters(`${longTitle}\n${longDetails}`);
    expect(Array.from(title).length).toBeLessThanOrEqual(TITLE_MAX_LENGTH);
    expect(Array.from(details).length).toBeLessThanOrEqual(DETAILS_MAX_LENGTH);
    expect(title.endsWith('كلمة…')).toBe(true);
    expect(details.endsWith('تفصيل…')).toBe(true);
  });
  test('cuts long unbroken text at the limit', () => {
    const result = sanitizeTemplateParameter('x'.repeat(100), 60);
    expect(result).toBe(`${'x'.repeat(59)}…`);
  });
  test('keeps dates and single hyphens intact', () => {
    expect(sanitizeTemplateParameter('موعد 2026-12-09 - قاعة', 100)).toBe('موعد 2026-12-09 - قاعة');
  });
});
