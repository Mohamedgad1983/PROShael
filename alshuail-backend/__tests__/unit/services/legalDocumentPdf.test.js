import { describe, expect, test } from '@jest/globals';
import {
  LEGAL_PDF_ARABIC_FONT_PATH,
  generateLegalDocumentPdfBuffer,
  wrapLegalPdfLines,
} from '../../../src/services/legalDocumentPdf.js';
import fs from 'node:fs';

const INSTANCE = '22222222-2222-4222-8222-222222222222';

function fixture() {
  return {
    id: INSTANCE,
    document_number: 'LD-2026-REDACTED',
    template_key: 'marriage_support_document_pack',
    template_version: 1,
    template_content_hash: 'a'.repeat(64),
    document_hash: 'b'.repeat(64),
    subject_type: 'marriage_support_debt_acknowledgment',
    subject_id: '33333333-3333-4333-8333-333333333333',
    status: 'fully_accepted',
    amount: '11000.00',
    currency: 'SAR',
    amount_words_ar: 'أحد عشر ألف ريال سعودي فقط لا غير',
    issued_at: '2026-08-30T00:00:00.000Z',
    payload_snapshot: {
      title_ar: 'وثيقة إقرار دعم الزواج — نموذج اختبار منقح',
      content_json: {
        sections: [
          {
            heading_ar: 'طلب المساعدة',
            paragraphs: [{ text_ar: 'نص اختبار منقح لا يمثل اعتمادًا قانونيًا.' }],
            fields: [{ label_ar: 'مرجع الطلب', path: 'reference' }],
          },
          {
            heading_ar: 'قرار اللجنة',
            clauses: [{ text_ar: 'يظهر جدول الاحتساب المعتمد وقت الإصدار.' }],
          },
          {
            heading_ar: 'وثيقة الإقرار',
            clauses: [{ text_ar: 'يُستبدل هذا النص بعد المراجعة القانونية البشرية.' }],
          },
        ],
      },
      data: { reference: 'REDACTED-TEST' },
    },
    participants: [{
      id: '44444444-4444-4444-8444-444444444444',
      role: 'beneficiary',
      signing_order: 1,
      display_name_snapshot: 'مستفيد اختبار',
    }],
    acceptances: [{
      participant_id: '44444444-4444-4444-8444-444444444444',
      accepted_at: '2026-08-30T00:05:00.000Z',
      receipt_number: 'LAR-REDACTED-TEST',
    }],
  };
}

describe('generic Arabic legal-document PDF', () => {
  test('wraps Arabic in reading order before shaping each line', () => {
    const paragraph = 'أقر أنا المتقدم بالطلب بصحة ودقة كافة البيانات والمرفقات';
    const lines = wrapLegalPdfLines({ widthOfString: value => value.length * 5 }, paragraph, 110);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines[0]).toMatch(/^أقر أنا/);
    expect(lines.join(' ')).toBe(paragraph);
  });
  test('uses the checked-in Arabic font and emits a non-empty A4 PDF buffer', async () => {
    expect(fs.existsSync(LEGAL_PDF_ARABIC_FONT_PATH)).toBe(true);
    const buffer = await generateLegalDocumentPdfBuffer(fixture());
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(10_000);
    expect(buffer.toString('latin1')).not.toContain('CamScanner');
  });
});
